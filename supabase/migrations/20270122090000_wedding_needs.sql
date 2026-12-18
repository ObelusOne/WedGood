-- VEN-2 part 2 (ADR-049): needs at the wedding level.
--
-- Who covers a need is mostly derived: a chosen or booked venue or vendor that includes it (What's
-- included) or whose kind provides it. The couple can also say a need is handled by family or
-- themselves ('diy') or not needed at all ('not_needed'). No row means it is still needed. Nothing
-- here touches money. Member-readable; written only through set_wedding_need (vendors.manage).

create table public.wedding_needs (
  wedding_id uuid not null references public.weddings (id) on delete cascade,
  need text not null check (app_private.is_need(need)),
  status text not null check (status in ('diy', 'not_needed')),
  note text check (note is null or char_length(note) between 1 and 300),
  updated_by uuid references auth.users (id) on delete set null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (wedding_id, need)
);
create trigger wedding_needs_touch before update on public.wedding_needs
  for each row execute function app_private.touch_updated_at_only();

alter table public.wedding_needs enable row level security;
revoke all on public.wedding_needs from anon, authenticated;
grant select on public.wedding_needs to authenticated;
create policy wedding_needs_select_member on public.wedding_needs
  for select to authenticated using (app_private.is_member(wedding_id));

-- p_status null clears the setting (the need is needed again). p_expected_version: 0 when the page
-- showed no setting, otherwise the version it showed. Returns the new version (0 once cleared).
create function public.set_wedding_need(
  p_wedding uuid,
  p_need text,
  p_expected_version integer,
  p_status text default null,
  p_note text default null
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_old public.wedding_needs%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_version integer;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  if p_need is null or not app_private.is_need(p_need)
     or (p_status is not null and p_status not in ('diy', 'not_needed'))
     or char_length(coalesce(v_note, '')) > 300
     or p_expected_version is null or p_expected_version < 0 then
    raise exception 'invalid need' using errcode = '22023';
  end if;
  select * into v_old from public.wedding_needs where wedding_id = p_wedding and need = p_need for update;
  if (found and v_old.version <> p_expected_version) or (not found and p_expected_version <> 0) then
    raise exception 'need changed, reload' using errcode = '55000';
  end if;

  if p_status is null then
    if not found then
      return 0;
    end if;
    delete from public.wedding_needs where wedding_id = p_wedding and need = p_need;
    v_version := 0;
  elsif not found then
    insert into public.wedding_needs (wedding_id, need, status, note, updated_by)
      values (p_wedding, p_need, p_status, v_note, v_user)
      returning version into v_version;
  elsif v_old.status = p_status and v_old.note is not distinct from v_note then
    return v_old.version;
  else
    update public.wedding_needs
       set status = p_status, note = v_note, updated_by = v_user, version = version + 1
     where wedding_id = p_wedding and need = p_need
     returning version into v_version;
  end if;

  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'wedding', p_wedding, 'wedding.need_set',
            jsonb_build_object('need', p_need, 'status', p_status), v_wedding.revision);
  return v_version;
end;
$$;
revoke all on function public.set_wedding_need(uuid, text, integer, text, text) from public, anon;
grant execute on function public.set_wedding_need(uuid, text, integer, text, text) to authenticated;
