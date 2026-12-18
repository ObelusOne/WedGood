-- VEN-1 (ADR-049): "Chosen" between Considering and Booked, courtesy holds, one chosen venue per event.
--
-- Rules:
--  * `chosen` is "this is the one, not signed yet". It is never a commitment: the ledger is unchanged,
--    money stays an estimate, and `booked` still comes only from book_commitment.
--  * `chosen` is reached only through choose_candidate, an explicit choice. set_candidate_stage and
--    bulk_update_candidates keep refusing it as a target, but a chosen record can be moved back to
--    any open status with them (reversible).
--  * A venue is chosen for events. venue_choices has one row per event (primary key), so the database
--    itself allows one chosen venue per event; a venue may be chosen for several events. A wedding with
--    no events yet allows one chosen venue at a time (checked under a per-wedding advisory lock, which
--    every venue choice takes, so two people choosing at once are serialized).
--  * Vendors are not tied to events here and may have several chosen per category.
--  * held_until is a courtesy hold date on any active, unbooked status. It is cleared automatically when
--    the status leaves those (booked, passed, cancelled). Choices are cleared when the record stops
--    being chosen or is archived. Both happen in triggers so every write path (booking, bulk, status,
--    archive) keeps them consistent.

alter table public.candidates drop constraint candidates_stage_check;
alter table public.candidates add constraint candidates_stage_check check (stage in (
  'saved', 'contacted', 'proposal_received', 'considering', 'chosen', 'booked', 'declined', 'cancelled'
));

alter table public.candidates
  add column held_until date
    check (held_until is null or held_until between date '2000-01-01' and date '2100-12-31');
alter table public.candidates add constraint candidates_hold_on_open_stage check (
  held_until is null or stage in ('saved', 'contacted', 'proposal_received', 'considering', 'chosen')
);

create table public.venue_choices (
  event_id uuid primary key,
  wedding_id uuid not null,
  candidate_id uuid not null,
  kind text not null default 'venue' check (kind = 'venue'),
  chosen_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (wedding_id, event_id) references public.events (wedding_id, id) on delete cascade,
  foreign key (wedding_id, candidate_id, kind)
    references public.candidates (wedding_id, id, kind) on delete cascade
);
create index venue_choices_candidate_idx on public.venue_choices (wedding_id, candidate_id);

alter table public.venue_choices enable row level security;
revoke all on public.venue_choices from anon, authenticated;
grant select on public.venue_choices to authenticated;
-- Which venue is chosen for which event is visible to every member, like venues and events.
create policy venue_choices_select_member on public.venue_choices
  for select to authenticated using (app_private.is_member(wedding_id));

-- ---------------------------------------------------------------- consistency triggers
create function app_private.candidate_clear_hold() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.stage not in ('saved', 'contacted', 'proposal_received', 'considering', 'chosen') then
    new.held_until := null;
  end if;
  return new;
end;
$$;
create trigger candidates_clear_hold before update of stage on public.candidates
  for each row when (new.stage is distinct from old.stage)
  execute function app_private.candidate_clear_hold();

create function app_private.candidate_clear_choices() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.venue_choices where candidate_id = new.id;
  return null;
end;
$$;
revoke all on function app_private.candidate_clear_choices() from public, anon, authenticated;
create trigger candidates_clear_choices after update of stage, archived_at on public.candidates
  for each row when (old.stage = 'chosen' and (new.stage <> 'chosen' or new.archived_at is not null))
  execute function app_private.candidate_clear_choices();

