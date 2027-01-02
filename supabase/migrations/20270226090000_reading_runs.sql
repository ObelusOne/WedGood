-- INTAKE-6 (ADR-082): reading vendor files in the app.
--
--  * wedding_reading: the owner's switch. Off by default (no row = off). Only an owner changes it;
--    every member can see whether it is on. Kept apart from `weddings` so turning it on or off
--    doesn't change the wedding's version that settings forms check.
--  * extraction_runs: one per reading of a To check item's document. Same read access as
--    documents (can_manage_budget). Written only by the server with the service role, after the
--    server has checked the member's access: begin_extraction_run starts one (checking that
--    reading is on and the caps), finish_extraction_run records the outcome. A run keeps the
--    validated answer and the evidence results, never the prompt or the document's text again.
--  * ai_usage: files read and estimated cost per wedding per UTC day, for the caps. Server only.
--    The caps' limits come from the server's configuration and are checked under a lock, so two
--    readings started together can't both pass a limit that only one fits under.

create table public.wedding_reading (
  wedding_id uuid primary key references public.weddings (id) on delete cascade,
  enabled boolean not null default false,
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz not null default now(),
  version integer not null default 1
);
alter table public.wedding_reading enable row level security;
revoke all on public.wedding_reading from anon, authenticated;
grant select on public.wedding_reading to authenticated;
create policy wedding_reading_select_member on public.wedding_reading
  for select to authenticated using (app_private.is_member(wedding_id));

create function public.set_reading_enabled(p_wedding uuid, p_enabled boolean) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_revision integer;
  v_before boolean;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if p_wedding is null or p_enabled is null then
    raise exception 'invalid setting' using errcode = '22023';
  end if;
  select revision into v_revision from public.weddings where id = p_wedding for share;
  if not found or not app_private.has_role(p_wedding, array['owner']::public.membership_role[]) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  select enabled into v_before from public.wedding_reading where wedding_id = p_wedding for update;
  if coalesce(v_before, false) = p_enabled then
    return p_enabled;
  end if;
  insert into public.wedding_reading (wedding_id, enabled, changed_by, changed_at)
    values (p_wedding, p_enabled, v_user, now())
    on conflict (wedding_id) do update
      set enabled = excluded.enabled, changed_by = excluded.changed_by, changed_at = now(),
          version = public.wedding_reading.version + 1;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'wedding', p_wedding, 'wedding.reading_set',
            jsonb_build_object('enabled', p_enabled), v_revision);
  return p_enabled;
end;
$$;
revoke all on function public.set_reading_enabled(uuid, boolean) from public, anon;
grant execute on function public.set_reading_enabled(uuid, boolean) to authenticated;

create table public.extraction_runs (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null,
  intake_item_id uuid not null,
  document_id uuid not null,
  checksum text not null check (checksum ~ '^[0-9a-f]{64}$'),
  status text not null default 'reading' check (status in ('reading', 'ready', 'failed')),
  -- The provider's outcome: succeeded, unconfigured, rate_limited, refused, failed, unreadable.
  outcome text check (outcome is null or outcome in ('succeeded', 'unconfigured', 'rate_limited', 'refused', 'failed', 'unreadable')),
  reason text check (reason is null or char_length(reason) <= 40),
  message text check (message is null or char_length(message) <= 300),
  reader text check (reader is null or char_length(reader) <= 20),
  reader_version text check (reader_version is null or char_length(reader_version) <= 10),
  prompt_version text not null check (char_length(prompt_version) <= 10),
  schema_version text not null check (char_length(schema_version) <= 10),
  provider text not null check (provider in ('off', 'fixture', 'anthropic')),
  model text not null check (char_length(model) <= 80),
  effort text not null check (effort in ('low', 'medium', 'high', 'xhigh', 'max')),
  fallback_used boolean not null default false,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cache_read_tokens integer not null default 0 check (cache_read_tokens >= 0),
  cache_write_tokens integer not null default 0 check (cache_write_tokens >= 0),
  -- Estimated cost in millionths of a US dollar; null when the model has no estimate. Never billing.
  estimated_cost_micros bigint check (estimated_cost_micros is null or estimated_cost_micros >= 0),
  ms integer check (ms is null or ms >= 0),
  parts_sent integer check (parts_sent is null or parts_sent >= 0),
  cut boolean not null default false,
  -- The saved records sent as r1, r2, … in order, so a guessed reference maps back to a record.
  record_ids uuid[] not null default '{}',
  answer jsonb,
  evidence jsonb,
  validation_errors jsonb,
  created_by uuid references auth.users (id) on delete set null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  check ((status = 'reading') = (finished_at is null)),
  check ((status = 'reading') = (outcome is null)),
  check (answer is null or status = 'ready'),
  foreign key (wedding_id, intake_item_id) references public.intake_items (wedding_id, id) on delete cascade,
  foreign key (wedding_id, document_id) references public.documents (wedding_id, id) on delete cascade
);
create index extraction_runs_item_idx on public.extraction_runs (wedding_id, intake_item_id, started_at desc);
alter table public.extraction_runs enable row level security;
revoke all on public.extraction_runs from anon, authenticated;
grant select on public.extraction_runs to authenticated;
create policy extraction_runs_select_budget on public.extraction_runs
  for select to authenticated using (app_private.can_manage_budget(wedding_id));

