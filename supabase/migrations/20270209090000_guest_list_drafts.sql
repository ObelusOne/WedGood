-- ADR-073: draft guest lists and priority tiers.
--
-- One master guest list; drafts are named selections of it, never copies, so a guest's details are
-- still edited in one place. A draft holds guest ids only. Figures (headcount, households split,
-- venue fit, per-guest estimates) are worked out when read, from the guests as they are now, and
-- count guests still on the wedding (archived guests stay on a draft but count nowhere).
--
-- Marking a draft final never creates, changes or removes an invitation. The app shows who on the
-- final list is not invited yet and who is invited but not on it; invitations stay with
-- create_invitations and remove_event_guest. Making a draft final may also set the wedding's guest
-- target (owner or partner only, as update_wedding_settings), which moves estimates and never a
-- booking.
--
-- Priority is a guest field: must (Must invite), want (Would like), maybe (If there's room), or
-- null (not set). It is set through bulk_update_guests (one guest or many), so it is versioned and
-- audited like the other bulk fields.

alter table public.guests
  add column priority text check (priority is null or priority in ('must', 'want', 'maybe'));

create table public.guest_lists (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60 and name = btrim(name)),
  finalized_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (wedding_id, id)
);
create unique index guest_lists_name_idx on public.guest_lists (wedding_id, lower(name));
-- At most one final list per wedding.
create unique index guest_lists_one_final_idx on public.guest_lists (wedding_id)
  where finalized_at is not null;
create trigger guest_lists_touch before update on public.guest_lists
  for each row execute function app_private.touch_updated_at();

create table public.guest_list_members (
  wedding_id uuid not null,
  list_id uuid not null,
  guest_id uuid not null,
  added_at timestamptz not null default now(),
  primary key (list_id, guest_id),
  foreign key (wedding_id, list_id) references public.guest_lists (wedding_id, id) on delete cascade,
  foreign key (wedding_id, guest_id) references public.guests (wedding_id, id) on delete cascade
);
create index guest_list_members_guest_idx on public.guest_list_members (guest_id);
create index guest_list_members_wedding_idx on public.guest_list_members (wedding_id);

alter table public.guest_lists enable row level security;
alter table public.guest_list_members enable row level security;
revoke all on public.guest_lists, public.guest_list_members from anon, authenticated;
grant select on public.guest_lists, public.guest_list_members to authenticated;
-- Drafts name guests, so they follow the guest list's readers. Writes go through the functions below.
create policy guest_lists_select_managers on public.guest_lists
  for select to authenticated using (app_private.can_manage_guests(wedding_id));
create policy guest_list_members_select_managers on public.guest_list_members
  for select to authenticated using (app_private.can_manage_guests(wedding_id));

-- A list name: spaces squeezed, 1 to 60 characters, else 22023.
create function app_private.guest_list_name(p_name text) returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  v text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  if char_length(v) not between 1 and 60 then
    raise exception 'invalid list name' using errcode = '22023';
  end if;
  return v;
end;
$$;
revoke all on function app_private.guest_list_name(text) from public, anon, authenticated;

