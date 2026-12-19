-- 0073_subcode_after_remove.sql
-- ============================================================================
-- Fix: item sub-codes collided after an item was removed (0072). The original
-- assign_item_subcode (0003) numbered a new item `count(*) + 1`, so once any
-- earlier item had been deleted the count no longer matched the highest existing
-- number and the next check-in reused one — e.g. items -01..-20, remove a few,
-- the next insert tries -02 again and hits order_items_order_id_sub_code_key.
--
-- Number from the highest existing suffix + 1 instead, which never reuses a code
-- and keeps climbing even after removals. Drop-free (create or replace).
-- ============================================================================
create or replace function assign_item_subcode() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ocode text;
  n int;
  listed numeric(12,2);
begin
  select code into ocode from orders where id = new.order_id;

  if new.sub_code is null or new.sub_code = '' then
    -- Highest numeric suffix on this order so far, + 1 (robust to deletions).
    select coalesce(max(nullif(regexp_replace(sub_code, '.*-', ''), '')::int), 0) + 1
      into n from order_items where order_id = new.order_id;
    new.sub_code := ocode || '-' || lpad(n::text, 2, '0');
  end if;

  -- snapshot the current catalogue price if the caller did not set one
  if new.price_at_checkin is null then
    select price into listed from price_list
      where vendor_id = (select vendor_id from orders where id = new.order_id)
        and item_type_id = new.item_type_id
        and service = new.service
        and active
      limit 1;
    new.price_at_checkin := coalesce(listed, 0);
  end if;
  return new;
end;
$$;