create table public.ai_usage (
  usage_date date not null,
  wedding_id uuid not null references public.weddings (id) on delete cascade,
  files integer not null default 0 check (files >= 0),
  estimated_cost_micros bigint not null default 0 check (estimated_cost_micros >= 0),
  primary key (usage_date, wedding_id)
);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;

-- Starts a reading for an item, as the server (service role) for p_user, whose access the server
-- has checked. Returns {status: 'started', run} or {status: 'limit_reached', limit: 'wedding' |
-- 'daily'} or {status: 'off'}. p_record_ids are the saved records the request will name r1, r2, ….
create function public.begin_extraction_run(
  p_wedding uuid,
  p_item uuid,
  p_user uuid,
  p_provider text,
  p_model text,
  p_effort text,
  p_prompt_version text,
  p_schema_version text,
  p_record_ids uuid[],
  p_files_per_wedding_day integer,
  p_daily_limit_micros bigint
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.intake_items%rowtype;
  v_doc public.documents%rowtype;
  v_today date := (now() at time zone 'utc')::date;
  v_files integer;
  v_spent bigint;
  v_run uuid;
begin
  if p_wedding is null or p_item is null or p_user is null
     or p_files_per_wedding_day is null or p_files_per_wedding_day < 0
     or p_daily_limit_micros is null or p_daily_limit_micros < 0 then
    raise exception 'invalid reading' using errcode = '22023';
  end if;
  if not exists (select 1 from public.memberships m
                  where m.wedding_id = p_wedding and m.user_id = p_user and m.status = 'active') then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if not coalesce((select enabled from public.wedding_reading where wedding_id = p_wedding), false) then
    return jsonb_build_object('status', 'off');
  end if;
  select * into v_item from public.intake_items where id = p_item and wedding_id = p_wedding;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  select * into v_doc from public.documents where id = v_item.document_id and wedding_id = p_wedding;
  if not found or v_doc.archived_at is not null or v_doc.checksum is null then
    raise exception 'document changed, reload' using errcode = '55000';
  end if;

  -- One day's caps, checked and counted under one lock.
  perform pg_advisory_xact_lock(hashtext('ai_usage:' || v_today::text));
  select coalesce(sum(estimated_cost_micros), 0) into v_spent from public.ai_usage where usage_date = v_today;
  if v_spent >= p_daily_limit_micros then
    return jsonb_build_object('status', 'limit_reached', 'limit', 'daily');
  end if;
  select coalesce(files, 0) into v_files from public.ai_usage where usage_date = v_today and wedding_id = p_wedding;
  if coalesce(v_files, 0) >= p_files_per_wedding_day then
    return jsonb_build_object('status', 'limit_reached', 'limit', 'wedding');
  end if;
  insert into public.ai_usage (usage_date, wedding_id, files) values (v_today, p_wedding, 1)
    on conflict (usage_date, wedding_id) do update set files = public.ai_usage.files + 1;

  insert into public.extraction_runs (wedding_id, intake_item_id, document_id, checksum, prompt_version,
                                      schema_version, provider, model, effort, record_ids, created_by)
    values (p_wedding, p_item, v_doc.id, v_doc.checksum, p_prompt_version, p_schema_version,
            p_provider, p_model, p_effort, coalesce(p_record_ids, '{}'), p_user)
    returning id into v_run;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, p_user, 'intake_item', p_item, 'intake_item.reading_started',
            jsonb_build_object('run_id', v_run, 'provider', p_provider, 'model', p_model),
            (select revision from public.weddings where id = p_wedding));
  return jsonb_build_object('status', 'started', 'run', v_run);
