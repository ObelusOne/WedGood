-- VEN-2 part 3 (ADR-049): inclusions read from a record's own website.
--
-- The page is read by the app server (member-initiated, rate limited, public addresses only) and
-- matched against fixed phrases. What it finds is saved here as source 'website', confirmed false,
-- with the words it came from as the note, and only for needs the record doesn't have yet: a website
-- never overwrites what the couple entered. Saving the need on the tab confirms it.
-- p_found: [{"need": "...", "status": "...", "note": "..."}], at most 15. Returns how many were added.
create function public.add_website_inclusions(p_wedding uuid, p_candidate uuid, p_found jsonb)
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
  v_note text;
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
    v_note := nullif(btrim(coalesce(v_entry->>'note', '')), '');
    if v_need is null or not app_private.is_need(v_need)
       or v_status is null or v_status not in ('included', 'extra', 'must_use', 'not_offered')
       or char_length(coalesce(v_note, '')) > 300 then
      raise exception 'invalid findings' using errcode = '22023';
    end if;
    insert into public.candidate_inclusions (wedding_id, candidate_id, need, status, note, source, confirmed,
                                             created_by)
      values (p_wedding, p_candidate, v_need, v_status, v_note, 'website', false, v_user)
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