-- ---------------------------------------------------------------- choose
-- p_events: the events a venue is chosen for (required for a venue once the wedding has events; must be
--   empty for a vendor). Choosing an already chosen venue again replaces its set of events.
-- p_replace: another venue already chosen for one of those events (or, with no events, any other chosen
--   venue) is moved back to Considering once nothing is chosen for it any more. Without it the call
--   fails with 23P01 so the page can ask first.
-- p_pass: other options of the same kind (and, for vendors, the same category) to mark Passed. Booked,
--   cancelled and already passed ones are skipped, never changed.
-- p_add_task: add one "let them know" to-do linked to the chosen record (needs plan.edit). Nothing is
--   sent to anyone.
create function public.choose_candidate(
  p_wedding uuid,
  p_candidate uuid,
  p_expected_version integer,
  p_events uuid[] default '{}',
  p_replace boolean default false,
  p_pass uuid[] default '{}',
  p_add_task boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_cand public.candidates%rowtype;
  v_other public.candidates%rowtype;
  v_events uuid[] := coalesce((select array_agg(distinct e) from unnest(p_events) e where e is not null), '{}');
  v_pass uuid[] := coalesce(p_pass, '{}');
  v_event_count integer;
  v_conflicts uuid[] := '{}';
  v_replaced integer := 0;
  v_passed text[] := '{}';
  v_version integer;
  v_task uuid;
  v_noun text;
  v_title text;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  if p_add_task and not app_private.can_edit_plan(p_wedding) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if cardinality(v_events) > 50 or cardinality(v_pass) > 500 then
    raise exception 'too many' using errcode = '22023';
  end if;

  select * into v_cand from public.candidates
    where id = p_candidate and wedding_id = p_wedding
    for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_cand.archived_at is not null or v_cand.version <> p_expected_version then
    raise exception 'candidate changed, reload' using errcode = '55000';
  end if;
  if v_cand.stage in ('booked', 'cancelled') then
    raise exception 'stage not available' using errcode = '22023';
  end if;

  if v_cand.kind = 'venue' then
    -- Serializes every venue choice in this wedding, so the one-per-event and no-event checks below
    -- see each other's results. The venue_choices primary key is the backstop.
    perform pg_advisory_xact_lock(hashtextextended('venue_choice:' || p_wedding::text, 0));
    select count(*) into v_event_count from public.events where wedding_id = p_wedding;
    if v_event_count > 0 and cardinality(v_events) = 0 then
      raise exception 'choose an event' using errcode = '22023';
    end if;
    if exists (select 1 from unnest(v_events) e
               where not exists (select 1 from public.events
                                 where id = e and wedding_id = p_wedding)) then
      raise exception 'not permitted' using errcode = '42501';
    end if;

    if v_event_count > 0 then
      select coalesce(array_agg(distinct candidate_id), '{}') into v_conflicts
        from public.venue_choices
        where wedding_id = p_wedding and event_id = any (v_events) and candidate_id <> p_candidate;
    else
      select coalesce(array_agg(id), '{}') into v_conflicts
        from public.candidates
        where wedding_id = p_wedding and kind = 'venue' and stage = 'chosen'
          and archived_at is null and id <> p_candidate;
    end if;
    if cardinality(v_conflicts) > 0 and not p_replace then
      raise exception 'another venue is chosen' using errcode = '23P01';
    end if;

    delete from public.venue_choices
      where wedding_id = p_wedding and event_id = any (v_events) and candidate_id <> p_candidate;
    delete from public.venue_choices
      where candidate_id = p_candidate and not (event_id = any (v_events));
    insert into public.venue_choices (event_id, wedding_id, candidate_id, chosen_by)
      select e, p_wedding, p_candidate, v_user from unnest(v_events) e
      on conflict (event_id) do nothing;

    -- A replaced venue that is no longer chosen for anything goes back to Considering.
    for v_other in
      select * from public.candidates
        where wedding_id = p_wedding and id = any (v_conflicts) and stage = 'chosen'
        order by id
        for update
    loop
      if v_event_count = 0
         or not exists (select 1 from public.venue_choices where candidate_id = v_other.id) then
        update public.candidates
          set stage = 'considering', stage_changed_at = now(), version = version + 1
          where id = v_other.id;
        insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
          values (p_wedding, v_user, 'candidate', v_other.id, 'candidate.stage_changed',
                  jsonb_build_object('from', 'chosen', 'to', 'considering', 'via', 'replaced'),
                  v_wedding.revision);
        v_replaced := v_replaced + 1;
      end if;
    end loop;
  elsif cardinality(v_events) > 0 then
    raise exception 'vendors are not chosen per event' using errcode = '22023';
  end if;

  update public.candidates
    set stage = 'chosen',
        stage_changed_at = case when stage = 'chosen' then stage_changed_at else now() end,
        version = version + 1
    where id = p_candidate
    returning version into v_version;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'candidate', p_candidate,
            case when v_cand.stage = 'chosen' then 'candidate.choice_changed' else 'candidate.stage_changed' end,
            jsonb_build_object('from', v_cand.stage, 'to', 'chosen', 'events', cardinality(v_events),
                               'replaced', v_replaced),
            v_wedding.revision);

  for v_other in
    select * from public.candidates
      where wedding_id = p_wedding and id = any (v_pass) and id <> p_candidate and archived_at is null
      order by id
      for update
  loop
    if v_other.kind <> v_cand.kind or (v_cand.kind = 'vendor' and v_other.category <> v_cand.category) then
      raise exception 'not the same kind' using errcode = '22023';
    end if;
    continue when v_other.stage in ('booked', 'cancelled', 'declined');
    update public.candidates
      set stage = 'declined', stage_changed_at = now(), version = version + 1
      where id = v_other.id;
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'candidate', v_other.id, 'candidate.stage_changed',
              jsonb_build_object('from', v_other.stage, 'to', 'declined', 'via', 'chose_another'),
              v_wedding.revision);
    v_passed := v_passed || v_other.name;
  end loop;

  if p_add_task then
    v_noun := case when v_cand.kind = 'venue' then 'venues' else 'options' end;
    v_title := left('Let the other ' || v_noun || ' know you chose ' || v_cand.name, 160);
    insert into public.tasks (wedding_id, title, notes, date_kind, candidate_id, created_by)
      values (p_wedding, v_title,
              case when cardinality(v_passed) = 0 then null
                   else left('Marked as passed: ' || array_to_string(v_passed, ', ') || '.', 2000) end,
              'fixed', p_candidate, v_user)
      returning id into v_task;
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'task', v_task, 'task.created',
              jsonb_build_object('link', 'candidate', 'via', 'chosen'), v_wedding.revision);
  end if;

  return jsonb_build_object('version', v_version, 'passed', cardinality(v_passed),
                            'replaced', v_replaced, 'task', v_task);