end;
$$;

-- Records a reading's outcome, as the server. Only a run still reading is finished; its cost is
-- added to the day's usage. p_result carries the outcome and what is kept (see extraction_runs).
create function public.finish_extraction_run(p_run uuid, p_result jsonb) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.extraction_runs%rowtype;
  v_outcome text := p_result ->> 'outcome';
  v_cost bigint := nullif(p_result ->> 'estimatedCostMicros', '')::bigint;
begin
  if p_run is null or p_result is null or jsonb_typeof(p_result) <> 'object' or v_outcome is null then
    raise exception 'invalid result' using errcode = '22023';
  end if;
  select * into v_run from public.extraction_runs where id = p_run for update;
  if not found then
    raise exception 'not found' using errcode = '42501';
  end if;
  if v_run.status <> 'reading' then
    return false;
  end if;
  update public.extraction_runs set
    status = case when v_outcome = 'succeeded' then 'ready' else 'failed' end,
    outcome = v_outcome,
    reason = left(p_result ->> 'reason', 40),
    message = left(p_result ->> 'message', 300),
    reader = left(p_result ->> 'reader', 20),
    reader_version = left(p_result ->> 'readerVersion', 10),
    model = coalesce(left(p_result ->> 'model', 80), model),
    fallback_used = coalesce((p_result ->> 'fallbackUsed')::boolean, false),
    input_tokens = coalesce((p_result ->> 'inputTokens')::integer, 0),
    output_tokens = coalesce((p_result ->> 'outputTokens')::integer, 0),
    cache_read_tokens = coalesce((p_result ->> 'cacheReadTokens')::integer, 0),
    cache_write_tokens = coalesce((p_result ->> 'cacheWriteTokens')::integer, 0),
    estimated_cost_micros = v_cost,
    ms = (p_result ->> 'ms')::integer,
    parts_sent = (p_result ->> 'partsSent')::integer,
    cut = coalesce((p_result ->> 'cut')::boolean, false),
    answer = case when v_outcome = 'succeeded' then p_result -> 'answer' end,
    evidence = case when v_outcome = 'succeeded' then p_result -> 'evidence' end,
    validation_errors = p_result -> 'validationErrors',
    finished_at = now()
  where id = p_run;
  if coalesce(v_cost, 0) > 0 then
    update public.ai_usage set estimated_cost_micros = estimated_cost_micros + v_cost
      where usage_date = (v_run.started_at at time zone 'utc')::date and wedding_id = v_run.wedding_id;
  end if;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (v_run.wedding_id, v_run.created_by, 'intake_item', v_run.intake_item_id, 'intake_item.reading_finished',
            jsonb_build_object('run_id', p_run, 'outcome', v_outcome),
            (select revision from public.weddings where id = v_run.wedding_id));
  return true;
end;
$$;

revoke all on function public.begin_extraction_run(uuid, uuid, uuid, text, text, text, text, text, uuid[], integer, bigint) from public, anon, authenticated;
grant execute on function public.begin_extraction_run(uuid, uuid, uuid, text, text, text, text, text, uuid[], integer, bigint) to service_role;
revoke all on function public.finish_extraction_run(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.finish_extraction_run(uuid, jsonb) to service_role;
