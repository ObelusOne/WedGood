-- INTAKE-3 (ADR-082): the review screen's one save.
--
-- apply_intake_review writes everything the couple entered from one document in one transaction:
-- a new record or the chosen saved one (checked against the version they saw), venue or vendor
-- facts, spaces, What's included, one quote or several package options with their cost lines, the
-- file's links, and the item marked done. It reuses the existing functions for every write, so
-- their own rules (fields, limits, locks, audit) apply unchanged. Values only fill empty fields
-- unless the couple chose the file's value over a saved one ("replace"); a "fill" aimed at a saved
-- value is refused. Unknown values are left out of the payload and stay null.

alter table public.intake_items
  add column document_type text
    check (document_type is null or document_type in ('brochure', 'package_menu', 'quote', 'contract', 'receipt', 'other')),
  add column applied jsonb,
  add constraint intake_items_applied_type check ((applied is null) = (document_type is null));

-- A count from the payload: a whole number in range, else null for absent; anything else is refused.
create function app_private.intake_count(p jsonb) returns integer
language plpgsql immutable set search_path = ''
as $$
begin
  if p is null or jsonb_typeof(p) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p) <> 'number' or (p #>> '{}') !~ '^\d{1,6}$' then
    raise exception 'invalid review' using errcode = '22023';
  end if;
  return (p #>> '{}')::integer;
end;
$$;

-- Text from the payload: trimmed, null when absent or blank; a non-string is refused.
create function app_private.intake_text(p jsonb) returns text
language plpgsql immutable set search_path = ''
as $$
begin
  if p is null or jsonb_typeof(p) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p) <> 'string' then
    raise exception 'invalid review' using errcode = '22023';
  end if;
  return nullif(btrim(p #>> '{}'), '');
end;
$$;

-- One field change: {"value": …, "mode": "fill" | "replace"}. A fill needs an empty saved value.
create function app_private.intake_field_mode(p jsonb, p_saved_is_null boolean) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v_mode text;
begin
  if p is null then
    return null;
  end if;
  if jsonb_typeof(p) <> 'object' or jsonb_typeof(p -> 'value') in ('null', 'object', 'array')
     or p -> 'value' is null then
    raise exception 'invalid review' using errcode = '22023';
  end if;
  v_mode := p ->> 'mode';
  if v_mode is null or v_mode not in ('fill', 'replace') then
    raise exception 'invalid review' using errcode = '22023';
  end if;
  if v_mode = 'fill' and not p_saved_is_null then
    raise exception 'record changed, reload' using errcode = '55000';
  end if;
  return v_mode;
end;
$$;

create function public.apply_intake_review(
  p_wedding uuid,
  p_item uuid,
  p_expected_item_version integer,
  p_idempotency_key text,
  p_review jsonb,
  -- The chosen saved record's version as the couple saw it; null for a new record or none.
  p_expected_record_version integer default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_item public.intake_items%rowtype;
  v_doc public.documents%rowtype;
  v_cand public.candidates%rowtype;
  v_venue public.venues%rowtype;
  v_op text := 'apply_intake_review:' || p_wedding::text;
  v_replay uuid;
  v_type text := p_review ->> 'type';
  v_record jsonb := p_review -> 'record';
  v_record_mode text := p_review #>> '{record,mode}';
  v_facts jsonb := coalesce(p_review -> 'facts', '{}'::jsonb);
  v_spaces jsonb := coalesce(p_review -> 'spaces', '[]'::jsonb);
  v_inclusions jsonb := coalesce(p_review -> 'inclusions', '[]'::jsonb);
  v_quotes jsonb := coalesce(p_review -> 'quotes', '[]'::jsonb);
  v_candidate uuid;
  v_version integer;
  v_key text;
  v_fact_names text[] := '{}';
  -- Fact values: the saved value unless the payload fills or replaces it.
  v_pricing text;
  v_seated integer;
  v_ceremony integer;
  v_max integer;
  v_general text;
  v_contact_name text;
  v_contact_email text;
  v_website text;
  v_candidate_facts boolean := false;
  v_profile_facts boolean := false;
  v_space jsonb;
  v_space_row public.venue_spaces%rowtype;
  v_space_seated integer;
  v_space_standing integer;
  v_spaces_added integer := 0;
  v_spaces_updated integer := 0;
  v_inc jsonb;
  v_inc_row public.candidate_inclusions%rowtype;
  v_inc_found boolean;
  v_inc_status text;
  v_inc_note text;
  v_inc_needs text[] := '{}';
  v_quote jsonb;
  v_line jsonb;
  v_proposal uuid;
  v_proposals uuid[] := '{}';
  v_line_ids uuid[];
  v_line_id uuid;
  v_parent integer;
  v_line_count integer := 0;
  v_index integer;
  v_commitment uuid;
  v_result jsonb;
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  if p_item is null or p_expected_item_version is null or p_review is null
     or jsonb_typeof(p_review) <> 'object'
     or v_type is null or v_type not in ('brochure', 'package_menu', 'quote', 'contract', 'receipt', 'other')
     or v_record_mode is null or v_record_mode not in ('saved', 'new', 'none')
     or jsonb_typeof(v_facts) <> 'object' or jsonb_typeof(v_spaces) <> 'array'
     or jsonb_typeof(v_inclusions) <> 'array' or jsonb_typeof(v_quotes) <> 'array'
     or jsonb_array_length(v_spaces) > 30 or jsonb_array_length(v_inclusions) > 15
     or jsonb_array_length(v_quotes) > 10
     or char_length(coalesce(p_idempotency_key, '')) not between 8 and 128 then
    raise exception 'invalid review' using errcode = '22023';
  end if;
  -- What each type may carry: details need a record; a quote is one option, a package menu up to ten;
  -- contracts, receipts and anything else save no details (Record a booking or a payment follows).
  if (v_type in ('brochure', 'package_menu', 'quote', 'contract', 'receipt') and v_record_mode = 'none')
     or (v_type = 'quote' and jsonb_array_length(v_quotes) <> 1)
     or (v_type = 'package_menu' and jsonb_array_length(v_quotes) < 1)
     or (v_type not in ('quote', 'package_menu') and jsonb_array_length(v_quotes) > 0)
     or (v_type <> 'brochure' and (v_facts <> '{}'::jsonb or jsonb_array_length(v_spaces) > 0
                                   or jsonb_array_length(v_inclusions) > 0))
     or (v_record_mode = 'saved' and p_expected_record_version is null)
     or (v_record_mode <> 'saved' and p_expected_record_version is not null) then
    raise exception 'invalid review' using errcode = '22023';
  end if;

  v_replay := app_private.idem_claim(v_user, v_op, p_idempotency_key,
    md5(jsonb_build_array(p_item, p_expected_item_version, p_expected_record_version, p_review)::text));
  if v_replay is not null then
    select applied into v_result from public.intake_items where id = v_replay and wedding_id = p_wedding;
    return v_result;
  end if;

  select * into v_item from public.intake_items where id = p_item and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_item.status <> 'to_check' or v_item.version <> p_expected_item_version then
    raise exception 'intake item changed, reload' using errcode = '55000';
  end if;
  select * into v_doc from public.documents where id = v_item.document_id and wedding_id = p_wedding;
  if not found or v_doc.archived_at is not null or v_doc.scan_status not in ('unscanned', 'clean') then
    raise exception 'document changed, reload' using errcode = '55000';
  end if;

  -- ------------------------------------------------------------ the record
  if v_record_mode = 'saved' then
    if (v_record ->> 'id') is null or (v_record ->> 'id') !~ '^[0-9a-fA-F-]{36}$' then
      raise exception 'invalid review' using errcode = '22023';
    end if;
    v_candidate := (v_record ->> 'id')::uuid;
    select * into v_cand from public.candidates where id = v_candidate and wedding_id = p_wedding for update;
    if not found then
      raise exception 'not permitted' using errcode = '42501';
    end if;
    if v_cand.archived_at is not null or v_cand.version <> p_expected_record_version then
      raise exception 'candidate changed, reload' using errcode = '55000';
    end if;
  elsif v_record_mode = 'new' then
    if (v_record ->> 'kind') is null or (v_record ->> 'kind') not in ('venue', 'vendor') then
      raise exception 'invalid review' using errcode = '22023';
    end if;
    -- create_candidate checks the name and category and needs vendors.manage.
    v_candidate := public.create_candidate(p_wedding, v_record ->> 'kind',
      case when v_record ->> 'kind' = 'venue' then 'venue' else v_record ->> 'category' end,
      app_private.intake_text(v_record -> 'name'));
    select * into v_cand from public.candidates where id = v_candidate;
  end if;

  -- ------------------------------------------------------------ facts (brochure)
  if v_facts <> '{}'::jsonb then
    if exists (select 1 from jsonb_object_keys(v_facts) k
                where k not in ('pricing_display', 'seated_capacity', 'ceremony_capacity', 'max_guests',
                                'general_email', 'contact_name', 'contact_email', 'contact_website')) then
      raise exception 'invalid review' using errcode = '22023';
    end if;
    select * into v_venue from public.venues where candidate_id = v_candidate;
    v_pricing := v_cand.pricing_display;
    v_seated := v_venue.seated_capacity;
    v_ceremony := v_venue.ceremony_capacity;
    v_max := v_venue.max_guests;
    v_general := v_cand.general_email;
    v_contact_name := v_cand.contact_name;
    v_contact_email := v_cand.contact_email;
    v_website := v_cand.contact_website;
    for v_key in select jsonb_object_keys(v_facts) loop
      if v_key in ('seated_capacity', 'ceremony_capacity', 'max_guests') and v_cand.kind <> 'venue' then
        raise exception 'venue fields apply to venues only' using errcode = '22023';
      end if;
      perform app_private.intake_field_mode(v_facts -> v_key, case v_key
        when 'pricing_display' then v_pricing is null
        when 'seated_capacity' then v_seated is null
        when 'ceremony_capacity' then v_ceremony is null
        when 'max_guests' then v_max is null
        when 'general_email' then v_general is null
        when 'contact_name' then v_contact_name is null
        when 'contact_email' then v_contact_email is null
        else v_website is null end);
      case v_key
        when 'pricing_display' then v_pricing := app_private.intake_text(v_facts #> '{pricing_display,value}');
        when 'seated_capacity' then v_seated := app_private.intake_count(v_facts #> '{seated_capacity,value}');
        when 'ceremony_capacity' then v_ceremony := app_private.intake_count(v_facts #> '{ceremony_capacity,value}');
        when 'max_guests' then v_max := app_private.intake_count(v_facts #> '{max_guests,value}');
        when 'general_email' then v_general := app_private.intake_text(v_facts #> '{general_email,value}');
        when 'contact_name' then v_contact_name := app_private.intake_text(v_facts #> '{contact_name,value}');
        when 'contact_email' then v_contact_email := app_private.intake_text(v_facts #> '{contact_email,value}');
        else v_website := app_private.intake_text(v_facts #> '{contact_website,value}');
      end case;
      v_fact_names := array_append(v_fact_names, v_key);
      if v_key in ('pricing_display', 'seated_capacity', 'ceremony_capacity') then
        v_candidate_facts := true;
      else
        v_profile_facts := true;
      end if;
    end loop;

    v_version := v_cand.version;
    if v_candidate_facts then
      v_version := public.update_candidate(p_wedding, v_candidate, v_version, v_cand.category, v_cand.name,
        v_cand.source_url, v_cand.source_checked_on, v_cand.location, v_pricing, v_cand.price_minor,
        v_cand.price_basis, v_cand.notes, v_seated, v_ceremony);
    end if;
    if v_profile_facts then
      perform public.update_candidate_profile(p_wedding, v_candidate, v_version, v_general, v_contact_name,
        v_contact_email, v_max, v_cand.availability, v_cand.country_code, v_cand.subdivision_code,
        v_cand.locality_name, v_cand.locality_place_id, v_cand.admin2_name, v_cand.street_address,
        v_cand.postal_code, v_cand.address_source, v_cand.address_original, v_cand.address_source_url,
        v_cand.address_review_reason, v_cand.region_id, v_website, false, null, v_venue.airport_minutes);
    end if;
  end if;

  -- ------------------------------------------------------------ spaces (brochure, venues)
  for v_space in select value from jsonb_array_elements(v_spaces) loop
    if v_cand.kind is distinct from 'venue' or jsonb_typeof(v_space) <> 'object' then
      raise exception 'invalid review' using errcode = '22023';
    end if;
    if v_space ? 'id' then
      select * into v_space_row from public.venue_spaces
        where id = (v_space ->> 'id')::uuid and wedding_id = p_wedding and candidate_id = v_candidate
        for update;
      if not found or v_space_row.archived_at is not null
         or v_space_row.version is distinct from app_private.intake_count(v_space -> 'version') then
        raise exception 'space changed, reload' using errcode = '55000';
      end if;
      v_space_seated := v_space_row.seated_capacity;
      v_space_standing := v_space_row.standing_capacity;
      if app_private.intake_field_mode(v_space -> 'seated', v_space_seated is null) is not null then
        v_space_seated := app_private.intake_count(v_space #> '{seated,value}');
      end if;
      if app_private.intake_field_mode(v_space -> 'standing', v_space_standing is null) is not null then
        v_space_standing := app_private.intake_count(v_space #> '{standing,value}');
      end if;
      perform public.update_venue_space(p_wedding, v_space_row.id, v_space_row.version, v_space_row.name,
        v_space_seated, v_space_standing, v_space_row.notes);
      v_spaces_updated := v_spaces_updated + 1;
    else
      perform public.create_venue_space(p_wedding, v_candidate, app_private.intake_text(v_space -> 'name'),
        app_private.intake_count(v_space -> 'seated'), app_private.intake_count(v_space -> 'standing'));
      v_spaces_added := v_spaces_added + 1;
    end if;
  end loop;

  -- ------------------------------------------------------------ What's included (brochure)
  for v_inc in select value from jsonb_array_elements(v_inclusions) loop
    if v_candidate is null or jsonb_typeof(v_inc) <> 'object' or (v_inc ->> 'mode') is null
       or (v_inc ->> 'mode') not in ('fill', 'replace') then
      raise exception 'invalid review' using errcode = '22023';
    end if;
    v_inc_status := v_inc ->> 'status';
    v_inc_note := app_private.intake_text(v_inc -> 'note');
    select * into v_inc_row from public.candidate_inclusions
      where wedding_id = p_wedding and candidate_id = v_candidate and need = v_inc ->> 'need';
    v_inc_found := found;
    -- A fill adds a need not yet saved, or a note to a saved need with the same status and no note.
    if v_inc ->> 'mode' = 'fill' and v_inc_found
       and (v_inc_row.status <> v_inc_status or v_inc_row.note is not null) then
      raise exception 'record changed, reload' using errcode = '55000';
    end if;
    if v_inc ->> 'mode' = 'replace' and not v_inc_found then
      raise exception 'record changed, reload' using errcode = '55000';
    end if;
    -- save_candidate_inclusion checks the need, status and note and refuses a stale version.
    perform public.save_candidate_inclusion(p_wedding, v_candidate, v_inc ->> 'need',
      coalesce(app_private.intake_count(v_inc -> 'version'), 0), v_inc_status,
      case when v_inc_found then v_inc_row.quantity end, v_inc_note);
    v_inc_needs := array_append(v_inc_needs, v_inc ->> 'need');
  end loop;

  -- ------------------------------------------------------------ quotes (quote, package menu)
  -- Each option is its own quote, so package options stay alternatives: nothing adds them together.
  for v_quote in select value from jsonb_array_elements(v_quotes) loop
    if jsonb_typeof(v_quote) <> 'object' or jsonb_typeof(coalesce(v_quote -> 'lines', '[]'::jsonb)) <> 'array'
       or jsonb_array_length(coalesce(v_quote -> 'lines', '[]'::jsonb)) > 60 then
      raise exception 'invalid review' using errcode = '22023';
    end if;
    v_proposal := public.create_proposal(p_wedding, v_candidate, app_private.intake_text(v_quote -> 'title'),
      (app_private.intake_text(v_quote -> 'receivedOn'))::date, (app_private.intake_text(v_quote -> 'validUntil'))::date,
      null, app_private.intake_text(v_quote -> 'notes'));
    perform public.link_document(p_wedding, v_item.document_id, 'proposal', v_proposal);
    v_proposals := array_append(v_proposals, v_proposal);
    v_line_ids := '{}';
    v_index := 0;
    for v_line in select value from jsonb_array_elements(coalesce(v_quote -> 'lines', '[]'::jsonb)) loop
      if jsonb_typeof(v_line) <> 'object'
         or (jsonb_typeof(v_line -> 'amountMinor') is distinct from 'null' and v_line ? 'amountMinor'
             and coalesce(v_line ->> 'amountMinor', '') !~ '^\d{1,9}$')
         or coalesce(jsonb_typeof(v_line -> 'percentBase'), 'boolean') <> 'boolean'
         or coalesce(jsonb_typeof(v_line -> 'required'), 'boolean') <> 'boolean' then
        raise exception 'invalid review' using errcode = '22023';
      end if;
      -- An "included" line points at an earlier line of the same option by its position.
      v_parent := app_private.intake_count(v_line -> 'includedIn');
      if v_parent is not null and v_parent >= v_index then
        raise exception 'invalid review' using errcode = '22023';
      end if;
      select version into v_version from public.proposals where id = v_proposal;
      v_line_id := public.add_proposal_line(p_wedding, v_proposal, v_version,
        app_private.intake_text(v_line -> 'description'), v_line ->> 'costMode',
        (v_line ->> 'amountMinor')::bigint, app_private.intake_count(v_line -> 'quantity'),
        app_private.intake_count(v_line -> 'minQty'), app_private.intake_count(v_line -> 'maxQty'),
        app_private.intake_count(v_line -> 'rateBp'), coalesce((v_line ->> 'percentBase')::boolean, false),
        coalesce((v_line ->> 'required')::boolean, true), coalesce(v_line ->> 'certainty', 'quoted'),
        case when v_parent is not null then v_line_ids[v_parent + 1] end,
        app_private.intake_text(v_line -> 'evidence'), null, app_private.intake_text(v_line -> 'need'));
      v_line_ids := array_append(v_line_ids, v_line_id);
      v_index := v_index + 1;
      v_line_count := v_line_count + 1;
    end loop;
  end loop;

  -- ------------------------------------------------------------ links and the item
  if v_candidate is not null then
    perform public.link_document(p_wedding, v_item.document_id, 'candidate', v_candidate);
  end if;
  if v_type in ('contract', 'receipt') then
    select id into v_commitment from public.commitments
      where wedding_id = p_wedding and candidate_id = v_candidate and status = 'active'
      limit 1;
    if v_commitment is not null then
      perform public.link_document(p_wedding, v_item.document_id, 'commitment', v_commitment);
    end if;
  end if;

  v_result := jsonb_build_object(
    'type', v_type,
    'candidateId', v_candidate,
    'recordCreated', v_record_mode = 'new',
    'proposalIds', to_jsonb(v_proposals),
    'commitmentId', v_commitment,
    'itemVersion', v_item.version + 1);
  update public.intake_items
    set status = 'done', status_changed_at = now(), document_type = v_type,
        candidate_id = v_candidate, new_record_kind = null, applied = v_result,
        version = version + 1
    where id = p_item;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'intake_item', p_item, 'intake_item.applied',
            jsonb_build_object('type', v_type, 'record', v_record_mode, 'candidate_id', v_candidate,
                               'fields', to_jsonb(v_fact_names), 'spaces_added', v_spaces_added,
                               'spaces_updated', v_spaces_updated, 'inclusions', to_jsonb(v_inc_needs),
                               'quotes', cardinality(v_proposals), 'lines', v_line_count),
            v_wedding.revision);
  perform app_private.idem_done(v_user, v_op, p_idempotency_key, p_item);
  return v_result;
end;
$$;

revoke all on function app_private.intake_count(jsonb) from public, anon, authenticated;
revoke all on function app_private.intake_text(jsonb) from public, anon, authenticated;
revoke all on function app_private.intake_field_mode(jsonb, boolean) from public, anon, authenticated;
revoke all on function public.apply_intake_review(uuid, uuid, integer, text, jsonb, integer) from public, anon;
grant execute on function public.apply_intake_review(uuid, uuid, integer, text, jsonb, integer) to authenticated;
