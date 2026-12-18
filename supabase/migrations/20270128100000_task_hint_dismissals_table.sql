-- FLOW-5 follow-up: every update of a task bumps its version (tasks_touch), so "not yet" moves out of
-- the task row into its own table. An open edit of the task stays valid, and the choice still applies
-- to everyone in the wedding. Members may read it; only dismiss_task_hint writes it.

alter table public.tasks drop column done_hint_dismissed_at;

create table public.task_hint_dismissals (
  task_id uuid primary key references public.tasks (id) on delete cascade,
  wedding_id uuid not null references public.weddings (id) on delete cascade,
  dismissed_by uuid references auth.users (id) on delete set null,
  dismissed_at timestamptz not null default now()
);
create index task_hint_dismissals_wedding_idx on public.task_hint_dismissals (wedding_id);

alter table public.task_hint_dismissals enable row level security;
revoke all on public.task_hint_dismissals from anon, authenticated;
grant select on public.task_hint_dismissals to authenticated;
create policy task_hint_dismissals_select_member on public.task_hint_dismissals
  for select to authenticated using (app_private.is_member(wedding_id));

create or replace function public.dismiss_task_hint(p_wedding uuid, p_task uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_id uuid;
begin
  v_wedding := app_private.lock_wedding_for_plan(p_wedding);
  perform 1 from public.tasks where id = p_task and wedding_id = p_wedding;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  insert into public.task_hint_dismissals (task_id, wedding_id, dismissed_by)
    values (p_task, p_wedding, v_user)
    on conflict (task_id) do nothing
    returning task_id into v_id;
  if v_id is not null then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'task', p_task, 'task.done_hint_dismissed', '{}'::jsonb, v_wedding.revision);
  end if;
end;
$$;
