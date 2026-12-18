-- FLOW-6 follow-up: "not known yet" is sent as no amount, so the amount still owed becomes an optional
-- argument. Same rules and body as 20270129090000; only the argument order changes.

drop function public.cancel_commitment(uuid, uuid, integer, bigint, boolean, text, uuid[]);
create function public.cancel_commitment(
  p_wedding uuid,
  p_commitment uuid,
  p_expected_version integer,
  p_owed_unknown boolean,
  p_reason text,
  p_owed_minor bigint default null,
  p_archive_costs uuid[] default '{}'
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_c public.commitments%rowtype;
  v_reason text := regexp_replace(btrim(coalesce(p_reason, '')), '\s+', ' ', 'g');
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  -- Exactly one of: a known amount (zero allowed when nothing at all is kept), or "not known yet".
  if p_owed_unknown is null
     or (p_owed_unknown and p_owed_minor is not null)
     or (not p_owed_unknown and (p_owed_minor is null or p_owed_minor not between 0 and 100000000))
     or char_length(v_reason) > 200 then
    raise exception 'invalid cancellation' using errcode = '22023';
  end if;
  select * into v_c from public.commitments where id = p_commitment and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_c.status <> 'active' or v_c.version <> p_expected_version then
    raise exception 'booking changed, reload' using errcode = '55000';
  end if;
  perform app_private.release_commitment_costs(p_wedding, p_commitment, p_archive_costs);
  update public.commitments
     set status = 'cancelled', closed_at = now(), close_reason = nullif(v_reason, ''),
         cancel_owed_minor = case when p_owed_unknown then null else p_owed_minor end
   where id = p_commitment;
  if v_c.candidate_id is not null then
    update public.candidates set stage = 'cancelled', stage_changed_at = now(), version = version + 1
      where id = v_c.candidate_id;
  end if;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'commitment', p_commitment, 'ledger.commitment_cancelled',
            jsonb_build_object('owedKnown', not p_owed_unknown,
                               'archivedCosts', coalesce(array_length(p_archive_costs, 1), 0)),
            v_wedding.revision);
end;
$$;

revoke all on function public.cancel_commitment(uuid, uuid, integer, boolean, text, bigint, uuid[]) from public, anon;
grant execute on function public.cancel_commitment(uuid, uuid, integer, boolean, text, bigint, uuid[]) to authenticated;
