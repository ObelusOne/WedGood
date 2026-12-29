-- INV-2 (ADR-078): prepare invitations without making their links.
--
-- Invitations come in three deliberate steps: put guests on event lists, prepare the invitations,
-- send them. This migration is the middle step.
--
--  * An invitation, or a multi-event link, may now exist with no link: token_hash null and
--    issued_at null ("prepared"). Nobody holds a working link to it, and the RSVP lookups, which
--    match on the hash, cannot reach it. Every invitation made before this has a link, so issued_at
--    is backfilled with created_at; the old paths keep making links at once (issued_at defaults to
--    now()). A check keeps the two in step: an invitation without issued_at has no token hash.
--  * Its link is made later by the existing paths that set a token hash (New link today, the send
--    of INV-3, the hand-sharing of INV-4). A trigger then stamps issued_at; making a multi-event
--    link stamps every invitation in it, since guests answer through it.
--  * prepare_invitations is create_bulk_links without tokens: the same planner, ticked rows,
--    re-check under the guests lock (40001), idempotency key, all or nothing, 200 rows at most,
--    audited by counts only ('invitation.bulk_prepared'). create_bulk_links stays for now; the
--    app no longer calls it.
--  * The planner names a new row status, 'prepared' (people on a prepared invitation), so they are
--    not prepared twice and the page can say why.
--  * Counts: "Not sent yet" is apart from "Waiting for a reply" on screens. event_demand gains
--    not_sent_open and not_sent_closed, the part of waiting_open and waiting_closed whose
--    invitation is not sent. waiting_open and waiting_closed keep their meaning, so planning
--    numbers, budget counts and catering guarantees, which count everyone invited and not yet
--    answering, are unchanged.
--  * A reply reminder needs a sent invitation: a reminder link for one that is not sent, or whose
--    multi-event link is not sent, is refused (55000). Marking a prepared invitation as shared by
--    hand is refused too (55000): there is no link to share.

-- ---------------------------------------------------------------- columns
alter table public.invitations alter column token_hash drop not null;
alter table public.invitations add column issued_at timestamptz;
update public.invitations set issued_at = created_at;
alter table public.invitations alter column issued_at set default now();
alter table public.invitations
  add constraint invitations_link_issued check (issued_at is not null or token_hash is null);

alter table public.invitation_parties alter column token_hash drop not null;
alter table public.invitation_parties add column issued_at timestamptz;
update public.invitation_parties set issued_at = created_at;
alter table public.invitation_parties alter column issued_at set default now();
alter table public.invitation_parties
  add constraint invitation_parties_link_issued check (issued_at is not null or token_hash is null);

grant select (issued_at) on public.invitations to authenticated;
grant select (issued_at) on public.invitation_parties to authenticated;

-- ---------------------------------------------------------------- making a link issues it
create function app_private.invitation_link_issued() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.token_hash is not null and new.issued_at is null then
    new.issued_at := now();
  end if;
  return new;
end;
$$;
revoke all on function app_private.invitation_link_issued() from public, anon, authenticated;
create trigger invitations_link_issued before update of token_hash on public.invitations
  for each row execute function app_private.invitation_link_issued();

create function app_private.party_link_issued() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.token_hash is not null and new.issued_at is null then
    new.issued_at := now();
    -- Guests answer every event of the party through this link, so each invitation is sent.
    update public.invitations set issued_at = now()
     where party_id = new.id and wedding_id = new.wedding_id and issued_at is null;
  end if;
  return new;
end;
$$;
revoke all on function app_private.party_link_issued() from public, anon, authenticated;
create trigger invitation_parties_link_issued before update of token_hash on public.invitation_parties
  for each row execute function app_private.party_link_issued();

-- ---------------------------------------------------------------- nothing to share or remind about yet
create function app_private.refuse_unsent_delivery() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.delivery_status = 'shared_manually' and new.issued_at is null then
    raise exception 'invitation not sent' using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function app_private.refuse_unsent_delivery() from public, anon, authenticated;
