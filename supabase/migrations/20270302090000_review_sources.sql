-- A file's review writes What's included and Good to know with where they came from (ADR-082
-- amendment, owner decisions on the "New look" prototype).
--
--  * candidate_inclusions gains source 'file' and document_id: a need saved from a file's review
--    says which file, and keeps the file's words as its evidence, like a website finding. Saving the
--    need on the tab later keeps both (save_candidate_inclusion never touches them). document_id is
--    cleared if the document is deleted; the need stays.
--  * save_intake_review is what the review screen calls: apply_intake_review (unchanged), then, in
--    the same transaction, the file's provenance on each need it wrote and its Good to know lines.
--    Anything refused refuses the whole save. The whole review, Good to know included, is what the
--    idempotency key covers, because apply_intake_review hashes the review it is given.

alter table public.candidate_inclusions drop constraint candidate_inclusions_source_check;
alter table public.candidate_inclusions
  add constraint candidate_inclusions_source_check check (source in ('manual', 'website', 'file'));
alter table public.candidate_inclusions add column document_id uuid;
alter table public.candidate_inclusions
  add constraint candidate_inclusions_document_fk foreign key (wedding_id, document_id)
    references public.documents (wedding_id, id) on delete set null (document_id);
alter table public.candidate_inclusions
  add constraint candidate_inclusions_document_source check (document_id is null or source = 'file');
create index candidate_inclusions_document_idx
  on public.candidate_inclusions (wedding_id, document_id) where document_id is not null;

-- p_review: as apply_intake_review, plus
--   inclusions[].evidence: the file's words for that need (at most 300), or absent;
--   goodToKnow: [{body, evidence}] (at most 30) for a brochure, quote or package menu with a record.
create function public.save_intake_review(
  p_wedding uuid,
  p_item uuid,
  p_expected_item_version integer,
  p_idempotency_key text,
  p_review jsonb,
  p_expected_record_version integer default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_type text := p_review ->> 'type';
  v_inclusions jsonb := coalesce(p_review -> 'inclusions', '[]'::jsonb);
  v_good jsonb := coalesce(p_review -> 'goodToKnow', '[]'::jsonb);
  v_entry jsonb;
  v_result jsonb;
  v_candidate uuid;
  v_document uuid;
  v_wedding public.weddings%rowtype;
  v_before integer;
  v_added integer;
begin
  if p_review is null or jsonb_typeof(p_review) <> 'object'
     or jsonb_typeof(v_inclusions) <> 'array' or jsonb_typeof(v_good) <> 'array'
     or jsonb_array_length(v_good) > 30
     or (jsonb_array_length(v_good) > 0
         and (v_type is null or v_type not in ('brochure', 'quote', 'package_menu'))) then
    raise exception 'invalid review' using errcode = '22023';
  end if;
  for v_entry in select value from jsonb_array_elements(v_inclusions) loop
    if jsonb_typeof(v_entry) <> 'object'
       or coalesce(jsonb_typeof(v_entry -> 'evidence'), 'null') not in ('null', 'string')
       or char_length(coalesce(v_entry ->> 'evidence', '')) > 300 then
      raise exception 'invalid review' using errcode = '22023';
    end if;
  end loop;
  for v_entry in select value from jsonb_array_elements(v_good) loop
    if jsonb_typeof(v_entry) <> 'object' or jsonb_typeof(v_entry -> 'body') is distinct from 'string'
       or coalesce(jsonb_typeof(v_entry -> 'evidence'), 'null') not in ('null', 'string')
       or char_length(coalesce(v_entry ->> 'evidence', '')) > 300 then
      raise exception 'invalid review' using errcode = '22023';
    end if;
  end loop;

  v_result := public.apply_intake_review(p_wedding, p_item, p_expected_item_version, p_idempotency_key,
                                         p_review, p_expected_record_version);
  v_candidate := (v_result ->> 'candidateId')::uuid;
  if v_candidate is null
     or (jsonb_array_length(v_inclusions) = 0 and jsonb_array_length(v_good) = 0) then
    return v_result;
  end if;

  -- Only members who manage vendors write to a record (apply_intake_review's record writes ask the
  -- same), with the record row locked.
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  perform app_private.lock_candidate_for_inclusions(p_wedding, v_candidate);
  select document_id into v_document from public.intake_items
    where id = p_item and wedding_id = p_wedding;

  -- Each need the review wrote now comes from this file (a replay writes the same values again).
  for v_entry in select value from jsonb_array_elements(v_inclusions) loop
    update public.candidate_inclusions
       set source = 'file', document_id = v_document, confirmed = true,
           evidence = nullif(btrim(coalesce(v_entry ->> 'evidence', '')), '')
     where wedding_id = p_wedding and candidate_id = v_candidate and need = v_entry ->> 'need';
  end loop;

  -- Good to know: the same words already listed stay as they are (a manual line stays manual).
  select count(*) into v_before from public.candidate_good_to_know where candidate_id = v_candidate;
  for v_entry in select value from jsonb_array_elements(v_good) loop
    perform app_private.insert_good_to_know(p_wedding, v_candidate, v_entry ->> 'body', 'file',
                                            v_document, v_entry ->> 'evidence');
  end loop;
  v_added := (select count(*) from public.candidate_good_to_know where candidate_id = v_candidate)
             - v_before;
  if v_added > 0 then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'candidate', v_candidate, 'candidate.good_to_know_added',
              jsonb_build_object('source', 'file', 'added', v_added, 'intake_item_id', p_item),
              v_wedding.revision);
  end if;
  return v_result || jsonb_build_object('goodToKnowAdded', v_added);
end;
$$;
revoke all on function public.save_intake_review(uuid, uuid, integer, text, jsonb, integer) from public, anon;
grant execute on function public.save_intake_review(uuid, uuid, integer, text, jsonb, integer)
  to authenticated;