end;
$$;

-- ---------------------------------------------------------------- hold
-- A courtesy hold: the date a venue or vendor is holding the date for the couple until. Null clears it.
create function public.set_candidate_hold(
  p_wedding uuid, p_candidate uuid, p_expected_version integer, p_held_until date default null
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_old public.candidates%rowtype;
  v_version integer;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  if p_held_until is not null and p_held_until not between date '2000-01-01' and date '2100-12-31' then
    raise exception 'invalid date' using errcode = '22023';
  end if;
  select * into v_old from public.candidates where id = p_candidate and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_old.archived_at is not null or v_old.version <> p_expected_version then
    raise exception 'candidate changed, reload' using errcode = '55000';
  end if;
  if v_old.stage not in ('saved', 'contacted', 'proposal_received', 'considering', 'chosen') then
    raise exception 'stage not available' using errcode = '22023';
  end if;
  if v_old.held_until is not distinct from p_held_until then
    return v_old.version;
  end if;
  update public.candidates set held_until = p_held_until, version = version + 1
    where id = p_candidate returning version into v_version;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'candidate', p_candidate, 'candidate.hold_set',
            jsonb_build_object('from', v_old.held_until, 'to', p_held_until), v_wedding.revision);
  return v_version;
end;
$$;

revoke all on function public.choose_candidate(uuid, uuid, integer, uuid[], boolean, uuid[], boolean) from public, anon;
revoke all on function public.set_candidate_hold(uuid, uuid, integer, date) from public, anon;
grant execute on function public.choose_candidate(uuid, uuid, integer, uuid[], boolean, uuid[], boolean) to authenticated;
grant execute on function public.set_candidate_hold(uuid, uuid, integer, date) to authenticated;

-- ---------------------------------------------------------------- needs attention
-- Two computed kinds about venues and vendors: a hold ending within a week, and a choice waiting three
-- weeks for a booking. Not reply data, so every member may see their dismissals.
alter table public.attention_dismissals drop constraint attention_dismissals_kind_check;
alter table public.attention_dismissals add constraint attention_dismissals_kind_check check (kind in (
  'over_capacity', 'caterer_count', 'meals_missing', 'seats_missing',
  'venue_unused', 'vendor_unassigned', 'invoice_due', 'hold_ending', 'chosen_unbooked'
));

create or replace function public.dismiss_attention(
  p_wedding uuid,
  p_kind text,
  p_subject uuid,
  p_fingerprint text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_fp text := btrim(coalesce(p_fingerprint, ''));
  v_ok boolean;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if not app_private.can_manage_guests(p_wedding) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if char_length(v_fp) not between 1 and 80 then
    raise exception 'invalid fingerprint' using errcode = '22023';
  end if;
  if p_kind in ('over_capacity', 'caterer_count', 'meals_missing', 'seats_missing') then
    select exists (select 1 from public.events where id = p_subject and wedding_id = p_wedding) into v_ok;
  elsif p_kind = 'venue_unused' then
    select exists (select 1 from public.candidates
      where id = p_subject and wedding_id = p_wedding and kind = 'venue') into v_ok;
  elsif p_kind = 'vendor_unassigned' then
    select exists (select 1 from public.candidates
      where id = p_subject and wedding_id = p_wedding and kind = 'vendor') into v_ok;
  elsif p_kind in ('hold_ending', 'chosen_unbooked') then
    select exists (select 1 from public.candidates
      where id = p_subject and wedding_id = p_wedding) into v_ok;
  elsif p_kind = 'invoice_due' then
    select exists (select 1 from public.invoices where id = p_subject and wedding_id = p_wedding) into v_ok;
  else
    raise exception 'invalid kind' using errcode = '22023';
  end if;
  if not v_ok then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  -- A wedding keeps a bounded number of dismissals, so the table cannot grow without limit.
  if (select count(*) from public.attention_dismissals where wedding_id = p_wedding) >= 500
     and not exists (select 1 from public.attention_dismissals
                     where wedding_id = p_wedding and kind = p_kind and subject_id = p_subject) then
    raise exception 'too many dismissals' using errcode = '22023';
  end if;
  -- Same fingerprint again changes nothing and writes nothing.
  insert into public.attention_dismissals (wedding_id, kind, subject_id, fingerprint, dismissed_by)
    values (p_wedding, p_kind, p_subject, v_fp, v_user)
    on conflict (wedding_id, kind, subject_id) do update
      set fingerprint = excluded.fingerprint, dismissed_by = excluded.dismissed_by, dismissed_at = now()
      where public.attention_dismissals.fingerprint is distinct from excluded.fingerprint
    returning id into v_id;
  if v_id is not null then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'attention', p_subject, 'attention.dismissed',
              jsonb_build_object('kind', p_kind),
              (select revision from public.weddings where id = p_wedding));
  end if;
end;
$$;