-- The list, locked, after checking it belongs to this wedding (42501 otherwise, so another
-- wedding's ids look the same as missing ones).
create function app_private.lock_guest_list(p_wedding uuid, p_list uuid) returns public.guest_lists
language plpgsql
set search_path = ''
as $$
declare
  v public.guest_lists%rowtype;
begin
  select * into v from public.guest_lists where id = p_list and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  return v;
end;
$$;
revoke all on function app_private.lock_guest_list(uuid, uuid) from public, anon, authenticated;

-- New draft. p_start says who is on it to begin with; the rules mirror
-- src/domain/guests/drafts.ts (startingGuestIds):
--   'empty'    nobody
--   'everyone' every guest on the wedding
--   'tiers'    guests whose priority is in p_tiers ('none' = not set), with the rest of each of
--              their households, so households start together
--   'copy'     the same guests as the draft p_source
-- At most 12 drafts per wedding (54000). A name already used (ignoring case) is 23505.
create function public.create_guest_list(
  p_wedding uuid,
  p_name text,
  p_start text,
  p_tiers text[] default null,
  p_source uuid default null,
  p_idempotency_key text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_name text;
  v_tiers text[];
  v_prior uuid;
  v_id uuid;
  v_count integer;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  v_name := app_private.guest_list_name(p_name);
  if p_start is null or p_start not in ('empty', 'everyone', 'tiers', 'copy')
     or char_length(coalesce(p_idempotency_key, '')) not between 8 and 128 then
    raise exception 'invalid list' using errcode = '22023';
  end if;
  if p_start = 'tiers' then
    select array_agg(distinct t order by t) into v_tiers from unnest(coalesce(p_tiers, '{}')) t;
    if v_tiers is null
       or exists (select 1 from unnest(v_tiers) t where t is null or t not in ('must', 'want', 'maybe', 'none')) then
      raise exception 'invalid list' using errcode = '22023';
    end if;
  end if;
  if p_start = 'copy' then
    if p_source is null
       or not exists (select 1 from public.guest_lists where id = p_source and wedding_id = p_wedding) then
      raise exception 'not permitted' using errcode = '42501';
    end if;
  end if;

  v_prior := app_private.idem_claim(v_user, 'create_guest_list:' || p_wedding::text, p_idempotency_key,
    md5(v_name || '|' || p_start || '|' || coalesce(array_to_string(v_tiers, ','), '') || '|'
        || coalesce(p_source::text, '')));
  if v_prior is not null then
    return v_prior;
  end if;

  if (select count(*) from public.guest_lists where wedding_id = p_wedding) >= 12 then
    raise exception 'too many lists' using errcode = '54000';
  end if;

  insert into public.guest_lists (wedding_id, name, created_by)
    values (p_wedding, v_name, v_user) returning id into v_id;

  if p_start = 'everyone' then
    insert into public.guest_list_members (wedding_id, list_id, guest_id)
      select p_wedding, v_id, g.id from public.guests g
       where g.wedding_id = p_wedding and g.archived_at is null;
  elsif p_start = 'tiers' then
    insert into public.guest_list_members (wedding_id, list_id, guest_id)
      select p_wedding, v_id, g.id from public.guests g
       where g.wedding_id = p_wedding and g.archived_at is null
         and (coalesce(g.priority, 'none') = any (v_tiers)
              or (g.household_id is not null and exists (
                    select 1 from public.guests o
                     where o.wedding_id = p_wedding and o.household_id = g.household_id
                       and o.archived_at is null and coalesce(o.priority, 'none') = any (v_tiers))));
  elsif p_start = 'copy' then
    insert into public.guest_list_members (wedding_id, list_id, guest_id)
      select p_wedding, v_id, m.guest_id from public.guest_list_members m
       where m.list_id = p_source and m.wedding_id = p_wedding;
  end if;
  get diagnostics v_count = row_count;
  if p_start = 'empty' then
    v_count := 0;
  end if;

  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'guest_list', v_id, 'guest_list.created',
            jsonb_build_object('start', p_start, 'guests', v_count), v_wedding.revision);
  perform app_private.idem_done(v_user, 'create_guest_list:' || p_wedding::text, p_idempotency_key, v_id);
  return v_id;
end;
$$;
revoke all on function public.create_guest_list(uuid, text, text, text[], uuid, text) from public, anon;
grant execute on function public.create_guest_list(uuid, text, text, text[], uuid, text) to authenticated;

create function public.rename_guest_list(p_wedding uuid, p_list uuid, p_name text, p_version integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_list public.guest_lists%rowtype;
  v_name text;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  v_name := app_private.guest_list_name(p_name);
  v_list := app_private.lock_guest_list(p_wedding, p_list);
  if v_list.name = v_name then
    return;
  end if;
  if v_list.version <> p_version then
    raise exception 'list changed, reload' using errcode = '55000';
  end if;
  update public.guest_lists set name = v_name where id = p_list;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'guest_list', p_list, 'guest_list.renamed', '{}'::jsonb, v_wedding.revision);
end;
$$;
revoke all on function public.rename_guest_list(uuid, uuid, text, integer) from public, anon;
grant execute on function public.rename_guest_list(uuid, uuid, text, integer) to authenticated;

-- Deletes a draft (its guests stay on the wedding). Returns false when it is already gone, so a
-- retry is quiet; another wedding's id is indistinguishable from a missing one.
create function public.delete_guest_list(p_wedding uuid, p_list uuid, p_version integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_list public.guest_lists%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  select * into v_list from public.guest_lists where id = p_list and wedding_id = p_wedding for update;
  if not found then
    return false;
  end if;
  if v_list.version <> p_version then
    raise exception 'list changed, reload' using errcode = '55000';
  end if;
  delete from public.guest_lists where id = p_list;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'guest_list', p_list, 'guest_list.deleted',
            jsonb_build_object('was_final', v_list.finalized_at is not null), v_wedding.revision);
  return true;
end;
$$;
revoke all on function public.delete_guest_list(uuid, uuid, integer) from public, anon;
grant execute on function public.delete_guest_list(uuid, uuid, integer) to authenticated;

-- Puts guests on a draft and takes guests off it. These are changes to a set, not a replacement,
-- so two people editing one draft both keep their changes and a retry changes nothing; no version
-- is checked. Every id must be this wedding's guest (42501); a guest added must still be on the
-- wedding (55000). Up to 2,000 ids each way; an id may not be in both.
create function public.set_guest_list_members(
  p_wedding uuid,
  p_list uuid,
  p_add uuid[],
  p_remove uuid[]
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_list public.guest_lists%rowtype;
  v_add uuid[] := coalesce(p_add, '{}');
  v_remove uuid[] := coalesce(p_remove, '{}');
  v_added integer;
  v_removed integer;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  v_list := app_private.lock_guest_list(p_wedding, p_list);
  if cardinality(v_add) > 2000 or cardinality(v_remove) > 2000
     or array_position(v_add, null) is not null or array_position(v_remove, null) is not null
     or v_add && v_remove then
    raise exception 'invalid list' using errcode = '22023';
  end if;
  if (select count(distinct id) from public.guests
       where wedding_id = p_wedding and id = any (v_add || v_remove))
     <> (select count(distinct x) from unnest(v_add || v_remove) x) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if exists (select 1 from public.guests g
              where g.wedding_id = p_wedding and g.id = any (v_add) and g.archived_at is not null
                and not exists (select 1 from public.guest_list_members m
                                 where m.list_id = p_list and m.guest_id = g.id)) then
    raise exception 'guest changed, reload' using errcode = '55000';
  end if;

  insert into public.guest_list_members (wedding_id, list_id, guest_id)
    select p_wedding, p_list, x from (select distinct unnest(v_add) as x) a
    on conflict do nothing;
  get diagnostics v_added = row_count;
  delete from public.guest_list_members where list_id = p_list and guest_id = any (v_remove);
  get diagnostics v_removed = row_count;

  if v_added + v_removed > 0 then
    update public.guest_lists set updated_at = now() where id = p_list;
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'guest_list', p_list, 'guest_list.guests_changed',
              jsonb_build_object('added', v_added, 'removed', v_removed), v_wedding.revision);
  end if;
  return jsonb_build_object('added', v_added, 'removed', v_removed,
    'version', (select version from public.guest_lists where id = p_list));
end;
$$;
revoke all on function public.set_guest_list_members(uuid, uuid, uuid[], uuid[]) from public, anon;
grant execute on function public.set_guest_list_members(uuid, uuid, uuid[], uuid[]) to authenticated;

-- Makes a draft the final list, taking the mark off any other. The draft's version must be the one
-- the person saw, so they finalize the guests they looked at. With p_set_target, the wedding's
-- guest target becomes the number of guests on it, for an owner or partner only (42501 otherwise,
-- and nothing is saved). Never touches an invitation.
create function public.set_final_guest_list(
  p_wedding uuid,
  p_list uuid,
  p_version integer,
  p_set_target boolean default false
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_list public.guest_lists%rowtype;
  v_count integer;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  v_list := app_private.lock_guest_list(p_wedding, p_list);
  if p_version is null or v_list.version <> p_version then
    raise exception 'list changed, reload' using errcode = '55000';
  end if;
  if coalesce(p_set_target, false) and not exists (
    select 1 from public.memberships m
     where m.wedding_id = p_wedding and m.user_id = v_user and m.status = 'active'
       and m.role in ('owner', 'partner')
  ) then
    raise exception 'not permitted' using errcode = '42501';
  end if;

  if v_list.finalized_at is null then
    update public.guest_lists set finalized_at = null
      where wedding_id = p_wedding and finalized_at is not null and id <> p_list;
    update public.guest_lists set finalized_at = now() where id = p_list;
  end if;

  select count(*) into v_count from public.guest_list_members m
    join public.guests g on g.id = m.guest_id
   where m.list_id = p_list and g.archived_at is null;

  if coalesce(p_set_target, false) and v_wedding.target_guest_count is distinct from v_count then
    update public.weddings
       set target_guest_count = v_count, version = version + 1, revision = revision + 1
     where id = p_wedding;
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'wedding', p_wedding, 'wedding.settings_updated',
              jsonb_build_object('changed', jsonb_build_array('targetGuestCount'), 'from', 'guest_list'),
              v_wedding.revision + 1);
  end if;
  if v_list.finalized_at is null then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'guest_list', p_list, 'guest_list.finalized',
              jsonb_build_object('guests', v_count, 'target_set', coalesce(p_set_target, false)),
              v_wedding.revision);
  end if;
