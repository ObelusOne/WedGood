-- FLOW-6 follow-up: cancelling a booking now removes the costs that booking added by default, so a
-- cancelled vendor is not held twice in the forecast (the amount still owed plus the freed planned
-- cost). Removing is undoable: a cost a cancelled booking added, and that was removed, can be brought
-- back as an ordinary planned cost, free for a replacement booking. It is not covered by the
-- cancelled booking again. Bringing back a cost that is already back changes nothing.

create function public.restore_cancelled_cost(
  p_wedding uuid,
  p_commitment uuid,
  p_item uuid
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_item public.budget_items%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  perform 1 from public.commitments
    where id = p_commitment and wedding_id = p_wedding and status = 'cancelled'
    for share;
  if not found then
    raise exception 'cost not available' using errcode = '22023';
  end if;
  -- Only a cost this booking added (origin booking, once covered by it) can come back from here.
  select i.* into v_item from public.budget_items i
    where i.id = p_item and i.wedding_id = p_wedding and i.origin = 'booking'
      and exists (select 1 from public.commitment_allocations a
                  where a.budget_item_id = i.id and a.commitment_id = p_commitment
                    and a.wedding_id = p_wedding)
    for update;
  if not found then
    raise exception 'cost not available' using errcode = '22023';
  end if;
  if v_item.archived_at is null then
    return;
  end if;
  if exists (select 1 from public.budget_categories
             where id = v_item.category_id and archived_at is not null) then
    raise exception 'category removed' using errcode = '22023';
  end if;
  if (select count(*) from public.budget_items where wedding_id = p_wedding and archived_at is null) >= 300 then
    raise exception 'too many costs' using errcode = '22023';
  end if;
  update public.budget_items set archived_at = null where id = p_item;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'budget_item', p_item, 'budget.item_restored',
            jsonb_build_object('commitment', p_commitment), v_wedding.revision);
end;
$$;

revoke all on function public.restore_cancelled_cost(uuid, uuid, uuid) from public, anon;
grant execute on function public.restore_cancelled_cost(uuid, uuid, uuid) to authenticated;
