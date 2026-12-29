-- GC-8 (ADR-077): who a guest is related to (their side) and the wedding party.
--
-- Side: each wedding keeps its own short list of sides (at most 6). It starts as the partners'
-- names plus "Both" ("Partner one" and "Partner two" while a name is not set). A guest has at most
-- one side, through guests.side_id with a same-wedding foreign key. Owners and partners add,
-- rename and remove sides (add_guest_side, rename_guest_side, remove_guest_side); removing a side
-- used by guests clears it from them in the same transaction (each such guest's version moves, so
-- an edit form opened before is refused as stale), and the audit keeps only the count.
--
-- The two partner sides follow the partner names while nobody has renamed them: when a partner
-- name changes in wedding details, the matching side is renamed only if it still carries the old
-- name (or the "Partner one" / "Partner two" placeholder), and only if no other side already uses
-- the new name.
--
-- Side names are not sensitive (they are usually the couple's own names): every member of the
-- wedding may read the list. Which side a guest is on is read with the guest row, so only by the
-- people who may read the guest list.
--
-- Wedding party: a yes/no mark on a guest. It says nothing about roles or seating.
--
-- Both are written by create_guest / update_guest (keys side_id and wedding_party in the guest
-- JSON; update_guest keeps the stored value when a key is absent), by commit_guest_import and
-- create_household_with_guests through insert_guest, and by bulk_update_guests (actions 'side'
-- and 'wedding_party'), so they are versioned and audited like the other guest fields.

-- ---------------------------------------------------------------- sides
create table public.guest_sides (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  -- 1 or 2 for the side that follows that partner's name; null for every other side.
  partner smallint check (partner is null or partner in (1, 2)),
  position smallint not null default 0 check (position between 0 and 100),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (wedding_id, id)
);
create unique index guest_sides_name_uq on public.guest_sides (wedding_id, lower(name));
create unique index guest_sides_partner_uq on public.guest_sides (wedding_id, partner)
  where partner is not null;

create trigger guest_sides_touch before update on public.guest_sides
  for each row execute function app_private.touch_updated_at();

alter table public.guest_sides enable row level security;
revoke all on public.guest_sides from anon, authenticated;
grant select on public.guest_sides to authenticated;
create policy guest_sides_select_members on public.guest_sides
  for select to authenticated using (app_private.is_member(wedding_id));

alter table public.guests
  add column side_id uuid,
  add column wedding_party boolean not null default false,
  add constraint guests_wedding_id_side_id_fkey
    foreign key (wedding_id, side_id) references public.guest_sides (wedding_id, id);
create index guests_side_idx on public.guests (side_id) where side_id is not null;

-- A clean side name: spaces collapsed, trimmed; null when empty.
create function app_private.side_name(p_name text) returns text
language sql immutable
set search_path = ''
as $$
  select nullif(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), '');
$$;
revoke all on function app_private.side_name(text) from public, anon, authenticated;

-- The three starting sides. When both partners share a name, the second keeps its placeholder.
create function app_private.seed_guest_sides(p_wedding uuid, p_one text, p_two text) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_one text := coalesce(app_private.side_name(p_one), 'Partner one');
  v_two text := coalesce(app_private.side_name(p_two), 'Partner two');
begin
  if lower(v_two) = lower(v_one) or lower(v_two) = 'both' then
    v_two := 'Partner two';
  end if;
  if lower(v_one) = 'both' then
    v_one := 'Partner one';
  end if;
  insert into public.guest_sides (wedding_id, name, partner, position)
    values (p_wedding, v_one, 1, 1), (p_wedding, v_two, 2, 2), (p_wedding, 'Both', null, 3)
    on conflict do nothing;
end;
$$;
revoke all on function app_private.seed_guest_sides(uuid, text, text) from public, anon, authenticated;

create function app_private.weddings_seed_sides() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.seed_guest_sides(new.id, new.partner_one_name, new.partner_two_name);
  return null;
end;
$$;
revoke all on function app_private.weddings_seed_sides() from public, anon, authenticated;

create trigger weddings_seed_sides after insert on public.weddings
  for each row execute function app_private.weddings_seed_sides();

