-- ADR-075 (EVT-1): each event keeps its own guest list, apart from invitation links.
--
-- event_guests says who the couple means to invite to an event. Being on it creates, sends and
-- counts nothing: replies, seats, meals, check-in, shuttles, the guest website and RSVP links keep
-- reading invitation_members only. The two stay in step:
--   * Everyone with an active invitation to an event is on its guest list. A trigger on
--     invitation_members adds them whenever a membership becomes active, from every path
--     (create_invitations, bulk and party links, a plus-one added through an RSVP). Existing
--     active memberships are added below.
--   * Revoking a link keeps named guests on the list, with no link. A plus-one's place lasts only
--     while their invitation is live (the RSVP added them through it), so the trigger takes a
--     plus-one off when their membership ends.
--   * remove_event_guest takes the guest off the event, so it now takes them off its list too.
--   * set_event_guests changes the list for guests without a link. Taking off someone who has an
--     active invitation to the event is refused (55006): that goes through remove_event_guest and
--     its preview of seats, meals and shared links.
-- Archived guests stay on a list and count nowhere, as on draft lists (ADR-073).

create table public.event_guests (
  wedding_id uuid not null,
  event_id uuid not null,
  guest_id uuid not null,
  added_at timestamptz not null default now(),
  primary key (event_id, guest_id),
  foreign key (wedding_id, event_id) references public.events (wedding_id, id) on delete cascade,
  foreign key (wedding_id, guest_id) references public.guests (wedding_id, id) on delete cascade
);
create index event_guests_guest_idx on public.event_guests (guest_id);
create index event_guests_wedding_idx on public.event_guests (wedding_id);

alter table public.event_guests enable row level security;
revoke all on public.event_guests from anon, authenticated;
grant select on public.event_guests to authenticated;
-- An event's guest list names guests, so it follows the guest list's readers.
create policy event_guests_select_managers on public.event_guests
  for select to authenticated using (app_private.can_manage_guests(wedding_id));

-- Keeps every active invitation member on the event's guest list, and takes a plus-one off when
-- their membership ends. Runs inside whichever function wrote the membership, so it is atomic
-- with it.
create function app_private.event_guests_follow_members() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.active and (tg_op = 'INSERT' or not old.active) then
    insert into public.event_guests (wedding_id, event_id, guest_id)
      values (new.wedding_id, new.event_id, new.guest_id)
      on conflict do nothing;
  elsif tg_op = 'UPDATE' and old.active and not new.active and new.is_plus_one then
    delete from public.event_guests
      where event_id = new.event_id and guest_id = new.guest_id
        and not exists (
          select 1 from public.invitation_members m
           where m.event_id = new.event_id and m.guest_id = new.guest_id and m.active
             and m.id <> new.id);
  end if;
  return null;
end;
$$;
revoke all on function app_private.event_guests_follow_members() from public, anon, authenticated;
create trigger invitation_members_event_guests
  after insert or update of active on public.invitation_members
  for each row execute function app_private.event_guests_follow_members();

insert into public.event_guests (wedding_id, event_id, guest_id)
  select distinct m.wedding_id, m.event_id, m.guest_id
    from public.invitation_members m
   where m.active
  on conflict do nothing;

