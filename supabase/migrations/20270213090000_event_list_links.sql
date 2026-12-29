-- EVT-4 (ADR-075): "Create links for everyone" starts from the event guest lists.
--
-- Before, one call gave every ticked household a link for ALL the chosen events, whoever was or
-- wasn't meant to come to each. Now the plan starts from `event_guests` (who the couple means to
-- invite to each event) and gives each household or guest links for exactly the events they are on.
--
-- Rules:
--  * A person is planned for an event when they are on that event's guest list. Someone on no
--    chosen list is not in the plan at all (put them on an event's list first).
--  * Per person and event, one state: 'todo' (on the list, no link yet), 'has_link' (a working
--    link), 'expired' (an active place on a link past its end date, or the household's unrevoked
--    link is past its end date), 'revoked_before' (a place that was revoked), 'household_link' (the
--    household already has a link for this event that does not include them: never topped up, as
--    before, so it is never replaced or extended here).
--  * A household or guest becomes a row. A row is 'new' when at least one of its people is 'todo'
--    at a chosen event. It then gets, for each such event, one invitation whose members are exactly
--    the row's people who are 'todo' there (so a household can have Ada at the ceremony and the
--    reception, and Bo at the ceremony only), and one link for all of them when there are two or
--    more events. Events that cannot get a link are reported with the reason (`g_skipped`).
--  * A row with nothing to do is reported by the most telling reason: a working or household link
--    ('has_link'), then 'expired', then 'revoked_before'. More than 12 people to invite at one
--    event is 'too_large' (a link covers 12 at most, as `create_invitations` enforces).
--  * One planning function decides, so the preview and the create call cannot disagree. The create
--    call re-plans under the guests lock and refuses (40001) if a ticked row is no longer 'new' or
--    the token pool is too small. Existing links are never replaced or topped up.
--  * Everything else is as RF-03D: the app generates the tokens and sends only SHA-256 hashes; a
--    replayed key returns the same households without a link position; all or nothing; at most
--    200 rows per call; nothing is sent.
--
-- `preview_bulk_links` and `create_bulk_links` change their result columns, so they are dropped
-- and created again, with the same grants. No table, policy or other function changes.

drop function public.preview_bulk_links(uuid, uuid[]);
drop function public.create_bulk_links(uuid, uuid[], text[], integer, timestamptz, text[], text, timestamptz);
drop function app_private.bulk_link_plan(uuid, uuid[]);

-- ---------------------------------------------------------------- planning
create function app_private.event_link_plan(p_wedding uuid, p_event_ids uuid[])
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
                             and i.revoked_at is null and i.expires_at > now()) then 'working'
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
revoke all on function app_private.event_link_plan(uuid, uuid[]) from public, anon, authenticated;

