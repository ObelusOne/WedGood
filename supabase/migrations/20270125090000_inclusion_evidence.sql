-- VEN-2 polish (ADR-049): the words a website finding rests on get their own column.
--
-- They used to be saved as the need's note ("From their website: “…”"), which put the site's words
-- in the couple's own note field, where they could only be removed by editing the text. The note is
-- now the couple's alone; `evidence` keeps the site's words as the source of the finding. Saving the
-- need on the tab confirms it and keeps its evidence, so the couple can still see where it came from.

alter table public.candidate_inclusions
  add column evidence text check (evidence is null or char_length(evidence) between 1 and 300);

-- Findings saved before this: move the quoted words out of the note.
update public.candidate_inclusions
   set evidence = nullif(btrim(substr(note, 22, char_length(note) - 22)), ''),
       note = null
 where source = 'website'
   and note like 'From their website: “%”';

-- p_found: [{"need": "...", "status": "...", "evidence": "..."}], at most 15. Returns how many were added.
create or replace function public.add_website_inclusions(p_wedding uuid, p_candidate uuid, p_found jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_entry jsonb;
  v_need text;
  v_status text;
  v_evidence text;
  v_added integer := 0;
  v_rows integer;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  perform app_private.lock_candidate_for_inclusions(p_wedding, p_candidate);
  if p_found is null or jsonb_typeof(p_found) <> 'array' or jsonb_array_length(p_found) > 15 then
    raise exception 'invalid findings' using errcode = '22023';
  end if;
  for v_entry in select * from jsonb_array_elements(p_found) loop
    v_need := v_entry->>'need';
    v_status := v_entry->>'status';
    v_evidence := nullif(btrim(coalesce(v_entry->>'evidence', '')), '');
    if v_need is null or not app_private.is_need(v_need)
       or v_status is null or v_status not in ('included', 'extra', 'must_use', 'not_offered')
       or char_length(coalesce(v_evidence, '')) > 300 then
      raise exception 'invalid findings' using errcode = '22023';
    end if;
    insert into public.candidate_inclusions (wedding_id, candidate_id, need, status, evidence, source,
                                             confirmed, created_by)
      values (p_wedding, p_candidate, v_need, v_status, v_evidence, 'website', false, v_user)
      on conflict (wedding_id, candidate_id, need) do nothing;
    get diagnostics v_rows = row_count;
    v_added := v_added + v_rows;
  end loop;
  if v_added > 0 then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'candidate', p_candidate, 'candidate.inclusions_read_from_website',
              jsonb_build_object('added', v_added), v_wedding.revision);
  end if;
  return v_added;
end;
$$;
revoke all on function public.add_website_inclusions(uuid, uuid, jsonb) from public, anon;
grant execute on function public.add_website_inclusions(uuid, uuid, jsonb) to authenticated;