-- A partner side follows its partner's name until someone renames it.
create function app_private.weddings_follow_partner_sides() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n smallint;
  v_old text;
  v_new text;
begin
  foreach v_n in array array[1, 2]::smallint[] loop
    if v_n = 1 then
      v_old := coalesce(app_private.side_name(old.partner_one_name), 'Partner one');
      v_new := coalesce(app_private.side_name(new.partner_one_name), 'Partner one');
    else
      v_old := coalesce(app_private.side_name(old.partner_two_name), 'Partner two');
      v_new := coalesce(app_private.side_name(new.partner_two_name), 'Partner two');
    end if;
    if v_new is distinct from v_old
       and not exists (select 1 from public.guest_sides
                        where wedding_id = new.id and lower(name) = lower(v_new)
                          and partner is distinct from v_n) then
      update public.guest_sides set name = v_new
        where wedding_id = new.id and partner = v_n and name = v_old;
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function app_private.weddings_follow_partner_sides() from public, anon, authenticated;

create trigger weddings_follow_partner_sides
  after update of partner_one_name, partner_two_name on public.weddings
  for each row execute function app_private.weddings_follow_partner_sides();

-- Weddings made before today.
select app_private.seed_guest_sides(id, partner_one_name, partner_two_name) from public.weddings;

-- Locks the guest list (as every guest write does) and checks the caller is an owner or partner.
create function app_private.lock_wedding_for_sides(p_wedding uuid) returns public.weddings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wedding public.weddings%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  if not app_private.has_role(p_wedding, array['owner', 'partner']::public.membership_role[]) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  return v_wedding;
end;
$$;
revoke all on function app_private.lock_wedding_for_sides(uuid) from public, anon, authenticated;

create function public.add_guest_side(p_wedding uuid, p_name text) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_name text := app_private.side_name(p_name);
  v_id uuid;
begin
  v_wedding := app_private.lock_wedding_for_sides(p_wedding);
  if v_name is null or char_length(v_name) > 80 then
    raise exception 'invalid side' using errcode = '22023';
  end if;
  if (select count(*) from public.guest_sides where wedding_id = p_wedding) >= 6 then
    raise exception 'too many sides' using errcode = '54000';
  end if;
  if exists (select 1 from public.guest_sides where wedding_id = p_wedding and lower(name) = lower(v_name)) then
    raise exception 'side exists' using errcode = '23505';
  end if;
  insert into public.guest_sides (wedding_id, name, position)
    values (p_wedding, v_name,
            (select coalesce(max(position), 0) + 1 from public.guest_sides where wedding_id = p_wedding))
    returning id into v_id;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'guest_side', v_id, 'guest_side.created', '{}'::jsonb, v_wedding.revision);
  return v_id;
end;
$$;
revoke all on function public.add_guest_side(uuid, text) from public, anon;
grant execute on function public.add_guest_side(uuid, text) to authenticated;