-- ---------------------------------------------------------------- preview (read only)
create function public.preview_bulk_links(p_wedding uuid, p_event_ids uuid[])
returns table (o_key text, o_household_id uuid, o_label text, o_status text, o_guests integer,
               o_plus_one boolean, o_events uuid[], o_people jsonb, o_skipped jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if not app_private.can_manage_guests(p_wedding) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform app_private.assert_bulk_events(p_wedding, p_event_ids);
  return query
    select p.g_key, p.g_household, p.g_label, p.g_status, jsonb_array_length(p.g_guests),
           p.g_plus_one, p.g_events,
           (select coalesce(jsonb_agg(x - 'id'), '[]'::jsonb) from jsonb_array_elements(p.g_guests) x),
           p.g_skipped
      from app_private.event_link_plan(p_wedding, p_event_ids) p;
end;
$$;

-- ---------------------------------------------------------------- create
create function public.create_bulk_links(
  p_wedding uuid,
  p_event_ids uuid[],
  p_keys text[],
  p_plus_one_quota integer,
  p_expires_at timestamptz,
  p_token_hashes text[],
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
  o_hash_position integer,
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
  v_idx integer := 0;
  v_groups integer := 0;
  v_links integer := 0;
  v_invitations integer := 0;
  v_parties integer := 0;
  v_need integer := 0;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128
     or p_plus_one_quota is null or p_plus_one_quota not between 0 and 5
     or p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '2 years'
     or (p_deadline is not null and (p_deadline <= now() or p_deadline > p_expires_at))
     or p_keys is null or coalesce(cardinality(p_keys), 0) not between 1 and 200
     or exists (select 1 from unnest(p_keys) k where k is null or k !~ '^[hg]:[0-9a-f-]{36}$')
     or (select count(distinct k) from unnest(p_keys) k) <> cardinality(p_keys)
     or p_token_hashes is null or coalesce(cardinality(p_token_hashes), 0) not between 1 and 3000
     or exists (select 1 from unnest(p_token_hashes) t where t is null or t !~ '^[0-9a-f]{64}$')
     or (select count(distinct t) from unnest(p_token_hashes) t) <> cardinality(p_token_hashes) then
    raise exception 'invalid links' using errcode = '22023';
  end if;
  perform app_private.assert_bulk_events(p_wedding, p_event_ids);

  v_prior := app_private.idem_claim(v_user, 'create_bulk_links:' || p_wedding::text, p_idempotency_key,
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
             null::integer,
             true
        from public.invitations i
       where i.batch_id = v_prior and i.wedding_id = p_wedding
       group by coalesce(i.party_id::text, i.id::text)
       order by min(i.label), min(i.created_at), min(i.id::text);
    return;
  end if;

  -- Every ticked row must still be 'new'. One that is not (it got a link meanwhile, was taken off
  -- a list, was archived, grew past 12 people) means the list the couple checked is out of date.
  select count(*), coalesce(sum(cardinality(p.g_events)
                                + case when cardinality(p.g_events) >= 2 then 1 else 0 end), 0)
    into v_groups, v_need
    from app_private.event_link_plan(p_wedding, p_event_ids) p
   where p.g_status = 'new' and p.g_key = any (p_keys);
  if v_groups <> cardinality(p_keys) or cardinality(p_token_hashes) < v_need then
    raise exception 'guest list changed' using errcode = '40001';
  end if;

  for v_row in
    select * from app_private.event_link_plan(p_wedding, p_event_ids) p
     where p.g_status = 'new' and p.g_key = any (p_keys) order by p.g_label, p.g_key
  loop
    v_inv_ids := '{}';
    foreach v_ev in array v_row.g_events loop
      v_idx := v_idx + 1;
      insert into public.invitations (wedding_id, event_id, household_id, batch_id, label, token_hash,
          plus_one_quota, deadline, expires_at, created_by)
        values (p_wedding, v_ev, v_row.g_household, v_batch, left(v_row.g_label, 120),
                p_token_hashes[v_idx], p_plus_one_quota, p_deadline, p_expires_at, v_user)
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
      v_idx := v_idx + 1;
      insert into public.invitation_parties (wedding_id, household_id, label, token_hash, expires_at, created_by)
        values (p_wedding, v_row.g_household, left(v_row.g_label, 120), p_token_hashes[v_idx],
                p_expires_at, v_user)
        returning id into v_party;
      update public.invitations set party_id = v_party where id = any (v_inv_ids);
      o_kind := 'party';
      o_hash_position := v_idx;
      v_parties := v_parties + 1;
    else
      o_kind := 'event';
      o_hash_position := v_idx;
    end if;
    v_links := v_links + 1;
    return next;
  end loop;

  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'invitation_batch', v_batch, 'invitation.bulk_created',
            jsonb_build_object('households', v_links, 'events', v_events,
                               'invitations', v_invitations, 'allEventLinks', v_parties),
            v_wedding.revision);
  perform app_private.idem_done(v_user, 'create_bulk_links:' || p_wedding::text, p_idempotency_key, v_batch);
  return;
end;
$$;

revoke all on function public.preview_bulk_links(uuid, uuid[]),
  public.create_bulk_links(uuid, uuid[], text[], integer, timestamptz, text[], text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.preview_bulk_links(uuid, uuid[]),
  public.create_bulk_links(uuid, uuid[], text[], integer, timestamptz, text[], text, timestamptz)
  to authenticated;
