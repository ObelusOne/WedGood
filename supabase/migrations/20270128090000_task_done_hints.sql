-- FLOW-5 (ADR-050): the checklist follows real progress, and the couple stays in control.
--
-- The app suggests "Looks done. Mark it complete?" on a suggested task when the wedding's data says
-- so (computed in the app, never stored). Nothing ticks a task by itself. "Not yet" hides the
-- suggestion for that task; that choice is stored here so partners see the same list. It is a
-- display preference, not task content, so it doesn't change the task's version (an open edit stays
-- valid). Marking the task done or reopening it keeps the choice.

alter table public.tasks add column done_hint_dismissed_at timestamptz;

create function public.dismiss_task_hint(p_wedding uuid, p_task uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_task public.tasks%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_plan(p_wedding);
  select * into v_task from public.tasks where id = p_task and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_task.done_hint_dismissed_at is not null then
    return;
  end if;
  update public.tasks set done_hint_dismissed_at = now() where id = p_task;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'task', p_task, 'task.done_hint_dismissed', '{}'::jsonb, v_wedding.revision);
end;
$$;

revoke all on function public.dismiss_task_hint(uuid, uuid) from public, anon;
grant execute on function public.dismiss_task_hint(uuid, uuid) to authenticated;