end;
$$;
revoke all on function public.set_final_guest_list(uuid, uuid, integer, boolean) from public, anon;
grant execute on function public.set_final_guest_list(uuid, uuid, integer, boolean) to authenticated;

-- Takes the final mark off whichever draft has it; nothing else changes. Quiet when none has it.
create function public.clear_final_guest_list(p_wedding uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_list public.guest_lists%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  select * into v_list from public.guest_lists
    where wedding_id = p_wedding and finalized_at is not null for update;
  if found then
    update public.guest_lists set finalized_at = null where id = v_list.id;
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'guest_list', v_list.id, 'guest_list.final_cleared', '{}'::jsonb,
              v_wedding.revision);
  end if;
end;
$$;
revoke all on function public.clear_final_guest_list(uuid) from public, anon;
grant execute on function public.clear_final_guest_list(uuid) to authenticated;

-- bulk_update_guests, as in 20270207090000_bulk_guest_actions.sql, with one more action:
--   * priority: must, want, maybe or not set (no value). Already as asked is unchanged.
create or replace function public.bulk_update_guests(
  p_wedding uuid,
  p_items jsonb,
  p_action text,
  p_value text default null,
  p_event uuid default null,
  p_reason text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_count integer;
  v_ids uuid[];
  v_item record;
  v_row public.guests%rowtype;
  v_member public.invitation_members%rowtype;
  v_value text := nullif(regexp_replace(btrim(coalesce(p_value, '')), '\s+', ' ', 'g'), '');
  v_reason text := regexp_replace(btrim(coalesce(p_reason, '')), '\s+', ' ', 'g');
  v_household uuid;
  v_household_known boolean := false;
  v_meal uuid;
  v_meal_active boolean;
  v_event_action boolean := p_action in ('reply', 'meal');
  v_m record;
  v_changed integer := 0;
  v_unchanged integer := 0;
  v_replies integer := 0;
  v_skipped jsonb := '[]'::jsonb;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);

  if p_action is null
     or p_action not in ('household', 'age', 'tag_add', 'tag_remove', 'remove', 'reply', 'meal', 'priority')
     or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'invalid bulk action' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_items);
  if v_count < 1 or v_count > 500 then
    raise exception 'invalid bulk action' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) e
     where jsonb_typeof(e) <> 'object'
        or (e->>'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or (e->>'version') !~ '^[0-9]{1,9}$'
        or (v_event_action and (
              coalesce(jsonb_typeof(e->'status'), 'null') not in ('null', 'string')
           or coalesce(e->>'status', 'accepted') not in ('accepted', 'declined', 'pending')
           or coalesce(jsonb_typeof(e->'meal'), 'null') not in ('null', 'string')
           or coalesce(e->>'meal', '00000000-0000-0000-0000-000000000000')
                !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
  ) then
    raise exception 'invalid bulk action' using errcode = '22023';
  end if;
  select array_agg(distinct (e->>'id')::uuid) into v_ids from jsonb_array_elements(p_items) e;
  if cardinality(v_ids) <> v_count then
    raise exception 'invalid bulk action' using errcode = '22023';
  end if;

  if p_action = 'household' then
    if char_length(coalesce(v_value, '')) > 120 then
      raise exception 'invalid household' using errcode = '22023';
    end if;
    if v_value is null then
      v_household_known := true;
    else
      select id into v_household from public.households
        where wedding_id = p_wedding and archived_at is null and lower(name) = lower(v_value);
      v_household_known := v_household is not null;
    end if;
  elsif p_action = 'age' then
    if v_value is not null and v_value not in ('adult', 'child') then
      raise exception 'invalid guest' using errcode = '22023';
    end if;
  elsif p_action = 'priority' then
    if v_value is not null and v_value not in ('must', 'want', 'maybe') then
      raise exception 'invalid guest' using errcode = '22023';
    end if;
  elsif p_action in ('tag_add', 'tag_remove') then
    if v_value is null or char_length(v_value) > 30 or v_value ~ '[;,|]' then
      raise exception 'invalid guest' using errcode = '22023';
    end if;
  elsif p_action = 'reply' then
    if v_value is null or v_value not in ('accepted', 'declined', 'pending') then
      raise exception 'invalid status' using errcode = '22023';
    end if;
  elsif p_action = 'meal' then
    if v_value is not null then
      if v_value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'invalid meal option' using errcode = '22023';
      end if;
      v_meal := v_value::uuid;
      select active into v_meal_active from public.meal_options
        where id = v_meal and event_id = p_event and wedding_id = p_wedding;
      if not found then
        raise exception 'invalid meal option' using errcode = '22023';
      end if;
    end if;
  end if;

  if v_event_action then
    if p_event is null
       or not exists (select 1 from public.events where id = p_event and wedding_id = p_wedding) then
      raise exception 'not permitted' using errcode = '42501';
    end if;
    if char_length(v_reason) not between 1 and 200 then
      raise exception 'invalid reason' using errcode = '22023';
    end if;
  end if;

  -- Every id must be this wedding's guest; lock them in a fixed order.
  perform 1 from public.guests
    where id = any (v_ids) and wedding_id = p_wedding order by id for update;
  if (select count(*) from public.guests where id = any (v_ids) and wedding_id = p_wedding) <> v_count then
    raise exception 'not permitted' using errcode = '42501';
  end if;

  for v_item in
    select (e->>'id')::uuid as id, (e->>'version')::integer as version,
           e->>'status' as status, (e->>'meal')::uuid as meal
      from jsonb_array_elements(p_items) e order by 1
  loop
    select * into v_row from public.guests where id = v_item.id;

    if v_row.archived_at is not null then
      if p_action = 'remove' then
        v_unchanged := v_unchanged + 1;
        continue;
      end if;
      raise exception 'guest changed, reload' using errcode = '55000';
    end if;

    if v_event_action then
      select * into v_member from public.invitation_members
        where guest_id = v_row.id and event_id = p_event and active;
      if not found then
        if v_item.status is not null then
          raise exception 'guest changed, reload' using errcode = '55000';
        end if;
        v_skipped := v_skipped || jsonb_build_object('id', v_row.id, 'reason', 'not_invited');
        continue;
      end if;
      if v_item.status is distinct from v_member.rsvp_status
         or v_item.meal is distinct from v_member.meal_option_id then
        raise exception 'guest changed, reload' using errcode = '55000';
      end if;

      if p_action = 'reply' then
        if v_member.rsvp_status = v_value then
          v_unchanged := v_unchanged + 1;
          continue;
        end if;
      else
        if v_member.rsvp_status <> 'accepted' then
          v_skipped := v_skipped || jsonb_build_object('id', v_row.id,
            'reason', case when v_member.rsvp_status = 'pending' then 'waiting' else 'declined' end);
          continue;
        end if;
        if v_member.meal_option_id is not distinct from v_meal then
          v_unchanged := v_unchanged + 1;
          continue;
        end if;
        if v_meal is not null and v_meal_active is distinct from true then
          v_skipped := v_skipped || jsonb_build_object('id', v_row.id, 'reason', 'meal_inactive');
          continue;
        end if;
      end if;

      perform 1 from public.invitations where id = v_member.invitation_id for update;
      -- Attending again keeps the meal they had; anything else clears it (apply_member_response).
      perform app_private.apply_member_response(
        v_member.id,
        case when p_action = 'reply' then v_value else 'accepted' end,
        case when p_action = 'reply' then v_member.meal_option_id else v_meal end,
        true,
        v_reason);
      update public.invitations set version = version + 1, last_responded_at = now()
        where id = v_member.invitation_id;
      insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
        values (p_wedding, v_user, 'invitation', v_member.invitation_id, 'rsvp.overridden',
                jsonb_build_object(
                  'status', case when p_action = 'reply' then v_value else 'accepted' end,
                  'reason', v_reason, 'bulk', true),
                v_wedding.revision + 1);
      v_replies := v_replies + 1;
      v_changed := v_changed + 1;
      continue;
    end if;

    -- Guest fields: already as asked first, then skips, then the version.
    if p_action = 'household' then
      if (v_household_known and v_row.household_id is not distinct from v_household) then
        v_unchanged := v_unchanged + 1;
        continue;
      end if;
    elsif p_action = 'age' then
      if v_row.age_group is not distinct from v_value then
        v_unchanged := v_unchanged + 1;
        continue;
      end if;
    elsif p_action = 'priority' then
      if v_row.priority is not distinct from v_value then
        v_unchanged := v_unchanged + 1;
        continue;
      end if;
    elsif p_action = 'tag_add' then
      if exists (select 1 from unnest(v_row.tags) t where lower(t) = lower(v_value)) then
        v_unchanged := v_unchanged + 1;
        continue;
      end if;
      if cardinality(v_row.tags) >= 10 then
        v_skipped := v_skipped || jsonb_build_object('id', v_row.id, 'reason', 'tags_full');
        continue;
      end if;
    elsif p_action = 'tag_remove' then
      if not exists (select 1 from unnest(v_row.tags) t where lower(t) = lower(v_value)) then
        v_unchanged := v_unchanged + 1;
        continue;
      end if;
    end if;

    if v_row.version <> v_item.version then
      raise exception 'guest changed, reload' using errcode = '55000';
    end if;

    if p_action = 'household' then
      if not v_household_known then
        v_household := (app_private.resolve_household(p_wedding, v_value)).o_id;
        v_household_known := true;
      end if;
      update public.guests set household_id = v_household where id = v_row.id;
      insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
        values (p_wedding, v_user, 'guest', v_row.id, 'guest.updated',
                jsonb_build_object('fields', jsonb_build_array('household'), 'bulk', true), v_wedding.revision);
    elsif p_action = 'age' then
      update public.guests set age_group = v_value where id = v_row.id;
      insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
        values (p_wedding, v_user, 'guest', v_row.id, 'guest.updated',
                jsonb_build_object('fields', jsonb_build_array('age_group'), 'bulk', true), v_wedding.revision);
    elsif p_action = 'priority' then
      update public.guests set priority = v_value where id = v_row.id;
      insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
        values (p_wedding, v_user, 'guest', v_row.id, 'guest.updated',
                jsonb_build_object('fields', jsonb_build_array('priority'), 'bulk', true), v_wedding.revision);
    elsif p_action in ('tag_add', 'tag_remove') then
      update public.guests
        set tags = case when p_action = 'tag_add' then tags || v_value
                        else array(select t from unnest(tags) with ordinality u(t, o)
                                    where lower(t) <> lower(v_value) order by o) end
        where id = v_row.id;
      insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
        values (p_wedding, v_user, 'guest', v_row.id, 'guest.updated',
                jsonb_build_object('fields', jsonb_build_array('tags'), 'bulk', true), v_wedding.revision);
    else
      update public.guests set archived_at = now() where id = v_row.id;
      for v_m in select event_id from public.invitation_members where guest_id = v_row.id and active loop
        perform app_private.seating_on_member_change(v_m.event_id, v_row.id, null);
      end loop;
      insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
        values (p_wedding, v_user, 'guest', v_row.id, 'guest.archived',
                jsonb_build_object('bulk', true), v_wedding.revision);
    end if;
    v_changed := v_changed + 1;
  end loop;

  -- One wedding revision for the whole batch of answers, as one override moves it once.
  if v_replies > 0 then
    update public.weddings set revision = revision + 1 where id = p_wedding;
  end if;

  return jsonb_build_object('changed', v_changed, 'unchanged', v_unchanged, 'skipped', v_skipped);
end;
$$;
revoke all on function public.bulk_update_guests(uuid, jsonb, text, text, uuid, text) from public, anon;
grant execute on function public.bulk_update_guests(uuid, jsonb, text, text, uuid, text) to authenticated;
