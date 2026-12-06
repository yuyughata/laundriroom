-- ═══════════════════════════════════════════════════════════════════════════
-- 0066 — Premium extras: per-item vs whole-order, applied at check-in
--
-- Premium extras become a check-in decision priced AFTER items are checked in:
--   • service_extras.scope  'item'  = applies to individual clothes (priced per
--                                     item: fixed ₦ each, or % of that item's price)
--                           'order' = applies to all clothes / the whole order
--                                     (priced once: fixed ₦, or % of items subtotal)
--   • order_extras gains:
--       order_item_id  the item an item-scope extra is attached to (NULL = order-wide)
--       scope          snapshot of the extra's scope
--       applied        false = the customer requested it at checkout but it isn't
--                      charged yet; staff turn it on at check-in. recompute_order
--                      only counts applied rows, so the total is added after check-in.
--   • orders.total_confirmed_at  when staff last pressed "Confirm total".
--
-- Existing order_extras rows are treated as already applied (applied = true via the
-- column default) so older orders keep their totals.
-- ═══════════════════════════════════════════════════════════════════════════

alter table service_extras add column if not exists scope text not null default 'order'
  check (scope in ('item', 'order'));
comment on column service_extras.scope is 'item = per garment (priced per item); order = whole order (0066).';

alter table order_extras add column if not exists order_item_id uuid references order_items (id) on delete cascade;
alter table order_extras add column if not exists scope text not null default 'order';
alter table order_extras add column if not exists applied boolean not null default true;
create index if not exists order_extras_item_idx on order_extras (order_item_id);
comment on column order_extras.order_item_id is 'The item an item-scope extra is attached to; NULL = whole-order (0066).';
comment on column order_extras.applied is 'false = customer-requested, not yet charged; staff apply at check-in (0066).';

alter table orders add column if not exists total_confirmed_at timestamptz;
comment on column orders.total_confirmed_at is 'When staff last confirmed the total after check-in (0066).';

-- ── recompute_order: price applied extras (per-item + whole-order), applied only ──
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
  ex_pct numeric(5,4) := 0; pr_pct numeric(5,4) := 0;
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
    -- Resolve applied percent extras to ₦ (guarded to avoid re-triggering):
    --  whole-order percent = % of the items subtotal (customer prices)
    update order_extras oe set price = round(items * oe.percent / 100)
      where oe.order_id = oid and oe.applied and oe.price_type = 'percent' and oe.order_item_id is null
        and oe.price is distinct from round(items * oe.percent / 100);
    --  per-item percent = % of that item's customer price
    update order_extras oe set price = round(coalesce(oi.customer_price, oi.price_at_checkin) * oe.percent / 100)
      from order_items oi
      where oe.order_item_id = oi.id and oe.order_id = oid and oe.applied and oe.price_type = 'percent'
        and oe.price is distinct from round(coalesce(oi.customer_price, oi.price_at_checkin) * oe.percent / 100);
    -- Only applied extras count toward the total.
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
    earn := v_items + extras + vendor_trip;
    if o.discount_vendor_funded then earn := greatest(earn - disc, 0); end if;
    rate := current_commission_rate();
    earn := earn - round(earn * coalesce(rate, 0), 2);
  else
    earn := v_sub + vendor_trip;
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

-- ── Notification event for the confirmed total ──────────────────────────────
-- (A new enum value must be committed before it is referenced, so the rule and
-- templates live in 0067.)
alter type notif_event add value if not exists 'order_priced';