-- A renamed partner side stops following the partner name (the trigger only renames a side that
-- still carries the partner's name).
create function public.rename_guest_side(p_wedding uuid, p_side uuid, p_name text, p_version integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_name text := app_private.side_name(p_name);
  v_side public.guest_sides%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_sides(p_wedding);
  if v_name is null or char_length(v_name) > 80 then
    raise exception 'invalid side' using errcode = '22023';
  end if;
  select * into v_side from public.guest_sides where id = p_side and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_side.version <> p_version then
    raise exception 'side changed, reload' using errcode = '55000';
  end if;
  if v_side.name = v_name then
    return;
  end if;
  if exists (select 1 from public.guest_sides
              where wedding_id = p_wedding and lower(name) = lower(v_name) and id <> p_side) then
    raise exception 'side exists' using errcode = '23505';
  end if;
  update public.guest_sides set name = v_name where id = p_side;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'guest_side', p_side, 'guest_side.renamed', '{}'::jsonb, v_wedding.revision);
end;
$$;
revoke all on function public.rename_guest_side(uuid, uuid, text, integer) from public, anon;
grant execute on function public.rename_guest_side(uuid, uuid, text, integer) to authenticated;

-- Removes a side and clears it from its guests (archived guests too, so nothing points at it).
-- p_expected_guests is the count the person was shown; a different count stops with 55000 so
-- nobody clears more guests than they agreed to. Returns how many guests were cleared.
create function public.remove_guest_side(
  p_wedding uuid, p_side uuid, p_version integer, p_expected_guests integer
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_side public.guest_sides%rowtype;
  v_n integer;
begin
  v_wedding := app_private.lock_wedding_for_sides(p_wedding);
  select * into v_side from public.guest_sides where id = p_side and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_side.version <> p_version then
    raise exception 'side changed, reload' using errcode = '55000';
  end if;
  select count(*) into v_n from public.guests
    where wedding_id = p_wedding and side_id = p_side and archived_at is null;
  if v_n <> coalesce(p_expected_guests, -1) then
    raise exception 'side changed, reload' using errcode = '55000';
  end if;
  update public.guests set side_id = null where wedding_id = p_wedding and side_id = p_side;
  delete from public.guest_sides where id = p_side;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'guest_side', p_side, 'guest_side.removed',
            jsonb_build_object('guests', v_n), v_wedding.revision);
  return v_n;
end;
$$;
revoke all on function public.remove_guest_side(uuid, uuid, integer, integer) from public, anon;
grant execute on function public.remove_guest_side(uuid, uuid, integer, integer) to authenticated;

-- ---------------------------------------------------------------- guest JSON
-- side_id: a uuid string or null; wedding_party: true, false or null (null and absent read as
-- false on a new guest and as "keep" on an update).
create or replace function app_private.guest_row_ok(j jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  k text;
  v text;
  tag jsonb;
begin
  if j is null or jsonb_typeof(j) <> 'object' then return false; end if;
  foreach k in array array['name', 'email', 'phone', 'household', 'age_group', 'dietary', 'accessibility', 'notes', 'side_id'] loop
    if coalesce(jsonb_typeof(j -> k), 'null') not in ('null', 'string') then return false; end if;
  end loop;
  if coalesce(jsonb_typeof(j -> 'wedding_party'), 'null') not in ('null', 'boolean') then return false; end if;
  v := j ->> 'side_id';
  if v is not null and v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  if char_length(coalesce(app_private.jtext(j, 'name'), '')) not between 1 and 120 then return false; end if;
  v := app_private.jtext(j, 'email');
  if v is not null and (char_length(v) > 254
      or v !~ '^[^\s@<>()\\,;:"]+@[^\s@<>()\\,;:"]+\.[^\s@<>()\\,;:"]{2,}$') then
    return false;
  end if;
  v := app_private.jtext(j, 'phone');
  if v is not null and (v !~ '^\+?[0-9 ().-]{7,30}$'
      or char_length(regexp_replace(v, '\D', '', 'g')) not between 7 and 15) then
    return false;
  end if;
  if char_length(coalesce(app_private.jtext(j, 'household'), '')) > 120 then return false; end if;
  v := app_private.jtext(j, 'age_group');
  if v is not null and v not in ('adult', 'child') then return false; end if;
  foreach k in array array['dietary', 'accessibility', 'notes'] loop
    if char_length(coalesce(app_private.jtext(j, k), '')) > 500 then return false; end if;
  end loop;
  if coalesce(jsonb_typeof(j -> 'tags'), 'null') not in ('null', 'array') then return false; end if;
  if jsonb_typeof(j -> 'tags') = 'array' then
    if jsonb_array_length(j -> 'tags') > 10 then return false; end if;
    for tag in select * from jsonb_array_elements(j -> 'tags') loop
      if jsonb_typeof(tag) <> 'string' or char_length(btrim(tag #>> '{}')) not between 1 and 30 then
        return false;
      end if;
    end loop;
  end if;
  return true;
end;
$$;

-- The side a guest JSON names, checked to be this wedding's. Null when none is named.
create function app_private.guest_side_for(p_wedding uuid, p_j jsonb) returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_side uuid := (p_j ->> 'side_id')::uuid;
begin
  if v_side is not null
     and not exists (select 1 from public.guest_sides where id = v_side and wedding_id = p_wedding) then
    raise exception 'invalid side' using errcode = '22023';
  end if;
  return v_side;
end;
$$;
revoke all on function app_private.guest_side_for(uuid, jsonb) from public, anon, authenticated;

create or replace function app_private.insert_guest(p_wedding uuid, p_j jsonb, p_household uuid, p_import uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := gen_random_uuid();
  v_diet text := app_private.jtext(p_j, 'dietary');
  v_access text := app_private.jtext(p_j, 'accessibility');
  v_notes text := app_private.jtext(p_j, 'notes');
begin
  if num_nonnulls(v_diet, v_access, v_notes) > 0 and not app_private.can_read_guest_private(p_wedding) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  insert into public.guests (id, wedding_id, household_id, import_id, full_name, email, phone, age_group, tags,
                             side_id, wedding_party)
    values (v_id, p_wedding, p_household, p_import, app_private.jtext(p_j, 'name'),
            lower(app_private.jtext(p_j, 'email')), app_private.jtext(p_j, 'phone'),
            app_private.jtext(p_j, 'age_group'), app_private.json_tags(p_j),
            app_private.guest_side_for(p_wedding, p_j), coalesce((p_j ->> 'wedding_party')::boolean, false));
  if num_nonnulls(v_diet, v_access, v_notes) > 0 then
    insert into public.guest_private_details (guest_id, wedding_id, dietary, accessibility, notes)
      values (v_id, p_wedding, v_diet, v_access, v_notes);
  end if;
  return v_id;
end;
$$;
revoke all on function app_private.insert_guest(uuid, jsonb, uuid, uuid) from public, anon, authenticated;

create or replace function public.update_guest(
  p_wedding uuid, p_guest_id uuid, p_expected_version integer, p_guest jsonb, p_household uuid default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_old public.guests%rowtype;
  v_old_d public.guest_private_details%rowtype;
  v_household uuid := p_household;
  v_hname text;
  v_name text := app_private.jtext(p_guest, 'name');
  v_email text := lower(app_private.jtext(p_guest, 'email'));
  v_phone text := app_private.jtext(p_guest, 'phone');
  v_age text := app_private.jtext(p_guest, 'age_group');
  v_tags text[];
  v_diet text := app_private.jtext(p_guest, 'dietary');
  v_access text := app_private.jtext(p_guest, 'accessibility');
  v_notes text := app_private.jtext(p_guest, 'notes');
  v_side uuid;
  v_party boolean;
  v_details_changed boolean;
  v_fields text[];
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  if not app_private.guest_row_ok(p_guest) then
    raise exception 'invalid guest' using errcode = '22023';
  end if;
  select * into v_old from public.guests where id = p_guest_id and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_old.version <> p_expected_version or v_old.archived_at is not null then
    raise exception 'guest changed, reload' using errcode = '55000';
  end if;
  v_tags := app_private.json_tags(p_guest);
  -- An absent key keeps what is stored.
  v_side := case when p_guest ? 'side_id' then app_private.guest_side_for(p_wedding, p_guest)
                 else v_old.side_id end;
  v_party := case when p_guest ? 'wedding_party'
                  then coalesce((p_guest ->> 'wedding_party')::boolean, false)
                  else v_old.wedding_party end;
  if v_household is not null then
    if not exists (select 1 from public.households
                   where id = v_household and wedding_id = p_wedding and archived_at is null) then
      raise exception 'invalid household' using errcode = '22023';
    end if;
  else
    v_hname := app_private.jtext(p_guest, 'household');
    if v_hname is not null then
      v_household := (app_private.resolve_household(p_wedding, v_hname)).o_id;
    end if;
  end if;
  select * into v_old_d from public.guest_private_details where guest_id = p_guest_id;

  if not app_private.can_read_guest_private(p_wedding) then
    if num_nonnulls(v_diet, v_access, v_notes) > 0 then
      raise exception 'not permitted' using errcode = '42501';
    end if;
    v_diet := v_old_d.dietary;
    v_access := v_old_d.accessibility;
    v_notes := v_old_d.notes;
  end if;
  v_details_changed :=
    v_old_d.dietary is distinct from v_diet
    or v_old_d.accessibility is distinct from v_access
    or v_old_d.notes is distinct from v_notes;
  v_fields := array_remove(array[
    case when v_old.full_name <> v_name then 'name' end,
    case when v_old.email is distinct from v_email then 'email' end,
    case when v_old.phone is distinct from v_phone then 'phone' end,
    case when v_old.age_group is distinct from v_age then 'age_group' end,
    case when v_old.tags is distinct from v_tags then 'tags' end,
    case when v_old.household_id is distinct from v_household then 'household' end,
    case when v_old.side_id is distinct from v_side then 'side' end,
    case when v_old.wedding_party is distinct from v_party then 'wedding_party' end,
    case when v_details_changed then 'private_details' end], null);
  if cardinality(v_fields) = 0 then
    return;
  end if;
  update public.guests
    set full_name = v_name, email = v_email, phone = v_phone, age_group = v_age, tags = v_tags,
        household_id = v_household, side_id = v_side, wedding_party = v_party
    where id = p_guest_id;
  if v_details_changed then
    if num_nonnulls(v_diet, v_access, v_notes) = 0 then
      if num_nonnulls(v_old_d.guest_dietary, v_old_d.guest_accessibility) > 0 then
        -- An update, not the upsert: a check runs on an insert row before ON CONFLICT is resolved.
        update public.guest_private_details
           set dietary = null, accessibility = null, notes = null, updated_at = now()
         where guest_id = p_guest_id;
      else
        delete from public.guest_private_details where guest_id = p_guest_id;
      end if;
    else
      insert into public.guest_private_details (guest_id, wedding_id, dietary, accessibility, notes)
        values (p_guest_id, p_wedding, v_diet, v_access, v_notes)
        on conflict (guest_id) do update
          set dietary = excluded.dietary, accessibility = excluded.accessibility,
              notes = excluded.notes, updated_at = now();
    end if;
  end if;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'guest', p_guest_id, 'guest.updated',
            jsonb_build_object('fields', to_jsonb(v_fields)), v_wedding.revision);
end;
$$;

-- ---------------------------------------------------------------- bulk
-- bulk_update_guests, as in 20270209090000_guest_list_drafts.sql, with two more actions:
--   * side: a side id of this wedding, or no value to clear it.
--   * wedding_party: 'true' or 'false'.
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
  v_side uuid;
  v_party boolean;
  v_event_action boolean := p_action in ('reply', 'meal');
  v_m record;
  v_changed integer := 0;
  v_unchanged integer := 0;
  v_replies integer := 0;
  v_skipped jsonb := '[]'::jsonb;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);

  if p_action is null
     or p_action not in ('household', 'age', 'tag_add', 'tag_remove', 'remove', 'reply', 'meal', 'priority',
                        'side', 'wedding_party')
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
  elsif p_action = 'side' then
    if v_value is not null then
      if v_value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'invalid side' using errcode = '22023';
      end if;
      v_side := v_value::uuid;
      if not exists (select 1 from public.guest_sides where id = v_side and wedding_id = p_wedding) then
        raise exception 'invalid side' using errcode = '22023';
      end if;
    end if;
  elsif p_action = 'wedding_party' then
    if v_value is null or v_value not in ('true', 'false') then
      raise exception 'invalid guest' using errcode = '22023';
    end if;
    v_party := v_value = 'true';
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
    elsif p_action = 'side' then
      if v_row.side_id is not distinct from v_side then
        v_unchanged := v_unchanged + 1;
        continue;
      end if;
    elsif p_action = 'wedding_party' then
      if v_row.wedding_party = v_party then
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
    elsif p_action = 'side' then
      update public.guests set side_id = v_side where id = v_row.id;
      insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
        values (p_wedding, v_user, 'guest', v_row.id, 'guest.updated',
                jsonb_build_object('fields', jsonb_build_array('side'), 'bulk', true), v_wedding.revision);
    elsif p_action = 'wedding_party' then
      update public.guests set wedding_party = v_party where id = v_row.id;
      insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
        values (p_wedding, v_user, 'guest', v_row.id, 'guest.updated',
                jsonb_build_object('fields', jsonb_build_array('wedding_party'), 'bulk', true), v_wedding.revision);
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
