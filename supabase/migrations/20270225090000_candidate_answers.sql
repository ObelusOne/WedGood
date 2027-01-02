-- INTAKE-4 (ADR-082): Still to ask.
--
-- What a comparison still needs from a venue or vendor is worked out in code from what is saved
-- (capacity, the free dates, quote lines) and from the couple's answers, stored here. An answer is
-- either words the couple wrote down ("22% on food and drink") or an explicit "not charged" (shown
-- as "No minimum" or "No deposit" where that reads better). No row means the question is still
-- open: not charged is never the same as unknown, and no answer ever becomes a money amount.
--
-- save_candidate_answers writes several answers for one record in one transaction, each checked
-- against the version the page showed (0 for a question with no answer yet). apply_intake_review is
-- replaced so the review screen's one save can also fill answers a file gives; it only fills
-- questions with no saved answer, through save_candidate_answers, so the rules are in one place.
-- Nothing here sends anything: the questions are copied by the couple into their own reply.

create function app_private.is_answer_question(p_question text) returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_question in ('service_charge', 'tax', 'minimum', 'overtime', 'deposit', 'cancellation', 'travel');
$$;
grant execute on function app_private.is_answer_question(text) to authenticated;

create table public.candidate_answers (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null,
  candidate_id uuid not null,
  question text not null check (app_private.is_answer_question(question)),
  status text not null check (status in ('answered', 'not_charged')),
  answer text check (answer is null or (char_length(answer) between 1 and 300 and answer = btrim(answer))),
  updated_by uuid references auth.users (id) on delete set null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (wedding_id, candidate_id, question),
  -- Words for an answer; none for "not charged", which cancellation terms can never be.
  check ((status = 'answered') = (answer is not null)),
  check (status <> 'not_charged' or question <> 'cancellation'),
  foreign key (wedding_id, candidate_id) references public.candidates (wedding_id, id) on delete cascade
);
create index candidate_answers_candidate_idx on public.candidate_answers (wedding_id, candidate_id);
create trigger candidate_answers_touch before update on public.candidate_answers
  for each row execute function app_private.touch_updated_at_only();

alter table public.candidate_answers enable row level security;
revoke all on public.candidate_answers from anon, authenticated;
grant select on public.candidate_answers to authenticated;
create policy candidate_answers_select_member on public.candidate_answers
  for select to authenticated using (app_private.is_member(wedding_id));

