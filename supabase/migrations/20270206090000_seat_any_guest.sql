-- Seat any invited guest; a decline keeps the seat and marks it (ADR-070, supersedes the seating half
-- of ADR-023's RSVP rules).
--
--  - Any active, non-archived guest invited to the event can be seated, whatever their answer. The
--    per-layout "tentative seating" switch is gone: a guest who hasn't answered simply has a
--    tentative seat (`seat_assignments.tentative` still means "hasn't answered").
--  - A decline keeps the seat. The reply is read from the guest's invitation, never stored on the
--    seat, so the two cannot drift. A declined guest still holds the chair (capacity counts every
--    seat) until the couple moves or unseats them.
--  - Losing the invitation (revoked, archived, removed from the event) still releases the seat and,
--    on a finalized plan, still raises the "seats released" Needs attention item.
--  - Every reply change still moves the plan on a revision, so a finalized copy goes out of date.
--  - Counts: "confirmed seated" is accepted guests only; declined seats are counted apart and are
--    never in meal totals (a decline already clears the meal, by check constraint).
--  - Suggested seating still places only guests who accepted or haven't answered.

-- ---------------------------------------------------------------- replies act on seats
create or replace function app_private.seating_on_member_change(p_event uuid, p_guest uuid, p_new text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_layout public.seating_layouts%rowtype;
  v_removed integer := 0;
begin
  select * into v_layout from public.seating_layouts where event_id = p_event;
  if not found then return; end if;
  if p_new in ('accepted', 'pending', 'declined') then
    -- Still invited: the seat stays; only "hasn't answered" is kept on it.
    update public.seat_assignments set tentative = (p_new = 'pending')
      where layout_id = v_layout.id and guest_id = p_guest and tentative <> (p_new = 'pending');
  else
    delete from public.seat_assignments where layout_id = v_layout.id and guest_id = p_guest;
    get diagnostics v_removed = row_count;
  end if;
  perform app_private.seating_touch(v_layout.id);
  if v_removed > 0 then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (v_layout.wedding_id, (select auth.uid()), 'seating_layout', v_layout.id,
              'seating.guest_released', '{}'::jsonb,
              (select revision from public.weddings where id = v_layout.wedding_id));
    if v_layout.finalized_revision is not null then
      insert into public.attention_items (wedding_id, event_id, kind, occurrences)
        values (v_layout.wedding_id, v_layout.event_id, 'seats_released', v_removed)
        on conflict (event_id, kind) where status = 'open'
        do update set occurrences = public.attention_items.occurrences + excluded.occurrences,
                      updated_at = now();
    end if;
  end if;
end;
$$;
revoke all on function app_private.seating_on_member_change(uuid, uuid, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------- seating one guest
-- SE409 = table full, SE422 = not invited to this event (or archived), 23505 = numbered seat taken.
create or replace function public.assign_guest_seat(
  p_wedding uuid, p_layout uuid, p_guest uuid, p_table uuid, p_seat integer default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_layout public.seating_layouts%rowtype;
  v_t public.seating_tables%rowtype;
  v_status text;
  v_tentative boolean;
  v_used integer;
  v_prev public.seat_assignments%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  v_layout := app_private.lock_layout(p_wedding, p_layout);
  select * into v_t from public.seating_tables
    where id = p_table and layout_id = p_layout and wedding_id = p_wedding for update;
  if not found then raise exception 'not permitted' using errcode = '42501'; end if;
  if p_seat is not null and p_seat not between 1 and v_t.capacity then
    raise exception 'invalid seat' using errcode = '22023';
  end if;
  select im.rsvp_status into v_status
    from public.invitation_members im
    join public.guests g on g.id = im.guest_id and g.wedding_id = im.wedding_id
    where im.wedding_id = p_wedding and im.event_id = v_layout.event_id and im.guest_id = p_guest
      and im.active and g.archived_at is null
    for share of im;
  if v_status is null then
    raise exception 'guest not eligible' using errcode = 'SE422';
  end if;
  v_tentative := v_status = 'pending';
  select * into v_prev from public.seat_assignments where layout_id = p_layout and guest_id = p_guest;
  select count(*) into v_used from public.seat_assignments
    where table_id = p_table and guest_id <> p_guest;
  if v_used >= v_t.capacity then
    raise exception 'table is full' using errcode = 'SE409';
  end if;
  if v_prev.id is not null and v_prev.table_id = p_table and v_prev.seat_number is not distinct from p_seat
     and v_prev.tentative = v_tentative then
    return;
  end if;
  insert into public.seat_assignments (wedding_id, layout_id, table_id, guest_id, seat_number, tentative)
    values (p_wedding, p_layout, p_table, p_guest, p_seat, v_tentative)
    on conflict (layout_id, guest_id) do update
      set table_id = excluded.table_id, seat_number = excluded.seat_number,
          tentative = excluded.tentative, assigned_at = now(),
          is_captain = public.seat_assignments.is_captain
                       and public.seat_assignments.table_id = excluded.table_id;
  perform app_private.seating_touch(p_layout);
  update public.weddings set revision = revision + 1 where id = p_wedding;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'seating_layout', p_layout, 'seating.guest_seated',
            jsonb_build_object('tentative', v_tentative, 'declined', v_status = 'declined'),
            v_wedding.revision + 1);
end;
$$;

-- ---------------------------------------------------------------- seating a group together
create or replace function public.assign_household_seats(
  p_wedding uuid, p_layout uuid, p_table uuid, p_guests uuid[]
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_layout public.seating_layouts%rowtype;
  v_t public.seating_tables%rowtype;
  v_ids uuid[];
  v_guest uuid;
  v_status text;
  v_tentative boolean;
  v_used integer;
  v_incoming integer := 0;
  v_moved integer := 0;
  v_here boolean;
begin
  if p_guests is null or cardinality(p_guests) not between 1 and 20 then
    raise exception 'invalid group' using errcode = '22023';
  end if;
  select array_agg(distinct g) into v_ids from unnest(p_guests) g where g is not null;
  if v_ids is null or cardinality(v_ids) <> cardinality(p_guests) then
    raise exception 'invalid group' using errcode = '22023';
  end if;
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  v_layout := app_private.lock_layout(p_wedding, p_layout);
  select * into v_t from public.seating_tables
    where id = p_table and layout_id = p_layout and wedding_id = p_wedding for update;
  if not found then raise exception 'not permitted' using errcode = '42501'; end if;

  foreach v_guest in array v_ids loop
    select im.rsvp_status into v_status
      from public.invitation_members im
      join public.guests g on g.id = im.guest_id and g.wedding_id = im.wedding_id
      where im.wedding_id = p_wedding and im.event_id = v_layout.event_id and im.guest_id = v_guest
        and im.active and g.archived_at is null
      for share of im;
    if v_status is null then
      raise exception 'guest not eligible' using errcode = 'SE422';
    end if;
  end loop;

  select count(*) into v_used from public.seat_assignments
    where table_id = p_table and not (guest_id = any (v_ids));
  v_incoming := cardinality(v_ids);
  if v_used + v_incoming > v_t.capacity then
    raise exception 'table is full' using errcode = 'SE409';
  end if;

  foreach v_guest in array v_ids loop
    select exists (select 1 from public.seat_assignments
                    where layout_id = p_layout and guest_id = v_guest and table_id = p_table)
      into v_here;
    if v_here then continue; end if;
    select (im.rsvp_status = 'pending') into v_tentative
      from public.invitation_members im
      where im.wedding_id = p_wedding and im.event_id = v_layout.event_id and im.guest_id = v_guest
        and im.active;
    insert into public.seat_assignments (wedding_id, layout_id, table_id, guest_id, seat_number, tentative)
      values (p_wedding, p_layout, p_table, v_guest, null, v_tentative)
      on conflict (layout_id, guest_id) do update
        set table_id = excluded.table_id, seat_number = null, tentative = excluded.tentative,
            assigned_at = now(), is_captain = false;
    v_moved := v_moved + 1;
  end loop;

  if v_moved = 0 then return 0; end if;
  perform app_private.seating_touch(p_layout);
  update public.weddings set revision = revision + 1 where id = p_wedding;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'seating_layout', p_layout, 'seating.group_seated',
            jsonb_build_object('count', v_moved), v_wedding.revision + 1);
  return v_moved;
end;
$$;

-- ---------------------------------------------------------------- suggestions
-- Unchanged, except that waiting guests are always placeable (no switch). Declined guests are never
-- suggested; the couple seats them by hand if they want to.
create or replace function public.apply_seating_suggestion(
  p_wedding uuid, p_layout uuid, p_expected_revision integer, p_placements jsonb
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_layout public.seating_layouts%rowtype;
  v_item jsonb;
  v_guest jsonb;
  v_tables uuid[] := '{}';
  v_guests uuid[] := '{}';
  v_distinct_tables uuid[];
  v_eligible integer;
  v_count integer;
  v_over record;
begin
  if p_placements is null or jsonb_typeof(p_placements) <> 'array'
     or jsonb_array_length(p_placements) not between 1 and 100 then
    raise exception 'invalid suggestion' using errcode = '22023';
  end if;

  begin
    for v_item in select value from jsonb_array_elements(p_placements) loop
      if jsonb_typeof(v_item) <> 'object' or jsonb_typeof(v_item -> 'guests') <> 'array'
         or jsonb_array_length(v_item -> 'guests') not between 1 and 100 then
        raise exception 'invalid suggestion' using errcode = '22023';
      end if;
      for v_guest in select value from jsonb_array_elements(v_item -> 'guests') loop
        if jsonb_typeof(v_guest) <> 'string' then
          raise exception 'invalid suggestion' using errcode = '22023';
        end if;
        v_tables := v_tables || (v_item ->> 'table')::uuid;
        v_guests := v_guests || (v_guest #>> '{}')::uuid;
      end loop;
    end loop;
  exception when invalid_text_representation then
    raise exception 'invalid suggestion' using errcode = '22023';
  end;
  if cardinality(v_guests) not between 1 and 1000
     or cardinality(v_guests) <> (select count(distinct g) from unnest(v_guests) g) then
    raise exception 'invalid suggestion' using errcode = '22023';
  end if;

  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  v_layout := app_private.lock_layout(p_wedding, p_layout);
  if v_layout.revision <> p_expected_revision then
    raise exception 'version conflict' using errcode = '55000';
  end if;

  -- Every table must belong to this layout. Lock them in a stable order.
  select array_agg(distinct t) into v_distinct_tables from unnest(v_tables) t;
  perform 1 from public.seating_tables
    where id = any (v_distinct_tables) and layout_id = p_layout and wedding_id = p_wedding
    order by id for update;
  if (select count(*) from public.seating_tables
        where id = any (v_distinct_tables) and layout_id = p_layout and wedding_id = p_wedding)
     <> cardinality(v_distinct_tables) then
    raise exception 'not permitted' using errcode = '42501';
  end if;

  -- Everyone must be eligible for this event right now, and not already seated in this layout.
  select count(*) into v_eligible from (
    select im.guest_id
      from public.invitation_members im
      join public.guests g on g.id = im.guest_id and g.wedding_id = im.wedding_id
      where im.wedding_id = p_wedding and im.event_id = v_layout.event_id
        and im.guest_id = any (v_guests) and im.active and g.archived_at is null
        and im.rsvp_status in ('accepted', 'pending')
      for share of im
  ) e;
  if v_eligible <> cardinality(v_guests) then
    raise exception 'guest not eligible' using errcode = 'SE422';
  end if;
  if exists (select 1 from public.seat_assignments
              where layout_id = p_layout and guest_id = any (v_guests)) then
    raise exception 'guest not eligible' using errcode = 'SE422';
  end if;

  -- Capacity per table, counting who is already there.
  select t.id into v_over
    from public.seating_tables t
    join (select tbl, count(*) as incoming from unnest(v_tables) tbl group by tbl) i on i.tbl = t.id
    where i.incoming + (select count(*) from public.seat_assignments a where a.table_id = t.id) > t.capacity
    limit 1;
  if found then
    raise exception 'table is full' using errcode = 'SE409';
  end if;

  insert into public.seat_assignments (wedding_id, layout_id, table_id, guest_id, seat_number, tentative)
    select p_wedding, p_layout, p.tbl, p.guest, null, (im.rsvp_status = 'pending')
      from unnest(v_tables, v_guests) as p(tbl, guest)
      join public.invitation_members im
        on im.wedding_id = p_wedding and im.event_id = v_layout.event_id
       and im.guest_id = p.guest and im.active;
  get diagnostics v_count = row_count;

  perform app_private.seating_touch(p_layout);
  update public.weddings set revision = revision + 1 where id = p_wedding;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'seating_layout', p_layout, 'seating.suggestion_applied',
            jsonb_build_object('count', v_count, 'tables', cardinality(v_distinct_tables)),
            v_wedding.revision + 1);
  return v_count;
end;
$$;

-- ---------------------------------------------------------------- finalized copy records replies
-- Same freeze as before, plus each guest's reply ('accepted', 'pending' or 'declined') and a count of
-- declined guests still seated. "confirmedSeated" is accepted guests only.
create or replace function public.finalize_seating_layout(p_wedding uuid, p_layout uuid, p_expected_revision integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_layout public.seating_layouts%rowtype;
  v_snap jsonb;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  v_layout := app_private.lock_layout(p_wedding, p_layout);
  if v_layout.revision <> p_expected_revision then
    raise exception 'version conflict' using errcode = '55000';
  end if;
  if v_layout.finalized_revision is not distinct from v_layout.revision then
    return;
  end if;
  select jsonb_build_object(
    'revision', v_layout.revision,
    'tables', coalesce((
      select jsonb_agg(jsonb_build_object(
        'label', t.label, 'capacity', t.capacity, 'shape', t.shape, 'notes', t.notes,
        'guests', coalesce((
          select jsonb_agg(jsonb_build_object(
            'name', g.full_name, 'tentative', a.tentative, 'seat', a.seat_number,
            'captain', a.is_captain, 'meal', mo.name,
            'reply', coalesce(im.rsvp_status, 'pending'))
            order by coalesce(a.seat_number, 999), g.full_name)
          from public.seat_assignments a
          join public.guests g on g.id = a.guest_id
          left join public.invitation_members im
            on im.event_id = v_layout.event_id and im.guest_id = a.guest_id and im.active
          left join public.meal_options mo on mo.id = im.meal_option_id
          where a.table_id = t.id), '[]'::jsonb)) order by t.label)
      from public.seating_tables t where t.layout_id = p_layout), '[]'::jsonb),
    'accepted', (select count(*) from public.invitation_members im
                  join public.guests g on g.id = im.guest_id
                  where im.event_id = v_layout.event_id and im.active and im.rsvp_status = 'accepted'
                    and g.archived_at is null),
    'confirmedSeated', (select count(*) from public.seat_assignments a
                         join public.invitation_members im
                           on im.event_id = v_layout.event_id and im.guest_id = a.guest_id and im.active
                         where a.layout_id = p_layout and im.rsvp_status = 'accepted'),
    'tentativeSeated', (select count(*) from public.seat_assignments where layout_id = p_layout and tentative),
    'declinedSeated', (select count(*) from public.seat_assignments a
                        join public.invitation_members im
                          on im.event_id = v_layout.event_id and im.guest_id = a.guest_id and im.active
                        where a.layout_id = p_layout and im.rsvp_status = 'declined')
  ) into v_snap;
  update public.seating_layouts
    set finalized_revision = v_layout.revision, finalized_at = now(), finalized_by = v_user,
        snapshot = v_snap, version = version + 1
    where id = p_layout;
  insert into public.seating_snapshots (wedding_id, layout_id, event_id, revision, snapshot, finalized_by)
    values (p_wedding, p_layout, v_layout.event_id, v_layout.revision, v_snap, v_user);
  update public.weddings set revision = revision + 1 where id = p_wedding;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'seating_layout', p_layout, 'seating.finalized',
            jsonb_build_object('layoutRevision', v_layout.revision), v_wedding.revision + 1);
end;
$$;

-- ---------------------------------------------------------------- headcounts
-- Same rows as before; a declined guest's seat is no longer counted as a confirmed seat.
create or replace function app_private.event_demand_rows(p_wedding uuid)
returns table (
  event_id uuid,
  planning_basis text,
  plan_open_plus_ones boolean,
  invited integer,
  yes integer,
  waiting_open integer,
  waiting_closed integer,
  no integer,
  open_plus_ones integer,
  seated_confirmed integer,
  seated_tentative integer,
  yes_without_meal integer,
  meals jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    e.id,
    e.planning_basis,
    e.plan_open_plus_ones,
    coalesce(m.invited, 0),
    coalesce(m.yes, 0),
    coalesce(m.waiting_open, 0),
    coalesce(m.waiting_closed, 0),
    coalesce(m.no, 0),
    coalesce(p.open_plus_ones, 0),
    coalesce(s.confirmed, 0),
    coalesce(s.tentative, 0),
    coalesce(m.yes_without_meal, 0),
    coalesce(ml.meals, '[]'::jsonb)
  from public.events e
  left join lateral (
    select
      count(*)::int as invited,
      (count(*) filter (where im.rsvp_status = 'accepted'))::int as yes,
      (count(*) filter (where im.rsvp_status = 'pending'
         and i.expires_at > now() and (i.deadline is null or i.deadline >= now())))::int as waiting_open,
      (count(*) filter (where im.rsvp_status = 'pending'
         and not (i.expires_at > now() and (i.deadline is null or i.deadline >= now()))))::int as waiting_closed,
      (count(*) filter (where im.rsvp_status = 'declined'))::int as no,
      (count(*) filter (where im.rsvp_status = 'accepted' and im.meal_option_id is null))::int as yes_without_meal
    from public.invitation_members im
    join public.invitations i on i.id = im.invitation_id and i.wedding_id = im.wedding_id
    join public.guests g on g.id = im.guest_id and g.wedding_id = im.wedding_id
    where im.event_id = e.id and im.wedding_id = e.wedding_id and im.active and g.archived_at is null
  ) m on true
  left join lateral (
    select coalesce(sum(greatest(i.plus_one_quota - i.plus_ones_used, 0)), 0)::int as open_plus_ones
    from public.invitations i
    where i.event_id = e.id and i.wedding_id = e.wedding_id
      and i.revoked_at is null and i.expires_at > now()
      and (i.deadline is null or i.deadline >= now())
      and exists (
        select 1 from public.invitation_members im
        join public.guests g on g.id = im.guest_id and g.wedding_id = im.wedding_id
        where im.invitation_id = i.id and im.active and not im.is_plus_one
          and im.rsvp_status <> 'declined' and g.archived_at is null)
  ) p on true
  left join lateral (
    select
      (count(*) filter (where im.rsvp_status = 'accepted'))::int as confirmed,
      (count(*) filter (where im.rsvp_status = 'pending'))::int as tentative
    from public.seating_layouts l
    join public.seat_assignments sa on sa.layout_id = l.id and sa.wedding_id = l.wedding_id
    join public.guests g on g.id = sa.guest_id and g.wedding_id = sa.wedding_id
    join public.invitation_members im
      on im.event_id = l.event_id and im.guest_id = sa.guest_id and im.wedding_id = sa.wedding_id
     and im.active
    where l.event_id = e.id and l.wedding_id = e.wedding_id and g.archived_at is null
  ) s on true
  left join lateral (
    select jsonb_agg(jsonb_build_object('id', mo.id, 'name', mo.name, 'active', mo.active, 'count', mo.n)
                     order by mo.created_at, mo.id) as meals
    from (
      select o.id, o.name, o.active, o.created_at,
             (select count(*) from public.invitation_members im
                join public.guests g on g.id = im.guest_id and g.wedding_id = im.wedding_id
               where im.meal_option_id = o.id and im.active and im.rsvp_status = 'accepted'
                 and g.archived_at is null)::int as n
      from public.meal_options o
      where o.event_id = e.id and o.wedding_id = e.wedding_id
    ) mo
    where mo.active or mo.n > 0
  ) ml on true
  where e.wedding_id = p_wedding
  order by e.local_date nulls last, e.name;
$$;
revoke all on function app_private.event_demand_rows(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- the switch goes
drop function public.set_seating_tentative(uuid, uuid, integer, boolean);
alter table public.seating_layouts drop column allow_tentative;
