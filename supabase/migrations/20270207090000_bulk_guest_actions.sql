-- ADR-071: bulk edits on the guest list, and a household added with its people in one step.
--
-- bulk_update_guests: one call, one transaction. Every ticked guest changes, or none does. The
-- rules mirror src/domain/guests/bulk.ts (planGuestBulk):
--   * household: a name finds the active household (ignoring case) or creates it, only if someone
--     actually moves; no name takes them out of their household.
--   * age: adult, child or not set.
--   * tag_add / tag_remove: one tag, matched ignoring case; a guest with 10 tags is skipped.
--   * remove: archives, releasing seats like set_guest_archived. Already archived is unchanged.
--   * reply / meal: the chosen event only, with a reason, through apply_member_response (the same
--     path as override_rsvp_response): a decline clears the meal and keeps any seat (ADR-070).
--     Not invited is skipped; a meal is set only for someone attending.
-- A guest already as asked is "unchanged" before versions are checked, so a retry of a batch that
-- already applied is a no-op. Guest fields check each guest's version. Reply and meal check the
-- status and meal the person saw instead, so an answer that moved since stops the whole change.
create function public.bulk_update_guests(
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
     or p_action not in ('household', 'age', 'tag_add', 'tag_remove', 'remove', 'reply', 'meal')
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

-- "Add a household": the household and its people, together or not at all. Each person is a guest
-- row as create_guest takes it (any household key in it is ignored). A name already used by an
-- active household is refused (23505), so this never quietly adds people to someone else's.
create function public.create_household_with_guests(
  p_wedding uuid,
  p_name text,
  p_address text,
  p_notes text,
  p_guests jsonb,
  p_idempotency_key text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_address text := nullif(btrim(coalesce(p_address, '')), '');
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_hash text;
  v_prior uuid;
  v_id uuid;
  v_guest jsonb;
  v_guest_id uuid;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  if char_length(v_name) not between 1 and 120
     or char_length(coalesce(v_address, '')) > 300
     or char_length(coalesce(v_notes, '')) > 500
     or jsonb_typeof(p_guests) is distinct from 'array'
     or jsonb_array_length(p_guests) not between 1 and 20
     or char_length(coalesce(p_idempotency_key, '')) not between 8 and 128 then
    raise exception 'invalid household' using errcode = '22023';
  end if;
  for v_guest in select * from jsonb_array_elements(p_guests) loop
    if not app_private.guest_row_ok(v_guest) then
      raise exception 'invalid guest' using errcode = '22023';
    end if;
  end loop;
  v_hash := md5(v_name || '|' || coalesce(v_address, '') || '|' || coalesce(v_notes, '') || '|' || p_guests::text);
  v_prior := app_private.idem_claim(v_user, 'create_household_with_guests:' || p_wedding::text,
                                    p_idempotency_key, v_hash);
  if v_prior is not null then
    return v_prior;
  end if;
  perform app_private.assert_guest_cap(p_wedding, jsonb_array_length(p_guests));
  insert into public.households (wedding_id, name, address, notes)
    values (p_wedding, v_name, v_address, v_notes) returning id into v_id;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'household', v_id, 'household.created', '{}'::jsonb, v_wedding.revision);
  for v_guest in select * from jsonb_array_elements(p_guests) loop
    v_guest_id := app_private.insert_guest(p_wedding, v_guest - 'household', v_id, null);
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'guest', v_guest_id, 'guest.created', '{}'::jsonb, v_wedding.revision);
  end loop;
  perform app_private.idem_done(v_user, 'create_household_with_guests:' || p_wedding::text,
                                p_idempotency_key, v_id);
  return v_id;
end;
$$;
revoke all on function public.create_household_with_guests(uuid, text, text, text, jsonb, text) from public, anon;
grant execute on function public.create_household_with_guests(uuid, text, text, text, jsonb, text) to authenticated;