-- Puts guests on an event's guest list and takes guests off it, for guests without a link. Set
-- changes, so a retry changes nothing; no version. Every id must be this wedding's guest
-- (42501); a guest added must still be on the wedding (55000) unless already on the list; a guest
-- taken off must not have an active invitation to this event (55006). Up to 2,000 ids each way;
-- an id may not be in both. Audited by count on the event.
create function public.set_event_guests(
  p_wedding uuid,
  p_event uuid,
  p_add uuid[],
  p_remove uuid[]
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_add uuid[] := coalesce(p_add, '{}');
  v_remove uuid[] := coalesce(p_remove, '{}');
  v_added integer;
  v_removed integer;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  if not exists (select 1 from public.events where id = p_event and wedding_id = p_wedding) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if cardinality(v_add) > 2000 or cardinality(v_remove) > 2000
     or array_position(v_add, null) is not null or array_position(v_remove, null) is not null
     or v_add && v_remove then
    raise exception 'invalid event guests' using errcode = '22023';
  end if;
  if (select count(distinct id) from public.guests
       where wedding_id = p_wedding and id = any (v_add || v_remove))
     <> (select count(distinct x) from unnest(v_add || v_remove) x) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if exists (select 1 from public.guests g
              where g.wedding_id = p_wedding and g.id = any (v_add) and g.archived_at is not null
                and not exists (select 1 from public.event_guests e
                                 where e.event_id = p_event and e.guest_id = g.id)) then
    raise exception 'guest changed, reload' using errcode = '55000';
  end if;
  if exists (select 1 from public.invitation_members m
              where m.event_id = p_event and m.guest_id = any (v_remove) and m.active) then
    raise exception 'remove a guest with an invitation from the event instead' using errcode = '55006';
  end if;

  insert into public.event_guests (wedding_id, event_id, guest_id)
    select p_wedding, p_event, x from (select distinct unnest(v_add) as x) a
    on conflict do nothing;
  get diagnostics v_added = row_count;
  delete from public.event_guests where event_id = p_event and guest_id = any (v_remove);
  get diagnostics v_removed = row_count;

  if v_added + v_removed > 0 then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'event', p_event, 'event_guests.changed',
              jsonb_build_object('added', v_added, 'removed', v_removed), v_wedding.revision);
  end if;
  return jsonb_build_object('added', v_added, 'removed', v_removed);
end;
$$;
revoke all on function public.set_event_guests(uuid, uuid, uuid[], uuid[]) from public, anon;
grant execute on function public.set_event_guests(uuid, uuid, uuid[], uuid[]) to authenticated;

-- remove_event_guest, as in 20270108130000_event_invitation_labels.sql, now also taking the guest
-- off the event's guest list (two added lines).
CREATE OR REPLACE FUNCTION public.remove_event_guest(p_wedding uuid, p_event uuid, p_member uuid, p_invitation_version integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_member public.invitation_members%rowtype;
  v_inv public.invitations%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  select * into v_member from public.invitation_members
    where wedding_id = p_wedding and event_id = p_event and id = p_member;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  select * into v_inv from public.invitations
    where wedding_id = p_wedding and event_id = p_event and id = v_member.invitation_id for update;
  if not v_member.active or v_inv.revoked_at is not null
     or v_inv.version is distinct from p_invitation_version then
    raise exception 'invitation changed, reload' using errcode = '55000';
  end if;

  -- Membership in a live multi-event link shares one audience across its events.
  if exists (
    select 1 from public.invitation_parties p where p.id = v_inv.party_id
      and p.wedding_id = p_wedding and p.revoked_at is null and p.expires_at > now()
  ) then
    raise exception 'revoke the shared link before editing its guest list' using errcode = '55006';
  end if;

  if not v_member.is_plus_one and not exists (
    select 1 from public.invitation_members m where m.invitation_id = v_inv.id
      and m.id <> p_member and m.active and not m.is_plus_one
  ) then
    -- Never leave an invitation with only guest-added plus-ones and no named invitee.
    perform public.revoke_invitation(p_wedding, v_inv.id, p_invitation_version);
    -- Removed from the event, not just their link (ADR-075); their plus-ones left with the link.
    delete from public.event_guests where event_id = p_event and guest_id = v_member.guest_id;
    return;
  end if;

  perform app_private.seating_on_member_change(p_event, v_member.guest_id, null);
  update public.invitation_members set active = false, version = version + 1 where id = p_member;
  -- Removed from the event, so off its guest list too (ADR-075).
  delete from public.event_guests where event_id = p_event and guest_id = v_member.guest_id;
  update public.invitations set
    label = case when v_inv.household_id is not null then v_inv.label else (
      select g.full_name from public.invitation_members m
      join public.guests g on g.id = m.guest_id and g.wedding_id = m.wedding_id
      where m.invitation_id = v_inv.id and m.active and not m.is_plus_one
      order by g.full_name, g.id limit 1
    ) end,
    plus_ones_used = greatest(0, plus_ones_used - (case when v_member.is_plus_one then 1 else 0 end)),
    version = version + 1 where id = v_inv.id;
  update public.weddings set revision = revision + 1 where id = p_wedding;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, revision)
    values (p_wedding, v_actor, 'invitation_member', p_member, 'invitation.member_removed',
            v_wedding.revision + 1);
end;
$function$;
