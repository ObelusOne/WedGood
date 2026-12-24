-- Follow-up to 20270206090000_seat_any_guest.sql (ADR-070). A guest removing a plus-one they added
-- used to rely on the decline to release the plus-one's seat. A decline now keeps the seat, so ending
-- the membership releases it, as revoking, archiving and removing from an event already do.

create or replace function app_private.rsvp_apply_invitation(
  p_invitation uuid, p_responses jsonb, p_plus_one jsonb, p_party uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invitations%rowtype;
  v_r jsonb;
  v_seen uuid[] := '{}';
  v_member uuid;
  v_meal uuid;
  v_changed boolean := false;
  v_name text;
  v_guest uuid;
  v_plus boolean := false;
  v_accepted integer := 0;
  v_declined integer := 0;
  v_details integer := 0;
  v_removed integer := 0;
  v_remove boolean;
  v_used integer;
begin
  select * into v_inv from public.invitations where id = p_invitation;
  if not found then
    raise exception 'invalid response' using errcode = '22023';
  end if;
  if p_responses is null or jsonb_typeof(p_responses) <> 'array' or jsonb_array_length(p_responses) > 13
     or coalesce(jsonb_typeof(p_plus_one), 'null') not in ('null', 'object')
     or (jsonb_array_length(p_responses) = 0 and coalesce(jsonb_typeof(p_plus_one), 'null') = 'null') then
    raise exception 'invalid response' using errcode = '22023';
  end if;

  for v_r in select * from jsonb_array_elements(p_responses) loop
    if jsonb_typeof(v_r) <> 'object'
       or coalesce(jsonb_typeof(v_r -> 'memberId'), '') <> 'string'
       or not app_private.is_uuid(v_r ->> 'memberId')
       or coalesce(jsonb_typeof(v_r -> 'status'), '') <> 'string'
       or coalesce(jsonb_typeof(v_r -> 'mealOptionId'), 'null') not in ('null', 'string')
       or (jsonb_typeof(v_r -> 'mealOptionId') = 'string' and not app_private.is_uuid(v_r ->> 'mealOptionId'))
       or coalesce(jsonb_typeof(v_r -> 'remove'), 'null') not in ('null', 'boolean') then
      raise exception 'invalid response' using errcode = '22023';
    end if;
    v_member := (v_r ->> 'memberId')::uuid;
    v_meal := nullif(v_r ->> 'mealOptionId', '')::uuid;
    v_remove := coalesce((v_r ->> 'remove')::boolean, false);
    if v_member = any (v_seen) then
      raise exception 'invalid response' using errcode = '22023';
    end if;
    v_seen := v_seen || v_member;
    -- Only this invitation's own active members may be answered; anything else is a forged id.
    if not exists (select 1 from public.invitation_members
                    where id = v_member and invitation_id = v_inv.id and active) then
      raise exception 'invalid response' using errcode = '22023';
    end if;
    -- A removal is a decline of someone the guest added. The couple's own invitees cannot be removed.
    if v_remove and (v_r ->> 'status' <> 'declined'
                     or not exists (select 1 from public.invitation_members
                                     where id = v_member and is_plus_one)) then
      raise exception 'invalid response' using errcode = '22023';
    end if;
    if app_private.apply_member_response(v_member, v_r ->> 'status', v_meal, false) then
      v_changed := true;
      if v_r ->> 'status' = 'accepted' then v_accepted := v_accepted + 1; else v_declined := v_declined + 1; end if;
    end if;
    if v_r ->> 'status' = 'accepted' and app_private.rsvp_save_details(v_member, v_r) then
      v_changed := true;
      v_details := v_details + 1;
    end if;
    if v_remove then
      update public.invitation_members set active = false where id = v_member
        returning guest_id into v_guest;
      -- A decline no longer releases a seat (ADR-070), so leaving the invitation must.
      perform app_private.seating_on_member_change(v_inv.event_id, v_guest, null);
      update public.invitations set plus_ones_used = greatest(plus_ones_used - 1, 0) where id = v_inv.id;
      -- The guest record goes with them, unless this person is still answering for another event.
      if not exists (select 1 from public.invitation_members where guest_id = v_guest and active) then
        update public.guests set archived_at = now()
          where id = v_guest and wedding_id = v_inv.wedding_id and archived_at is null;
      end if;
      v_removed := v_removed + 1;
      v_changed := true;
    end if;
  end loop;

  if jsonb_typeof(p_plus_one) = 'object' then
    if coalesce(jsonb_typeof(p_plus_one -> 'name'), '') <> 'string'
       or coalesce(jsonb_typeof(p_plus_one -> 'mealOptionId'), 'null') not in ('null', 'string')
       or (jsonb_typeof(p_plus_one -> 'mealOptionId') = 'string'
           and not app_private.is_uuid(p_plus_one ->> 'mealOptionId')) then
      raise exception 'invalid response' using errcode = '22023';
    end if;
    v_name := regexp_replace(btrim(p_plus_one ->> 'name'), '\s+', ' ', 'g');
    if char_length(v_name) not between 1 and 120 then
      raise exception 'invalid response' using errcode = '22023';
    end if;
    v_meal := nullif(p_plus_one ->> 'mealOptionId', '')::uuid;
    -- A repeat of the same plus-one request finds the guest it already created.
    select im.id into v_member from public.invitation_members im
      join public.guests g on g.id = im.guest_id
      where im.invitation_id = v_inv.id and im.is_plus_one and im.active and lower(g.full_name) = lower(v_name);
    if v_member is null then
      -- Read again: a removal earlier in this send has just freed a place.
      select plus_ones_used into v_used from public.invitations where id = v_inv.id;
      if v_used >= v_inv.plus_one_quota
         or (select count(*) from public.invitation_members
              where invitation_id = v_inv.id and is_plus_one) >= 10 then
        raise exception 'plus-one quota used' using errcode = 'RS422';
      end if;
      v_guest := null;
      if p_party is not null then
        -- The same person named for another event of this party (still an active plus-one there).
        select im.guest_id into v_guest from public.invitation_members im
          join public.invitations i2 on i2.id = im.invitation_id
          join public.guests g on g.id = im.guest_id and g.wedding_id = im.wedding_id
          where i2.party_id = p_party and i2.id <> v_inv.id and i2.revoked_at is null
            and im.is_plus_one and im.active and g.archived_at is null
            and lower(g.full_name) = lower(v_name)
            and not exists (select 1 from public.invitation_members x
                             where x.event_id = v_inv.event_id and x.guest_id = im.guest_id and x.active)
          order by im.created_at, im.id
          limit 1;
      end if;
      if v_guest is null then
        if (select count(*) from public.guests where wedding_id = v_inv.wedding_id and archived_at is null) + 1 > 2000 then
          raise exception 'too many guests' using errcode = '54000';
        end if;
        insert into public.guests (wedding_id, household_id, full_name, tags)
          values (v_inv.wedding_id, v_inv.household_id, v_name, array['plus-one'])
          returning id into v_guest;
      end if;
      -- The same person may have been removed from this event earlier in a party: bring that row back.
      select im.id into v_member from public.invitation_members im
        where im.invitation_id = v_inv.id and im.guest_id = v_guest and not im.active;
      if v_member is not null then
        update public.invitation_members
          set active = true, rsvp_status = 'pending', meal_option_id = null, responded_at = null
          where id = v_member;
      else
        insert into public.invitation_members (wedding_id, invitation_id, event_id, guest_id, is_plus_one)
          values (v_inv.wedding_id, v_inv.id, v_inv.event_id, v_guest, true)
          returning id into v_member;
      end if;
      update public.invitations set plus_ones_used = plus_ones_used + 1 where id = v_inv.id;
      v_plus := true;
      v_changed := true;
    end if;
    if app_private.apply_member_response(v_member, 'accepted', v_meal, false) then
      v_changed := true;
      v_accepted := v_accepted + 1;
    end if;
    if app_private.rsvp_save_details(v_member, p_plus_one) then
      v_changed := true;
      v_details := v_details + 1;
    end if;
  end if;

  if v_changed then
    update public.invitations set version = version + 1, last_responded_at = now() where id = v_inv.id;
  end if;
  return jsonb_build_object('changed', v_changed, 'accepted', v_accepted, 'declined', v_declined,
                            'plusOneAdded', v_plus, 'details', v_details, 'removed', v_removed);
end;
$$;
revoke all on function app_private.rsvp_apply_invitation(uuid, jsonb, jsonb, uuid)
  from public, anon, authenticated;
