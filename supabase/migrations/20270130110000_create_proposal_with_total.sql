-- A new quote with an optional quick total (2026-12-18). The quote, its files and one required,
-- quoted cost for the whole event or per guest commit together, so a failure never leaves a quote
-- without the total the couple entered. The couple can break the total into costs later.
create function public.create_proposal_with_total(
  p_wedding uuid,
  p_candidate uuid,
  p_title text,
  p_total_minor bigint,
  p_total_mode text,
  p_total_description text,
  p_documents uuid[] default null,
  p_received_on date default null,
  p_valid_until date default null,
  p_source_url text default null,
  p_notes text default null,
  p_idempotency_key text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_operation text := 'create_proposal_with_total:' || p_wedding::text;
  v_proposal uuid;
  v_version integer;
begin
  if p_total_minor is null or p_total_minor < 0
      or p_total_mode is null or p_total_mode not in ('fixed', 'per_guest') then
    raise exception 'invalid quote total' using errcode = '22023';
  end if;
  -- The same lock order as create_proposal_with_documents: vendors, then budget for files.
  perform app_private.lock_wedding_for_vendors(p_wedding);
  if p_documents is not null then
    perform app_private.lock_wedding_for_budget(p_wedding);
  end if;
  if p_idempotency_key is not null then
    v_proposal := app_private.idem_claim(v_user, v_operation, p_idempotency_key,
      md5(jsonb_build_array(p_candidate, p_title, p_total_minor, p_total_mode, p_total_description,
        p_documents, p_received_on, p_valid_until, p_source_url, p_notes)::text));
    if v_proposal is not null then return v_proposal; end if;
  end if;

  if p_documents is null then
    v_proposal := public.create_proposal(
      p_wedding, p_candidate, p_title, p_received_on, p_valid_until, p_source_url, p_notes,
      p_idempotency_key
    );
  else
    v_proposal := public.create_proposal_with_documents(
      p_wedding, p_candidate, p_title, p_documents, p_received_on, p_valid_until, p_source_url,
      p_notes, p_idempotency_key
    );
  end if;
  select version into v_version from public.proposals where id = v_proposal;
  perform public.add_proposal_line(
    p_wedding => p_wedding,
    p_proposal => v_proposal,
    p_expected_version => v_version,
    p_description => p_total_description,
    p_cost_mode => p_total_mode,
    p_amount_minor => p_total_minor,
    p_required => true,
    p_certainty => 'quoted'
  );

  if p_idempotency_key is not null then
    perform app_private.idem_done(v_user, v_operation, p_idempotency_key, v_proposal);
  end if;
  return v_proposal;
end;
$$;
revoke all on function public.create_proposal_with_total(uuid, uuid, text, bigint, text, text, uuid[], date, date, text, text, text) from public, anon;
grant execute on function public.create_proposal_with_total(uuid, uuid, text, bigint, text, text, uuid[], date, date, text, text, text) to authenticated;