create trigger invitations_refuse_unsent_delivery before update of delivery_status on public.invitations
  for each row execute function app_private.refuse_unsent_delivery();

create function app_private.refuse_unsent_reminder() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.invitations i
              where i.id = new.invitation_id and i.wedding_id = new.wedding_id and i.issued_at is null)
     or (new.party_id is not null
         and exists (select 1 from public.invitation_parties p
                      where p.id = new.party_id and p.wedding_id = new.wedding_id
                        and p.issued_at is null)) then
    raise exception 'invitation not sent' using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function app_private.refuse_unsent_reminder() from public, anon, authenticated;
create trigger reminder_links_refuse_unsent before insert on public.reminder_links
  for each row execute function app_private.refuse_unsent_reminder();

-- ---------------------------------------------------------------- planner: a 'prepared' status
create or replace function app_private.event_link_plan(p_wedding uuid, p_event_ids uuid[])
returns table (
  g_key text,
  g_household uuid,
  g_label text,
  g_status text,
  -- The events this row gets a link for, in the order the call named them. Empty unless 'new'.
  g_events uuid[],
  -- [{id, name, events: [event ids]}]: the people to invite and the events each is invited to,
  -- by name. Empty unless 'new'.
  g_guests jsonb,
  g_plus_one boolean,
  -- [{event, reason, guests}]: who is on a chosen list but gets no link there, and why.
  g_skipped jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with ev as (
    select e.id, n.ord
      from unnest(p_event_ids) with ordinality as n(id, ord)
      join public.events e on e.id = n.id and e.wedding_id = p_wedding
  ),
  people as (
    select g.id, g.full_name, g.household_id,
           -- Named by a guest as their plus-one (not chosen by the couple), here or at another event.
           ('plus-one' = any (g.tags)
            or exists (select 1 from public.invitation_members m
                        where m.guest_id = g.id and m.wedding_id = p_wedding and m.is_plus_one)) as plus
      from public.guests g
     where g.wedding_id = p_wedding and g.archived_at is null
       and (g.household_id is null
            or exists (select 1 from public.households h
                        where h.id = g.household_id and h.wedding_id = p_wedding
                          and h.archived_at is null))
  ),
  pairs as (
    select p.id as guest_id, p.full_name, p.household_id, p.plus, ev.id as event_id, ev.ord,
           case when p.household_id is null then 'g:' || p.id::text
                else 'h:' || p.household_id::text end as row_key,
           case
             when exists (select 1 from public.invitation_members m
                            join public.invitations i
                              on i.id = m.invitation_id and i.wedding_id = m.wedding_id
                           where m.wedding_id = p_wedding and m.guest_id = p.id
                             and m.event_id = ev.id and m.active
                             and i.revoked_at is null and i.expires_at > now()
                             and i.issued_at is not null) then 'working'
             -- ADR-078: on a prepared invitation whose link has not been made yet.
             when exists (select 1 from public.invitation_members m
                            join public.invitations i
                              on i.id = m.invitation_id and i.wedding_id = m.wedding_id
                           where m.wedding_id = p_wedding and m.guest_id = p.id
                             and m.event_id = ev.id and m.active
                             and i.revoked_at is null and i.expires_at > now()) then 'prepared'
             when exists (select 1 from public.invitation_members m
                           where m.wedding_id = p_wedding and m.guest_id = p.id
                             and m.event_id = ev.id and m.active) then 'expired'
             when exists (select 1 from public.invitation_members m
                           where m.wedding_id = p_wedding and m.guest_id = p.id
                             and m.event_id = ev.id) then 'revoked'
             else 'unlinked'
           end as state,
           -- The household's own link for this event, whoever is on it.
           case
             when p.household_id is null then null
             when exists (select 1 from public.invitations i
                           where i.wedding_id = p_wedding and i.household_id = p.household_id
                             and i.event_id = ev.id and i.revoked_at is null
                             and i.expires_at > now()) then 'working'
             when exists (select 1 from public.invitations i
                           where i.wedding_id = p_wedding and i.household_id = p.household_id
                             and i.event_id = ev.id and i.revoked_at is null) then 'expired'
             else null
           end as home_state
      from people p
      join public.event_guests eg on eg.wedding_id = p_wedding and eg.guest_id = p.id
      join ev on ev.id = eg.event_id
  ),
  tagged as (
    select pr.*,
           case
             when pr.state = 'working' then 'has_link'
             when pr.state = 'prepared' then 'prepared'
             when pr.state = 'expired' then 'expired'
             when pr.state = 'revoked' then 'revoked_before'
             when pr.home_state = 'working' then 'household_link'
             when pr.home_state = 'expired' then 'expired'
             else 'todo'
           end as reason
      from pairs pr
  ),
  big as (
    select t.row_key
      from tagged t
     where t.reason = 'todo'
     group by t.row_key, t.event_id
    having count(*) > 12
  ),
  per_row as (
    select t.row_key,
           (array_agg(t.household_id))[1] as household_id,
           min(t.full_name) as solo_name,
           count(*) filter (where t.reason = 'todo') as todo,
           count(*) filter (where t.reason in ('has_link', 'household_link')) as linked,
           count(*) filter (where t.reason = 'prepared') as prepared,
           count(*) filter (where t.reason = 'expired') as expired,
           count(*) filter (where t.reason = 'revoked_before') as revoked,
           coalesce(bool_or(t.plus) filter (where t.reason = 'todo'), false) as plus,
           exists (select 1 from big b where b.row_key = t.row_key) as too_large
      from tagged t
     group by t.row_key
  ),
  rows as (
    select r.row_key, r.household_id, coalesce(h.name, r.solo_name) as label, r.plus,
           case
             when r.too_large then 'too_large'
             when r.todo > 0 then 'new'
             when r.linked > 0 then 'has_link'
             when r.prepared > 0 then 'prepared'
             when r.expired > 0 then 'expired'
             when r.revoked > 0 then 'revoked_before'
             else 'has_link'
           end as status
      from per_row r
      left join public.households h on h.id = r.household_id and h.wedding_id = p_wedding
  )
  select r.row_key, r.household_id, r.label, r.status,
         case when r.status = 'new'
              then coalesce((select array_agg(x.event_id order by x.ord)
                               from (select distinct t.event_id, t.ord from tagged t
                                      where t.row_key = r.row_key and t.reason = 'todo') x),
                            '{}'::uuid[])
              else '{}'::uuid[] end,
         case when r.status = 'new'
              then coalesce((select jsonb_agg(jsonb_build_object('id', q.guest_id, 'name', q.full_name,
                                                                 'events', q.events)
                                              order by q.full_name, q.guest_id)
                               from (select t.guest_id, t.full_name,
                                            to_jsonb(array_agg(t.event_id order by t.ord)) as events
                                       from tagged t
                                      where t.row_key = r.row_key and t.reason = 'todo'
                                      group by t.guest_id, t.full_name) q),
                            '[]'::jsonb)
              else '[]'::jsonb end,
         r.status = 'new' and r.plus,
         coalesce((select jsonb_agg(jsonb_build_object('event', s.event_id, 'reason', s.reason,
                                                       'guests', s.n)
                                    order by s.ord, s.reason)
                     from (select t.event_id, t.ord, t.reason, count(*)::int as n
                             from tagged t
                            where t.row_key = r.row_key and t.reason <> 'todo'
                            group by t.event_id, t.ord, t.reason) s),
                  '[]'::jsonb)
    from rows r
   order by 3, 1;
$$;

-- ---------------------------------------------------------------- prepare
create function public.prepare_invitations(
  p_wedding uuid,
  p_event_ids uuid[],
  p_keys text[],
  p_plus_one_quota integer,
  p_expires_at timestamptz,
  p_idempotency_key text,
  p_deadline timestamptz default null
) returns table (
  o_kind text,
  o_key text,
  o_household_id uuid,
  o_label text,
  -- [{name, events: [event ids]}]: who is on the link and the events each is invited to.
  o_guests jsonb,
  o_event_ids uuid[],
  o_replayed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_prior uuid;
  v_batch uuid := gen_random_uuid();
  v_events integer := coalesce(cardinality(p_event_ids), 0);
  v_row record;
  v_ev uuid;
  v_inv uuid;
  v_party uuid;
  v_inv_ids uuid[];
  v_groups integer := 0;
  v_links integer := 0;
  v_invitations integer := 0;
  v_parties integer := 0;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128
     or p_plus_one_quota is null or p_plus_one_quota not between 0 and 5
     or p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '2 years'
     or (p_deadline is not null and (p_deadline <= now() or p_deadline > p_expires_at))
     or p_keys is null or coalesce(cardinality(p_keys), 0) not between 1 and 200
     or exists (select 1 from unnest(p_keys) k where k is null or k !~ '^[hg]:[0-9a-f-]{36}$')
     or (select count(distinct k) from unnest(p_keys) k) <> cardinality(p_keys) then
    raise exception 'invalid invitations' using errcode = '22023';
  end if;
  perform app_private.assert_bulk_events(p_wedding, p_event_ids);

  v_prior := app_private.idem_claim(v_user, 'prepare_invitations:' || p_wedding::text, p_idempotency_key,
    md5((select string_agg(x::text, ',' order by x) from unnest(p_event_ids) x) || '|' ||
        (select string_agg(k, ',' order by k) from unnest(p_keys) k) || '|' ||
        p_plus_one_quota || '|' || coalesce(p_deadline::text, '') || '|' || p_expires_at::text));
  if v_prior is not null then
    return query
      select case when bool_or(i.party_id is not null) then 'party' else 'event' end,
             coalesce(min(i.party_id::text), min(i.id::text)),
             min(i.household_id::text)::uuid,
             min(i.label),
             coalesce((select jsonb_agg(jsonb_build_object('name', q.full_name, 'events', q.events)
                                        order by q.full_name, q.id)
                         from (select g.id, g.full_name,
                                      to_jsonb(array_agg(m.event_id order by m.event_id)) as events
                                 from public.invitation_members m
                                 join public.guests g on g.id = m.guest_id and g.wedding_id = m.wedding_id
                                where m.invitation_id = any (array_agg(i.id))
                                group by g.id, g.full_name) q),
                      '[]'::jsonb),
             array_agg(i.event_id order by i.created_at, i.id),
             true
        from public.invitations i
       where i.batch_id = v_prior and i.wedding_id = p_wedding
       group by coalesce(i.party_id::text, i.id::text)
       order by min(i.label), min(i.created_at), min(i.id::text);
    return;
  end if;

  -- Every ticked row must still be 'new'. One that is not (it got an invitation meanwhile, was
  -- taken off a list, was archived, grew past 12 people) means the checked list is out of date.
  select count(*) into v_groups
    from app_private.event_link_plan(p_wedding, p_event_ids) p
   where p.g_status = 'new' and p.g_key = any (p_keys);
  if v_groups <> cardinality(p_keys) then
    raise exception 'guest list changed' using errcode = '40001';
  end if;

  for v_row in
    select * from app_private.event_link_plan(p_wedding, p_event_ids) p
     where p.g_status = 'new' and p.g_key = any (p_keys) order by p.g_label, p.g_key
  loop
    v_inv_ids := '{}';
    foreach v_ev in array v_row.g_events loop
      -- No link: no token hash and not issued. Nobody can open it until its link is made.
      insert into public.invitations (wedding_id, event_id, household_id, batch_id, label, token_hash,
          issued_at, plus_one_quota, deadline, expires_at, created_by)
        values (p_wedding, v_ev, v_row.g_household, v_batch, left(v_row.g_label, 120),
                null, null, p_plus_one_quota, p_deadline, p_expires_at, v_user)
        returning id into v_inv;
      -- Exactly the people on this event's list who had no link to it.
      insert into public.invitation_members (wedding_id, invitation_id, event_id, guest_id)
        select p_wedding, v_inv, v_ev, (x ->> 'id')::uuid
          from jsonb_array_elements(v_row.g_guests) x
         where (x -> 'events') ? v_ev::text;
      v_inv_ids := v_inv_ids || v_inv;
      v_invitations := v_invitations + 1;
    end loop;
    o_key := v_row.g_key;
    o_household_id := v_row.g_household;
    o_label := left(v_row.g_label, 120);
    o_guests := (select jsonb_agg(x - 'id') from jsonb_array_elements(v_row.g_guests) x);
    o_event_ids := v_row.g_events;
    o_replayed := false;
    if cardinality(v_row.g_events) >= 2 then
      insert into public.invitation_parties (wedding_id, household_id, label, token_hash, issued_at,
          expires_at, created_by)
        values (p_wedding, v_row.g_household, left(v_row.g_label, 120), null, null,
                p_expires_at, v_user)
        returning id into v_party;
      update public.invitations set party_id = v_party where id = any (v_inv_ids);
      o_kind := 'party';
      v_parties := v_parties + 1;
    else
      o_kind := 'event';
    end if;
    v_links := v_links + 1;
    return next;
  end loop;

  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'invitation_batch', v_batch, 'invitation.bulk_prepared',
            jsonb_build_object('households', v_links, 'events', v_events,
                               'invitations', v_invitations, 'allEventLinks', v_parties),
            v_wedding.revision);
  perform app_private.idem_done(v_user, 'prepare_invitations:' || p_wedding::text, p_idempotency_key, v_batch);
  return;
end;
$$;

revoke all on function public.prepare_invitations(uuid, uuid[], text[], integer, timestamptz, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.prepare_invitations(uuid, uuid[], text[], integer, timestamptz, text, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------- counts: not sent yet
-- The return type grows, so both are dropped and created again with the same grants. The other
-- readers (budget_item_counts, budget_plan, catering guarantees) name their columns or read the row
-- whole, and keep working.
drop function public.event_demand(uuid);
drop function app_private.event_demand_rows(uuid);
create function app_private.event_demand_rows(p_wedding uuid)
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
  meals jsonb,
  -- ADR-078: of waiting_open and waiting_closed, the people whose invitation is not sent yet.
  not_sent_open integer,
  not_sent_closed integer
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
    coalesce(ml.meals, '[]'::jsonb),
    coalesce(m.not_sent_open, 0),
    coalesce(m.not_sent_closed, 0)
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
      (count(*) filter (where im.rsvp_status = 'accepted' and im.meal_option_id is null))::int as yes_without_meal,
      (count(*) filter (where im.rsvp_status = 'pending' and i.issued_at is null
         and i.expires_at > now() and (i.deadline is null or i.deadline >= now())))::int as not_sent_open,
      (count(*) filter (where im.rsvp_status = 'pending' and i.issued_at is null
         and not (i.expires_at > now() and (i.deadline is null or i.deadline >= now()))))::int as not_sent_closed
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

create function public.event_demand(p_wedding uuid)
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
  meals jsonb,
  not_sent_open integer,
  not_sent_closed integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_share boolean;
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if not app_private.is_member(p_wedding) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  select w.share_guest_totals into v_share from public.weddings w where w.id = p_wedding;
  if not (app_private.can_manage_guests(p_wedding) or coalesce(v_share, false)) then
    return;
  end if;
  return query select * from app_private.event_demand_rows(p_wedding);
end;
$$;
revoke all on function public.event_demand(uuid) from public, anon;
grant execute on function public.event_demand(uuid) to authenticated;
