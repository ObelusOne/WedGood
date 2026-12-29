-- The guest import carries each guest's priority tier (ADR-021 amendment, 2026-12-29).
--
-- guest_row_ok accepts an optional 'priority' key: null, absent, or one of the tiers
-- ('must', 'want', 'maybe'; ADR-073). insert_guest stores it, so commit_guest_import,
-- create_guest and create_household_with_guests can all set it on a new guest; the app sends it
-- only from an import. update_guest does not read the key: a guest's priority is still changed
-- only through bulk_update_guests (action 'priority'), which is versioned and audited per change.
--
-- Private notes already went through insert_guest into guest_private_details, behind
-- can_read_guest_private, and are unchanged here.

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
  foreach k in array array['name', 'email', 'phone', 'household', 'age_group', 'priority', 'dietary',
                           'accessibility', 'notes', 'side_id'] loop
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
  v := app_private.jtext(j, 'priority');
  if v is not null and v not in ('must', 'want', 'maybe') then return false; end if;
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
                             side_id, wedding_party, priority)
    values (v_id, p_wedding, p_household, p_import, app_private.jtext(p_j, 'name'),
            lower(app_private.jtext(p_j, 'email')), app_private.jtext(p_j, 'phone'),
            app_private.jtext(p_j, 'age_group'), app_private.json_tags(p_j),
            app_private.guest_side_for(p_wedding, p_j), coalesce((p_j ->> 'wedding_party')::boolean, false),
            app_private.jtext(p_j, 'priority'));
  if num_nonnulls(v_diet, v_access, v_notes) > 0 then
    insert into public.guest_private_details (guest_id, wedding_id, dietary, accessibility, notes)
      values (v_id, p_wedding, v_diet, v_access, v_notes);
  end if;
  return v_id;
end;
$$;
revoke all on function app_private.insert_guest(uuid, jsonb, uuid, uuid) from public, anon, authenticated;
