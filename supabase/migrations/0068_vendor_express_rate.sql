-- ============================================================================
-- 0068  Vendors set their own express rate
-- ----------------------------------------------------------------------------
--  Until now express was one admin-set platform rate (platform_settings.
--  express_pct): the platform kept the express surcharge, and on an express
--  order it *replaced* the commission (0042). From here:
--
--    • Each vendor can set its OWN express rate (vendors.express_pct).
--      NULL = fall back to the platform default. A business-wide manager sets
--      it at Vendor → My page; the admin rate stays the default/fallback and is
--      still edited at Admin → Fees & charges.
--    • The express surcharge now belongs to the VENDOR — it is their rush-
--      service fee, added on top for the customer and paid out to them (it
--      lands in vendor_earnings / the payout, like the delivery & pickup fees).
--    • Commission applies on express orders TOO. Express no longer replaces it;
--      the commission is added to the items on every order regardless of
--      turnaround, so the platform's revenue is unchanged by express.
--
--    ₦200 item, commission 30%, vendor express 20%, premium 12.5% (all % of the
--    vendor's price):
--      normal  + standard  200 + 60(comm)                 = 260   vendor gets 200
--      express + standard  200 + 60(comm) + 40(express)    = 300   vendor gets 240
--      express + premium   200 + 60 + 40 + 25(premium)     = 325   vendor gets 240
--    (Premium is still the platform's; express is now the vendor's.)
-- ============================================================================

-- ── Per-vendor express rate (NULL = use the platform default) ───────────────
alter table vendors add column if not exists express_pct numeric(5,4);
comment on column vendors.express_pct is
  'Vendor''s own express surcharge rate (fraction, e.g. 0.20). NULL = use platform_settings.express_pct. The vendor keeps this surcharge.';
-- Not a guarded column (guard_vendor_columns), so the existing
-- vendors_manager_update RLS policy lets a business-wide manager set it,
-- exactly like vendors.name / vendors.offers_wash_dry.

-- ── Commission now applies on express as well (reverse the 0042 drop) ────────
-- commission_markup is simply the commission rate on insert, and never changes
-- afterwards (turnaround no longer touches it).
create or replace function set_order_commission_markup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.commission_markup := current_commission_rate();
  else
    new.commission_markup := old.commission_markup;
  end if;
  return new;
end;
$$;
revoke execute on function set_order_commission_markup() from public, anon, authenticated;

-- A turnaround change still re-prices the order, because the express surcharge
-- depends on it (commission_markup itself stays put now).
create or replace function reprice_items_on_turnaround() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.turnaround is distinct from old.turnaround then
    perform recompute_order(new.id);
  end if;
  return null;
end;
$$;
revoke execute on function reprice_items_on_turnaround() from public, anon, authenticated;

create or replace trigger orders_reprice_on_turnaround
  after update of turnaround on orders
  for each row execute function reprice_items_on_turnaround();

-- ── recompute_order: resolve the vendor's express rate; pay express to vendor ─
create or replace function public.recompute_order(oid uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  o orders%rowtype;
  items numeric(12,2); v_items numeric(12,2); extras numeric(12,2);
  subtotal numeric(12,2); v_sub numeric(12,2);
  ex_pct numeric(5,4) := 0; pr_pct numeric(5,4) := 0; vendor_ex_pct numeric(5,4);
  ex_fee numeric(12,2) := 0; pr_fee numeric(12,2) := 0;
  disc numeric(12,2) := 0; charge numeric(12,2); tier_pct numeric(8,3);
  item_count int := 0;
  b_min int := 0; b_pct numeric(5,4) := 0; bulk numeric(12,2) := 0;
  v_disc numeric(12,2) := 0; earn numeric(12,2); rate numeric(5,4);
  trips numeric(12,2); vendor_trip numeric(12,2); vendor_delivery numeric(12,2);
begin
  select * into o from orders where id = oid;
  if o.id is null then return; end if;
  if o.wash_dry then
    v_items := coalesce(o.wash_dry_price, 0);
    items   := round(v_items * (1 + coalesce(o.commission_markup, 0)));
    extras  := 0;
    select count(*) into item_count from order_items where order_id = oid;
  else
    select coalesce(sum(coalesce(customer_price, price_at_checkin)), 0),
           coalesce(sum(price_at_checkin), 0), count(*)
      into items, v_items, item_count
      from order_items where order_id = oid;
    update order_extras oe set price = round(items * oe.percent / 100)
      where oe.order_id = oid and oe.applied and oe.price_type = 'percent' and oe.order_item_id is null
        and oe.price is distinct from round(items * oe.percent / 100);
    update order_extras oe set price = round(coalesce(oi.customer_price, oi.price_at_checkin) * oe.percent / 100)
      from order_items oi
      where oe.order_item_id = oi.id and oe.order_id = oid and oe.applied and oe.price_type = 'percent'
        and oe.price is distinct from round(coalesce(oi.customer_price, oi.price_at_checkin) * oe.percent / 100);
    select coalesce(sum(price), 0) into extras from order_extras where order_id = oid and applied;
  end if;
  subtotal := items + extras;
  v_sub    := v_items + extras;
  vendor_delivery := case when o.delivered_by = 'dispatch_partner' then 0 else o.delivery_fee end;
  trips       := o.delivery_fee + o.pickup_fee;
  vendor_trip := vendor_delivery + o.pickup_fee;
  select express_pct, premium_pct, bulk_min_items, bulk_discount_pct
    into ex_pct, pr_pct, b_min, b_pct
    from platform_settings where id = true;
  -- The vendor's own express rate overrides the platform default (NULL = use it).
  select express_pct into vendor_ex_pct from vendors where id = o.vendor_id;
  ex_pct := coalesce(vendor_ex_pct, ex_pct);
  if o.turnaround = 'express' then ex_fee := round(v_sub * coalesce(ex_pct, 0), 2); end if;
  if o.service_tier = 'premium' and not o.wash_dry then pr_fee := round(v_sub * coalesce(pr_pct, 0), 2); end if;

  if o.discount_tiers is not null and jsonb_array_length(o.discount_tiers) > 0 then
    if o.lucky_win then
      select max((t->>'pct')::numeric) into tier_pct
        from jsonb_array_elements(o.discount_tiers) t;
    else
      select (t->>'pct')::numeric into tier_pct
        from jsonb_array_elements(o.discount_tiers) t
        where (t->>'min')::numeric <= subtotal
        order by (t->>'min')::numeric desc limit 1;
    end if;
    if tier_pct is not null then
      disc := round(subtotal * tier_pct / 100, 2);
      if o.discount_max is not null then disc := least(disc, o.discount_max); end if;
    else
      disc := 0;
    end if;
  elsif o.discount_type = 'percent' then
    disc := round(subtotal * coalesce(o.discount_value, 0) / 100, 2);
    if o.discount_max is not null then disc := least(disc, o.discount_max); end if;
    if subtotal < coalesce(o.discount_min_order, 0) then disc := 0; end if;
  elsif o.discount_type = 'fixed' then
    disc := coalesce(o.discount_value, 0);
    if subtotal < coalesce(o.discount_min_order, 0) then disc := 0; end if;
  end if;

  if not o.wash_dry and b_min > 0 and item_count >= b_min then
    bulk := round(items * coalesce(b_pct, 0), 2);
  end if;
  charge := subtotal + trips + ex_fee + pr_fee + o.reschedule_penalty;
  disc := least(disc, charge);
  bulk := least(bulk, charge - disc);
  if o.commission_markup is null then
    -- Legacy orders (before 0041): old rules, express stays the platform's.
    earn := v_items + extras + vendor_trip;
    if o.discount_vendor_funded then earn := greatest(earn - disc, 0); end if;
    rate := current_commission_rate();
    earn := earn - round(earn * coalesce(rate, 0), 2);
  else
    -- Vendor keeps its prices, extras, trips AND the express surcharge.
    earn := v_sub + vendor_trip + ex_fee;
    if o.discount_vendor_funded and disc > 0 then
      v_disc := case when subtotal > 0 then round(disc * v_sub / subtotal, 2) else disc end;
      earn := greatest(earn - v_disc, 0);
    end if;
  end if;
  update orders
    set items_total = items, extras_total = extras,
        vendor_items_total = v_items,
        commission_total = items - v_items,
        express_fee = ex_fee, premium_fee = pr_fee,
        discount = disc, bulk_discount = bulk,
        total = charge - disc - bulk,
        vendor_earnings = earn
  where id = oid;
end;
$function$;

-- ── Bring open express orders onto the new model ────────────────────────────
-- They were placed with commission_markup = 0 (express replaced commission).
-- Give them the live commission and re-price their items + totals. The guard
-- trigger keeps commission_markup fixed, so pause it for the direct update.
alter table orders disable trigger orders_commission_markup;
update orders set commission_markup = current_commission_rate()
 where turnaround = 'express' and commission_markup is not null and commission_markup = 0
   and status not in ('closed', 'cancelled');
alter table orders enable trigger orders_commission_markup;

update order_items oi set customer_price = null
  from orders o
 where o.id = oi.order_id and o.turnaround = 'express'
   and o.commission_markup is not null and o.commission_markup <> 0
   and o.status not in ('closed', 'cancelled')
   and oi.customer_price is distinct from
       round(oi.price_at_checkin * (1 + o.commission_markup));

do $$
declare r uuid;
begin
  for r in
    select id from orders
     where turnaround = 'express' and commission_markup is not null
       and status not in ('closed', 'cancelled')
  loop
    perform recompute_order(r);
  end loop;
end$$;
