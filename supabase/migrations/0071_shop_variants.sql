-- 0071_shop_variants.sql
-- ============================================================================
-- Product variants for the platform shop (0069): per-size prices and selectable
-- colours.
--   shop_products.sizes  jsonb  [{ "label": "L", "price": 2500 }, …]
--                                empty = one price (shop_products.price).
--   shop_products.colors text[] e.g. {Black,White,Navy} — the customer taps one.
-- A purchase snapshots the chosen size + colour and the size's price.
-- `place_shop_order` is a new RPC (the old 2-arg create_shop_order stays for
-- compatibility; we don't drop it, to keep live changes drop-free).
-- ============================================================================
alter table shop_products add column if not exists sizes  jsonb  not null default '[]'::jsonb;
alter table shop_products add column if not exists colors text[] not null default '{}';

alter table shop_orders add column if not exists size_label text;
alter table shop_orders add column if not exists color      text;

-- Create a pending purchase for the signed-in customer, honouring the chosen
-- size (its price) and colour. Price/name are resolved on the server so the
-- client can't set them. Returns the new shop_orders id.
create or replace function place_shop_order(p_product uuid, p_qty int, p_size text, p_color text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  u    uuid := auth.uid();
  prod shop_products%rowtype;
  q    int  := greatest(1, coalesce(p_qty, 1));
  sz   jsonb;
  unit numeric;
  lbl  text := null;
  col  text := null;
  oid  uuid;
begin
  if u is null then raise exception 'sign in required'; end if;
  select * into prod from shop_products where id = p_product and active;
  if not found then raise exception 'product unavailable'; end if;

  -- Size: when the product has sizes the customer must pick a valid one.
  if jsonb_array_length(coalesce(prod.sizes, '[]'::jsonb)) > 0 then
    select e into sz
      from jsonb_array_elements(prod.sizes) e
     where e->>'label' = p_size
     limit 1;
    if sz is null then raise exception 'choose a size'; end if;
    unit := round((sz->>'price')::numeric, 2);
    lbl  := p_size;
  else
    unit := prod.price;
  end if;

  -- Colour: when the product has colours the customer must pick a valid one.
  if array_length(coalesce(prod.colors, '{}'), 1) is not null then
    if p_color is null or not (p_color = any(prod.colors)) then
      raise exception 'choose a colour';
    end if;
    col := p_color;
  end if;

  if not (unit > 0) then raise exception 'this item is unavailable'; end if;

  insert into shop_orders (product_id, customer_id, product_name, unit_price, qty, amount, size_label, color)
  values (prod.id, u, prod.name, unit, q, round(unit * q, 2), lbl, col)
  returning id into oid;
  return oid;
end;
$$;

revoke execute on function place_shop_order(uuid, int, text, text) from anon;
grant execute on function place_shop_order(uuid, int, text, text) to authenticated;
