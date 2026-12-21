-- RF-03D (D4) links for the people the couple ticks from everyone not yet invited.
--
-- Rules:
--  * One call creates, for every household (or guest on their own) the couple ticked, one
--    invitation per chosen event, and, when more than one event is chosen, one link for all events
--    (UX-06). All or nothing, under the same guests lock as the other invitation writes.
--  * The call names the households it should cover (`p_keys`, as the preview lists them). It
--    never works out "everyone else": a household added after the couple checked the list is not
--    given a link nobody reviewed. Every named key must still be eligible when the call runs, or
--    the whole call is refused with 40001 and nothing is written. The planner stays the only thing
--    that decides who is eligible; the browser only narrows its answer.
--  * Existing links are never replaced or topped up. A household that already has an invitation
--    to any chosen event is left out ("has_link", or "revoked_before" when every such link was
--    revoked); so is a household whose guests were all invited one by one. A household of more than
--    12 people to invite is left out ("too_large"), as `create_invitations` would refuse it.
--  * One planning function decides who gets what, so the preview and the create call cannot
--    disagree. The browser never decides.
--  * The app generates the tokens and sends only their SHA-256 hashes, as it does for every other
--    link. The database never sees a raw token. The app sends a pool of hashes; the call uses them
--    in a fixed order and returns, per household, which position (counting from 1, as Postgres
--    arrays do) holds the link to show. A pool
--    that turns out too small (the guest list changed since the preview) is refused with 40001
--    and nothing is written.
--  * A replayed key returns the same households without any link position: the raw links are not
--    recoverable (as for `create_invitations` and `create_party_link`).
--  * At most 200 households per call; tick the rest and run it again.

