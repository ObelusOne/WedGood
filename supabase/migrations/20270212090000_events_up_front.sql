-- Events up front (EVT-3, ADR-075): onboarding's "What are you hosting?" and the Events page's
-- "Add several events".
--
--   * create_events(wedding, events, key): several events in one transaction. Each one goes through
--     create_event, so the permission (guest managers), the lock, the payload check, the 12-event
--     limit (54000), the unique name (23505) and the audit row are the ones a single event gets.
--     One bad event refuses the whole batch. A retry with the same key and the same events creates
--     nothing; the same key with different events is refused (23505).
--   * create_wedding gains p_events (a JSON array, optional, last). The events are created inside the
--     same transaction as the wedding and its owner membership, and they are part of the request
--     hash, so a retry after a lost response returns the same wedding without a second set of events.
--     A request without events hashes exactly as before. The old signature is dropped so PostgREST
--     resolves one function per name; named-argument callers keep working.
--
-- No table, policy or grant on a table changes. The planning question (PATH-2) stores nothing.

create function public.create_events(p_wedding uuid, p_events jsonb, p_idempotency_key text default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_prior uuid;
  v_item jsonb;
  v_count integer;
begin
  -- Permission and the wedding's guest lock first, as create_event does.
  perform app_private.lock_wedding_for_guests(p_wedding);
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'events must be a list' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_events);
  if v_count = 0 then
    raise exception 'no events' using errcode = '22023';
  end if;
  if v_count > 12 then
    raise exception 'too many events' using errcode = '54000';
  end if;
  if p_idempotency_key is not null then
    v_prior := app_private.idem_claim(v_user, 'create_events:' || p_wedding::text, p_idempotency_key,
                                      md5(p_events::text));
    if v_prior is not null then return v_count; end if;
  end if;

  for v_item in select e.value from jsonb_array_elements(p_events) with ordinality as e(value, n) order by e.n loop
    perform public.create_event(p_wedding, v_item, null);
  end loop;

  if p_idempotency_key is not null then
    -- The wedding marks the key as used; the count comes from the same request on a retry.
    perform app_private.idem_done(v_user, 'create_events:' || p_wedding::text, p_idempotency_key, p_wedding);
  end if;
  return v_count;
end;
$$;
revoke all on function public.create_events(uuid, jsonb, text) from public, anon;
grant execute on function public.create_events(uuid, jsonb, text) to authenticated;

drop function public.create_wedding(text, text, text, date, text, bigint, integer, text, text, text);

create function public.create_wedding(
  p_name text,
  p_timezone text,
  p_base_currency text,
  p_date date default null,
  p_idempotency_key text default null,
  p_target_budget_minor bigint default null,
  p_target_guest_count integer default null,
  p_location text default null,
  p_partner_one_name text default null,
  p_partner_two_name text default null,
  p_events jsonb default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding uuid;
  v_hash text;
  v_existing public.idempotency_keys%rowtype;
  v_location text := nullif(btrim(coalesce(p_location, '')), '');
  v_one text := nullif(btrim(coalesce(p_partner_one_name, '')), '');
  v_two text := nullif(btrim(coalesce(p_partner_two_name, '')), '');
  -- An empty list is the same as none.
  v_events jsonb := case when p_events = '[]'::jsonb then null else p_events end;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if p_name is null or char_length(btrim(p_name)) = 0 then
    raise exception 'name is required' using errcode = '22023';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise exception 'unknown IANA time zone' using errcode = '22023';
  end if;
  if p_base_currency is null or p_base_currency !~ '^[A-Z]{3}$' then
    raise exception 'base currency must be a 3-letter ISO code' using errcode = '22023';
  end if;
  if p_target_budget_minor is not null and p_target_budget_minor < 0 then
    raise exception 'budget target cannot be negative' using errcode = '22023';
  end if;
  if p_target_guest_count is not null and p_target_guest_count < 0 then
    raise exception 'guest target cannot be negative' using errcode = '22023';
  end if;
  if v_location is not null and char_length(v_location) > 200 then
    raise exception 'location is too long' using errcode = '22023';
  end if;
  if char_length(coalesce(v_one, '')) > 80 or char_length(coalesce(v_two, '')) > 80 then
    raise exception 'partner name is too long' using errcode = '22023';
  end if;
  if v_events is not null and jsonb_typeof(v_events) <> 'array' then
    raise exception 'events must be a list' using errcode = '22023';
  end if;

  if p_idempotency_key is not null then
    -- concat_ws skips a null, so a request without events hashes exactly as it did before.
    v_hash := md5(concat_ws('|', btrim(p_name), p_timezone, p_base_currency,
      coalesce(p_date::text, ''), coalesce(p_target_budget_minor::text, ''),
      coalesce(p_target_guest_count::text, ''), coalesce(v_location, ''),
      coalesce(v_one, ''), coalesce(v_two, ''), v_events::text));
    insert into public.idempotency_keys (actor_scope, operation, key, request_hash)
      values (v_user::text, 'create_wedding', p_idempotency_key, v_hash)
      on conflict do nothing;
    select * into v_existing from public.idempotency_keys
      where actor_scope = v_user::text and operation = 'create_wedding' and key = p_idempotency_key
      for update;
    if v_existing.request_hash <> v_hash then
      raise exception 'idempotency key reused with different request' using errcode = '23505';
    end if;
    if v_existing.response_ref is not null then
      return v_existing.response_ref;
    end if;
  end if;

  insert into public.weddings (name, date, timezone, base_currency, target_budget_minor,
                               target_guest_count, location, partner_one_name, partner_two_name,
                               created_by)
    values (btrim(p_name), p_date, p_timezone, p_base_currency, p_target_budget_minor,
            p_target_guest_count, v_location, v_one, v_two, v_user)
    returning id into v_wedding;

  insert into public.memberships (wedding_id, user_id, role)
    values (v_wedding, v_user, 'owner');

  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (v_wedding, v_user, 'wedding', v_wedding, 'wedding.created',
            jsonb_build_object('timezone', p_timezone, 'base_currency', p_base_currency), 1);

  -- The owner can manage guests now, so each event goes through the same function as any other.
  -- A refused event refuses the wedding too: nothing above is kept.
  if v_events is not null then
    perform public.create_events(v_wedding, v_events, null);
  end if;

  if p_idempotency_key is not null then
    update public.idempotency_keys set response_ref = v_wedding
      where actor_scope = v_user::text and operation = 'create_wedding' and key = p_idempotency_key;
  end if;

  return v_wedding;
end;
$$;
revoke all on function public.create_wedding(text, text, text, date, text, bigint, integer, text, text, text, jsonb) from public, anon;
grant execute on function public.create_wedding(text, text, text, date, text, bigint, integer, text, text, text, jsonb) to authenticated;
