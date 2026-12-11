-- 0069_platform_shop.sql
-- ============================================================================
-- Platform storefront ("Shop"). The platform sells accessories directly to
-- customers: products are managed by platform admins (Admin → Shop) and shown
-- on every vendor's public page for visibility, but the money is entirely the
-- platform's — a shop sale is NOT a laundry order, so it never touches the
-- orders / payments / payout machinery. A shop purchase is a `shop_orders` row
-- carrying its own Paystack/Flutterwave reference and status; the webhook
-- settles it by reference and emails the customer + admins, who then arrange
-- pickup or delivery off-app.
-- ============================================================================

-- ── Public bucket for product photos (mirrors newsletter-images) ──────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shop-images', 'shop-images', true, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do nothing;

create policy "shop images are public" on storage.objects
  for select using (bucket_id = 'shop-images');
create policy "admins upload shop images" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'shop-images' and is_platform_admin());
create policy "admins update shop images" on storage.objects
  for update to authenticated
  using (bucket_id = 'shop-images' and is_platform_admin());
create policy "admins delete shop images" on storage.objects
  for delete to authenticated
  using (bucket_id = 'shop-images' and is_platform_admin());

-- ── Products ─────────────────────────────────────────────────────────────────
create table if not exists shop_products (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  description text,
  price       numeric(12,2) not null check (price >= 0),   -- NGN, charged as-is (no commission)
  image_path  text,                                        -- path in shop-images bucket
  active      boolean not null default true,
  sort        int not null default 0,
  created_by  uuid references profiles (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table shop_products enable row level security;

-- Active products are world-readable (public vendor pages); admins see all and write.
create policy shop_products_public_read on shop_products
  for select using (active or is_platform_admin());
create policy shop_products_admin_write on shop_products
  for all using (is_platform_admin()) with check (is_platform_admin());

-- ── Purchases ────────────────────────────────────────────────────────────────
do $$ begin
  create type shop_order_status as enum ('pending', 'paid', 'fulfilled', 'cancelled');
exception when duplicate_object then null;
end $$;

create table if not exists shop_orders (
  id            uuid primary key default gen_random_uuid(),
  code          text unique,                       -- human reference, set by trigger
  product_id    uuid references shop_products (id),
  customer_id   uuid not null references profiles (id),
  product_name  text not null,                     -- snapshot at purchase
  unit_price    numeric(12,2) not null,            -- snapshot at purchase
  qty           int not null check (qty >= 1),
  amount        numeric(12,2) not null,            -- unit_price * qty
  status        shop_order_status not null default 'pending',
  provider      text,                              -- paystack | flutterwave
  reference     text,                              -- provider transaction reference
  paid_at       timestamptz,
  fulfilled_at  timestamptz,
  created_at    timestamptz not null default now()
);

create index if not exists shop_orders_customer_idx on shop_orders (customer_id);
create index if not exists shop_orders_reference_idx on shop_orders (reference);
create index if not exists shop_orders_status_idx on shop_orders (status);

alter table shop_orders enable row level security;

-- A customer reads their own purchases; admins read all. No client writes:
-- creation is via the create_shop_order RPC, settlement via the webhook
-- (service role), fulfilment via admins.
create policy shop_orders_owner_read on shop_orders
  for select using (customer_id = auth.uid() or is_platform_admin());
create policy shop_orders_admin_write on shop_orders
  for update using (is_platform_admin()) with check (is_platform_admin());

-- Human code, e.g. SH-1A2B3C4D (derived from the id, always set).
create or replace function set_shop_order_code() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.code is null then
    new.code := 'SH-' || upper(left(replace(new.id::text, '-', ''), 8));
  end if;
  return new;
end;
$$;

create or replace trigger shop_orders_set_code
  before insert on shop_orders
  for each row execute function set_shop_order_code();

-- Create a pending purchase for the signed-in customer. Price and name are
-- snapshotted from the product on the server (the client can't set the price),
-- and the product must be active. Returns the new shop_orders id.
create or replace function create_shop_order(p_product uuid, p_qty int)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  u    uuid := auth.uid();
  prod shop_products%rowtype;
  q    int  := greatest(1, coalesce(p_qty, 1));
  oid  uuid;
begin
  if u is null then raise exception 'sign in required'; end if;
  select * into prod from shop_products where id = p_product and active;
  if not found then raise exception 'product unavailable'; end if;

  insert into shop_orders (product_id, customer_id, product_name, unit_price, qty, amount)
  values (prod.id, u, prod.name, prod.price, q, round(prod.price * q, 2))
  returning id into oid;
  return oid;
end;
$$;

revoke execute on function create_shop_order(uuid, int) from anon;
grant execute on function create_shop_order(uuid, int) to authenticated;
