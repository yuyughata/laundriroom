-- 0072_remove_order_item.sql
-- ============================================================================
-- Let the order's branch staff (or a platform admin) remove a checked-in item
-- while the order is still being worked on — e.g. a garment tagged by mistake or
-- a duplicate. SECURITY DEFINER so it can free the bound tag (the
-- tags.current_item_id FK has no ON DELETE, so the tag must be freed first) and
-- delete the row; item-scope extras cascade (order_extras.order_item_id ON
-- DELETE CASCADE, 0066) and recompute_order_totals fires on the delete (0003).
-- Refused once the order is packaged/handed over (status past "processing").
-- ============================================================================
create or replace function remove_order_item(p_item uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  it order_items%rowtype;
  o  orders%rowtype;
begin
  select * into it from order_items where id = p_item;
  if not found then raise exception 'ITEM_NOT_FOUND'; end if;
  select * into o from orders where id = it.order_id;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;

  if not (can_staff_branch(o.vendor_id, o.branch_id) or is_admin()) then
    raise exception 'NOT_AUTHORIZED';
  end if;
  -- Only while the order is still open for check-in (mirrors the UI gate).
  if o.status not in ('awaiting_dropoff', 'pickup_requested', 'checked_in', 'processing') then
    raise exception 'ORDER_LOCKED';
  end if;

  -- Free the tag bound to this item so it can be reused.
  update tags set status = 'free', current_item_id = null
    where current_item_id = it.id and status = 'in_use';

  -- Item-scope extras cascade; the delete re-prices the order via trigger.
  delete from order_items where id = it.id;
end;
$$;

revoke execute on function remove_order_item(uuid) from public, anon;
grant execute on function remove_order_item(uuid) to authenticated;