-- p_answers: [{question, status: 'answered' | 'not_charged' | null (clears), answer, version}], at most
-- one entry per question. version is the answer's version as the page showed it, 0 when it had none.
-- An entry that matches what is saved changes nothing. Returns {changed, versions: {question: n}}.
create function public.save_candidate_answers(
  p_wedding uuid,
  p_candidate uuid,
  p_answers jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_entry jsonb;
  v_question text;
  v_status text;
  v_answer text;
  v_expected integer;
  v_row public.candidate_answers%rowtype;
  v_found boolean;
  v_seen text[] := '{}';
  v_saved text[] := '{}';
  v_cleared text[] := '{}';
  v_versions jsonb := '{}'::jsonb;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  if p_candidate is null or p_answers is null or jsonb_typeof(p_answers) <> 'array'
     or jsonb_array_length(p_answers) not between 1 and 7 then
    raise exception 'invalid answers' using errcode = '22023';
  end if;
  -- Locks the record row, so two saves for the same record are serialized; archived is refused.
  perform app_private.lock_candidate_for_inclusions(p_wedding, p_candidate);

  for v_entry in select value from jsonb_array_elements(p_answers) loop
    if jsonb_typeof(v_entry) <> 'object'
       or coalesce(jsonb_typeof(v_entry -> 'answer'), 'null') not in ('null', 'string')
       or coalesce(jsonb_typeof(v_entry -> 'status'), 'null') not in ('null', 'string')
       or jsonb_typeof(v_entry -> 'version') is distinct from 'number'
       or (v_entry ->> 'version') !~ '^\d{1,9}$' then
      raise exception 'invalid answers' using errcode = '22023';
    end if;
    v_question := v_entry ->> 'question';
    v_status := v_entry ->> 'status';
    v_answer := nullif(btrim(coalesce(v_entry ->> 'answer', '')), '');
    v_expected := (v_entry ->> 'version')::integer;
    if v_question is null or not app_private.is_answer_question(v_question) or v_question = any (v_seen)
       or (v_status is not null and v_status not in ('answered', 'not_charged'))
       or (v_status = 'answered' and (v_answer is null or char_length(v_answer) > 300))
       or (v_status is distinct from 'answered' and v_answer is not null)
       or (v_status = 'not_charged' and v_question = 'cancellation') then
      raise exception 'invalid answers' using errcode = '22023';
    end if;
    v_seen := array_append(v_seen, v_question);

    select * into v_row from public.candidate_answers
      where wedding_id = p_wedding and candidate_id = p_candidate and question = v_question
      for update;
    v_found := found;
    if (v_found and v_row.version <> v_expected) or (not v_found and v_expected <> 0) then
      raise exception 'answer changed, reload' using errcode = '55000';
    end if;

    if v_status is null then
      if v_found then
        delete from public.candidate_answers where id = v_row.id;
        v_cleared := array_append(v_cleared, v_question);
      end if;
      v_versions := v_versions || jsonb_build_object(v_question, 0);
    elsif not v_found then
      insert into public.candidate_answers (wedding_id, candidate_id, question, status, answer, updated_by)
        values (p_wedding, p_candidate, v_question, v_status, v_answer, v_user);
      v_saved := array_append(v_saved, v_question);
      v_versions := v_versions || jsonb_build_object(v_question, 1);
    elsif v_row.status = v_status and v_row.answer is not distinct from v_answer then
      v_versions := v_versions || jsonb_build_object(v_question, v_row.version);
    else
      update public.candidate_answers
        set status = v_status, answer = v_answer, updated_by = v_user, version = version + 1
        where id = v_row.id;
      v_saved := array_append(v_saved, v_question);
      v_versions := v_versions || jsonb_build_object(v_question, v_row.version + 1);
    end if;
  end loop;

  -- The audit names the questions and whether they were answered or cleared, never the words.
  if cardinality(v_saved) + cardinality(v_cleared) > 0 then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'candidate', p_candidate, 'candidate.answers_saved',
              jsonb_build_object('saved', to_jsonb(v_saved), 'cleared', to_jsonb(v_cleared)),
              v_wedding.revision);
  end if;
  return jsonb_build_object('changed', cardinality(v_saved) + cardinality(v_cleared), 'versions', v_versions);
end;
$$;
revoke all on function app_private.is_answer_question(text) from public, anon;
revoke all on function public.save_candidate_answers(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_candidate_answers(uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- the review screen's save
-- As INTAKE-3, plus `answers`: [{question, status, answer}] filled from the file. Each is sent to
-- save_candidate_answers as version 0, so an answer saved meanwhile refuses the whole save (55000).

create or replace function public.apply_intake_review(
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
  v_answers jsonb := coalesce(p_review -> 'answers', '[]'::jsonb);
  v_answer jsonb;
  v_answer_payload jsonb := '[]'::jsonb;
  v_answer_questions text[] := '{}';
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
     or jsonb_typeof(v_answers) <> 'array' or jsonb_array_length(v_answers) > 7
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
     or (v_record_mode = 'none' and jsonb_array_length(v_answers) > 0)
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

  -- ------------------------------------------------------------ Still to ask (INTAKE-4)
  -- Answers from the file fill only questions with no saved answer; save_candidate_answers checks
  -- each one (question, status, words) and refuses one saved meanwhile.
  for v_answer in select value from jsonb_array_elements(v_answers) loop
    if jsonb_typeof(v_answer) <> 'object' or v_answer ? 'version' or (v_answer ->> 'status') is null then
      raise exception 'invalid review' using errcode = '22023';
    end if;
    v_answer_payload := v_answer_payload || jsonb_build_array(v_answer || jsonb_build_object('version', 0));
    v_answer_questions := array_append(v_answer_questions, v_answer ->> 'question');
  end loop;
  if jsonb_array_length(v_answer_payload) > 0 then
    perform public.save_candidate_answers(p_wedding, v_candidate, v_answer_payload);
  end if;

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
                               'quotes', cardinality(v_proposals), 'lines', v_line_count,
                               'answers', to_jsonb(v_answer_questions)),
            v_wedding.revision);
  perform app_private.idem_done(v_user, v_op, p_idempotency_key, p_item);
  return v_result;
end;
$$;
