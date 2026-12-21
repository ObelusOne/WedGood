-- ADR-053: bulk import of venues and vendors from a spreadsheet.
--
-- One call, one transaction: every row is created through create_candidate_with_profile, so each
-- record gets exactly the checks, defaults and audit events of the Add form, and one bad row
-- rolls the whole batch back. The app has already parsed, validated and previewed the file;
-- this re-checks the shape and lets the existing functions re-check every value.
--
-- Idempotency: the key is claimed with a hash of the person's request (the file text and their
-- choices) computed by the app, not of the rows. A retried import whose rows now look like
-- duplicates of what the first attempt saved still returns the first result instead of
-- importing a smaller set or failing. Keys are per person and per wedding, so a caller can only
-- ever replay their own import.
--
-- Nothing is fetched: no website lookup, photo import or address directory call happens here.

create function public.import_candidates(
  p_wedding uuid,
  p_rows jsonb,
  p_idempotency_key text,
  p_request_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_op text := 'import_candidates:' || p_wedding::text;
  v_prior uuid;
  v_import uuid := gen_random_uuid();
  v_summary jsonb;
  v_row jsonb;
  v_kind text;
  v_venues integer := 0;
  v_vendors integer := 0;
  v_allowed text[] := array[
    'kind', 'category', 'name', 'source_url', 'location', 'pricing_display', 'price_minor',
    'price_basis', 'notes', 'seated_capacity', 'ceremony_capacity', 'general_email',
    'contact_name', 'contact_email', 'contact_website', 'max_guests', 'airport_minutes',
    'availability', 'venue_category', 'country_code', 'subdivision_code', 'locality_name',
    'street_address', 'postal_code', 'address_source', 'address_original', 'address_review_reason'
  ];
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128
     or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$'
     or p_rows is null or jsonb_typeof(p_rows) <> 'array'
     or jsonb_array_length(p_rows) > 500 then
    raise exception 'invalid import' using errcode = '22023';
  end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(v_row) <> 'object'
       or exists (select 1 from jsonb_object_keys(v_row) k where k <> all (v_allowed))
       or exists (select 1 from jsonb_each(v_row) e where jsonb_typeof(e.value) not in ('string', 'number'))
       or (v_row ->> 'kind') is null or (v_row ->> 'kind') not in ('venue', 'vendor')
       or (v_row ->> 'address_source') not in ('manual', 'location_text') then
      raise exception 'invalid import row' using errcode = '22023';
    end if;
  end loop;

  v_prior := app_private.idem_claim(v_user, v_op, p_idempotency_key, p_request_hash);
  if v_prior is not null then
    select safe_changes into v_summary from public.audit_events
     where wedding_id = p_wedding and entity_type = 'candidate_import' and entity_id = v_prior
       and action = 'candidate.imported'
     limit 1;
    return jsonb_build_object(
      'import', v_prior,
      'venues', coalesce((v_summary ->> 'venues')::integer, 0),
      'vendors', coalesce((v_summary ->> 'vendors')::integer, 0),
      'repeated', true);
  end if;
  if jsonb_array_length(p_rows) = 0 then
    -- Rolls the claim back with everything else.
    raise exception 'nothing to import' using errcode = '22023';
  end if;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_kind := v_row ->> 'kind';
    perform public.create_candidate_with_profile(
      p_wedding => p_wedding,
      p_kind => v_kind,
      p_category => v_row ->> 'category',
      p_name => v_row ->> 'name',
      p_source_url => v_row ->> 'source_url',
      p_location => v_row ->> 'location',
      p_pricing_display => v_row ->> 'pricing_display',
      p_price_minor => (v_row ->> 'price_minor')::bigint,
      p_price_basis => v_row ->> 'price_basis',
      p_notes => v_row ->> 'notes',
      p_seated_capacity => (v_row ->> 'seated_capacity')::integer,
      p_ceremony_capacity => (v_row ->> 'ceremony_capacity')::integer,
      p_general_email => v_row ->> 'general_email',
      p_contact_name => v_row ->> 'contact_name',
      p_contact_email => v_row ->> 'contact_email',
      p_max_guests => (v_row ->> 'max_guests')::integer,
      p_availability => v_row ->> 'availability',
      p_country_code => v_row ->> 'country_code',
      p_subdivision_code => v_row ->> 'subdivision_code',
      p_locality_name => v_row ->> 'locality_name',
      p_street_address => v_row ->> 'street_address',
      p_postal_code => v_row ->> 'postal_code',
      p_address_source => v_row ->> 'address_source',
      p_address_original => v_row ->> 'address_original',
      p_address_review_reason => v_row ->> 'address_review_reason',
      p_contact_website => v_row ->> 'contact_website',
      p_set_venue_category => v_kind = 'venue',
      p_venue_category => v_row ->> 'venue_category',
      p_airport_minutes => (v_row ->> 'airport_minutes')::integer
    );
    if v_kind = 'venue' then v_venues := v_venues + 1; else v_vendors := v_vendors + 1; end if;
  end loop;

  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'candidate_import', v_import, 'candidate.imported',
            jsonb_build_object('venues', v_venues, 'vendors', v_vendors), v_wedding.revision);
  perform app_private.idem_done(v_user, v_op, p_idempotency_key, v_import);
  return jsonb_build_object('import', v_import, 'venues', v_venues, 'vendors', v_vendors, 'repeated', false);
end;
$$;

revoke all on function public.import_candidates(uuid, jsonb, text, text) from public, anon;
grant execute on function public.import_candidates(uuid, jsonb, text, text) to authenticated;