-- ---------------------------------------------------------------- planning
create function app_private.bulk_link_plan(p_wedding uuid, p_event_ids uuid[])
returns table (
  g_key text,
  g_household uuid,
  g_label text,
  g_status text,
  g_guest_ids uuid[],
  g_guest_names text[],
  g_plus_one boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with people as (
    select g.id, g.full_name, g.household_id,
           -- Named by a guest as their plus-one (not chosen by the couple), here or at another event.
           ('plus-one' = any (g.tags)
            or exists (select 1 from public.invitation_members m
                        where m.guest_id = g.id and m.wedding_id = p_wedding and m.is_plus_one)) as plus,
           exists (select 1 from public.invitation_members m
                    where m.guest_id = g.id and m.wedding_id = p_wedding
                      and m.event_id = any (p_event_ids)) as ever,
           exists (select 1 from public.invitation_members m
                    where m.guest_id = g.id and m.wedding_id = p_wedding
                      and m.event_id = any (p_event_ids) and m.active) as live
      from public.guests g
     where g.wedding_id = p_wedding and g.archived_at is null
  ),
  homes as (
    select h.id, h.name,
           exists (select 1 from public.invitations i
                    where i.wedding_id = p_wedding and i.household_id = h.id
                      and i.event_id = any (p_event_ids) and i.revoked_at is null) as live_link,
           exists (select 1 from public.invitations i
                    where i.wedding_id = p_wedding and i.household_id = h.id
                      and i.event_id = any (p_event_ids)) as any_link
      from public.households h
     where h.wedding_id = p_wedding and h.archived_at is null
  )
  select 'h:' || h.id::text, h.id, h.name,
         case
           when h.live_link then 'has_link'
           when h.any_link then 'revoked_before'
           when count(*) filter (where not p.ever) = 0 then 'has_link'
           when count(*) filter (where not p.ever) > 12 then 'too_large'
           else 'new'
         end,
         coalesce(array_agg(p.id order by p.full_name, p.id) filter (where not p.ever), '{}'),
         coalesce(array_agg(p.full_name order by p.full_name, p.id) filter (where not p.ever), '{}'),
         coalesce(bool_or(p.plus) filter (where not p.ever), false)
    from homes h
    join people p on p.household_id = h.id
   group by h.id, h.name, h.live_link, h.any_link
  union all
  select 'g:' || p.id::text, null::uuid, p.full_name,
         case when not p.ever then 'new' when p.live then 'has_link' else 'revoked_before' end,
         case when not p.ever then array[p.id] else '{}'::uuid[] end,
         case when not p.ever then array[p.full_name] else '{}'::text[] end,
         p.plus and not p.ever
    from people p
   where p.household_id is null
  order by 3, 1;
$$;
revoke all on function app_private.bulk_link_plan(uuid, uuid[]) from public, anon, authenticated;

-- The chosen events must be 1 to 12 distinct events of this wedding.
create function app_private.assert_bulk_events(p_wedding uuid, p_event_ids uuid[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_event_ids is null or coalesce(cardinality(p_event_ids), 0) not between 1 and 12
     or exists (select 1 from unnest(p_event_ids) x where x is null)
     or (select count(distinct x) from unnest(p_event_ids) x) <> cardinality(p_event_ids) then
    raise exception 'invalid links' using errcode = '22023';
  end if;
  if (select count(*) from public.events where wedding_id = p_wedding and id = any (p_event_ids))
     <> cardinality(p_event_ids) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
end;
$$;
revoke all on function app_private.assert_bulk_events(uuid, uuid[]) from public, anon, authenticated;

-- ---------------------------------------------------------------- preview (read only)
create function public.preview_bulk_links(p_wedding uuid, p_event_ids uuid[])
returns table (o_key text, o_household_id uuid, o_label text, o_status text, o_guests integer,
               o_plus_one boolean)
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
    select p.g_key, p.g_household, p.g_label, p.g_status, cardinality(p.g_guest_ids), p.g_plus_one
      from app_private.bulk_link_plan(p_wedding, p_event_ids) p;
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
  o_guest_names text[],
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
  v_need integer;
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
             coalesce((select array_agg(g.full_name order by g.full_name, g.id)
                         from public.invitation_members m
                         join public.guests g on g.id = m.guest_id and g.wedding_id = m.wedding_id
                        where m.invitation_id = (array_agg(i.id order by i.created_at, i.id))[1]), '{}'),
             array_agg(i.event_id order by i.created_at, i.id),
             null::integer,
             true
        from public.invitations i
       where i.batch_id = v_prior and i.wedding_id = p_wedding
       group by coalesce(i.party_id::text, i.id::text)
       order by min(i.label), min(i.created_at), min(i.id::text);
    return;
  end if;

  -- Every ticked household must still be eligible. One that is not (it got a link meanwhile, was
  -- archived, grew past 12 people) means the list the couple checked is out of date.
  select count(*) into v_groups from app_private.bulk_link_plan(p_wedding, p_event_ids) p
   where p.g_status = 'new' and p.g_key = any (p_keys);
  if v_groups <> cardinality(p_keys) then
    raise exception 'guest list changed' using errcode = '40001';
  end if;
  v_need := v_groups * (v_events + case when v_events >= 2 then 1 else 0 end);
  if cardinality(p_token_hashes) < v_need then
    raise exception 'guest list changed' using errcode = '40001';
  end if;

  for v_row in
    select * from app_private.bulk_link_plan(p_wedding, p_event_ids) p
     where p.g_status = 'new' and p.g_key = any (p_keys) order by p.g_label, p.g_key
  loop
    v_inv_ids := '{}';
    foreach v_ev in array p_event_ids loop
      v_idx := v_idx + 1;
      insert into public.invitations (wedding_id, event_id, household_id, batch_id, label, token_hash,
          plus_one_quota, deadline, expires_at, created_by)
        values (p_wedding, v_ev, v_row.g_household, v_batch, left(v_row.g_label, 120),
                p_token_hashes[v_idx], p_plus_one_quota, p_deadline, p_expires_at, v_user)
        returning id into v_inv;
      insert into public.invitation_members (wedding_id, invitation_id, event_id, guest_id)
        select p_wedding, v_inv, v_ev, x from unnest(v_row.g_guest_ids) x;
      v_inv_ids := v_inv_ids || v_inv;
    end loop;
    o_key := v_row.g_key;
    o_household_id := v_row.g_household;
    o_label := left(v_row.g_label, 120);
    o_guest_names := v_row.g_guest_names;
    o_event_ids := p_event_ids;
    o_replayed := false;
    if v_events >= 2 then
      v_idx := v_idx + 1;
      insert into public.invitation_parties (wedding_id, household_id, label, token_hash, expires_at, created_by)
        values (p_wedding, v_row.g_household, left(v_row.g_label, 120), p_token_hashes[v_idx],
                p_expires_at, v_user)
        returning id into v_party;
      update public.invitations set party_id = v_party where id = any (v_inv_ids);
      o_kind := 'party';
      o_hash_position := v_idx;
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
                               'invitations', v_links * v_events,
                               'allEventLinks', case when v_events >= 2 then v_links else 0 end),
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
