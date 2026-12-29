-- INV-3 (ADR-078): send prepared invitations by email. The couple reviews the recipients and the
-- email, then the owner or partner approves once for exactly the reviewed list. Each email carries
-- a link of its own, made at that moment: the app makes a 256-bit token per email and sends only its
-- SHA-256 digest here, stored in reminder_links (the GC-5 per-email links, which the RSVP lookups
-- already open), so the raw link exists only in the text handed to the mail adapter. The invitation
-- keeps no token of its own (token_hash stays null) but is stamped issued_at, so its guests move from
-- Not sent yet to Waiting. Messages use the existing outbox (guest_messages) with the new kind
-- 'invitation', one per address, finished through finish_guest_message_send. A send that fails
-- stops its link, and an invitation none of whose emails went out is not sent again (issued_at
-- cleared), so it is offered for another try. Anything that changed since the review is skipped
-- with its reason and never added.

alter table public.guest_messages drop constraint guest_messages_kind_check;
alter table public.guest_messages add constraint guest_messages_kind_check
  check (kind in ('rsvp_confirmation', 'reply_reminder', 'invitation'));

-- The confirmation and reminder approval path (begin_guest_message_send) must never take an
-- invitation email: those are sent only through begin_invitation_sends, which makes their links.
create or replace function app_private.guest_message_blocker(p_wedding uuid, p_kind text, p_invitation uuid, p_guest uuid, p_email text, p_state text)
 returns text
 language plpgsql
 stable
 set search_path to ''
as $function$
declare
  v_inv public.invitations%rowtype;
  v_member public.invitation_members%rowtype;
  v_guest public.guests%rowtype;
begin
  if p_kind is null or p_kind not in ('rsvp_confirmation', 'reply_reminder') then
    return 'kind';
  end if;
  select * into v_inv from public.invitations where id = p_invitation and wedding_id = p_wedding;
  if not found or v_inv.revoked_at is not null then
    return 'invitation';
  end if;
  select * into v_member from public.invitation_members
    where invitation_id = p_invitation and guest_id = p_guest and active;
  if not found then
    return 'member';
  end if;
  select * into v_guest from public.guests where id = p_guest and wedding_id = p_wedding;
  if not found or v_guest.archived_at is not null then
    return 'guest';
  end if;
  if v_guest.email is null or (p_email is not null and v_guest.email <> p_email) then
    return 'email';
  end if;
  if app_private.guest_message_state(p_invitation) <> p_state then
    return 'changed';
  end if;
  if p_kind = 'reply_reminder' then
    if v_member.rsvp_status <> 'pending' then
      return 'replied';
    end if;
    if v_inv.expires_at <= now() or (v_inv.deadline is not null and v_inv.deadline <= now()) then
      return 'closed';
    end if;
  elsif p_kind = 'rsvp_confirmation' then
    if not exists (select 1 from public.rsvp_submissions where invitation_id = p_invitation) then
      return 'no_reply';
    end if;
  end if;
  return null;
end;
$function$;

/**
 * Begins sending the reviewed invitations. p_items: 1 to 200 objects
 *   {kind: 'event'|'party', id, version, messages: [{guest, invitation, email, subject, body, state, hash}]}
 * one per invitation (an all-events invitation is its party), each with 1 to 12 emails: the guest,
 * the invitation of the unit that guest is on (for the outbox row), their address as the app read it,
 * the text with its one link placeholder, the reply fingerprint and a fresh token digest.
 * Owner or partner only. Each unit is checked under the guests lock and either begun whole or
 * skipped with a reason; nothing outside the list is touched. Returns per unit its status and, when
 * begun, each email's id, version, address and link.
 */
create or replace function public.begin_invitation_sends(
  p_wedding uuid,
  p_items jsonb,
  p_idempotency_key text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_prior uuid;
  v_batch uuid := gen_random_uuid();
  v_item jsonb;
  v_msg jsonb;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_unit_version integer;
  v_revoked timestamptz;
  v_token text;
  v_issued timestamptz;
  v_expires timestamptz;
  v_party uuid;
  v_reason text;
  v_inv public.invitations%rowtype;
  v_guest public.guests%rowtype;
  v_existing public.guest_messages%rowtype;
  v_message uuid;
  v_message_version integer;
  v_link uuid;
  v_dedupe text;
  v_out jsonb := '[]'::jsonb;
  v_begun jsonb;
  v_units integer := 0;
  v_emails integer := 0;
  v_skipped integer := 0;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if not app_private.has_role(p_wedding, array['owner', 'partner']::public.membership_role[]) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('guests:' || p_wedding::text, 0));
  select * into v_wedding from public.weddings where id = p_wedding for share;
  if not found then raise exception 'not permitted' using errcode = '42501'; end if;

  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128
     or p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) not between 1 and 200 then
    raise exception 'invalid send' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) is distinct from 'object'
       or (v_item ->> 'kind') is distinct from 'event' and (v_item ->> 'kind') is distinct from 'party'
       or coalesce(v_item ->> 'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(v_item -> 'version') is distinct from 'number'
       or (v_item ->> 'version') !~ '^[0-9]{1,9}$'
       or jsonb_typeof(v_item -> 'messages') is distinct from 'array'
       or jsonb_array_length(v_item -> 'messages') not between 1 and 12 then
      raise exception 'invalid send' using errcode = '22023';
    end if;
    for v_msg in select * from jsonb_array_elements(v_item -> 'messages') loop
      if jsonb_typeof(v_msg) is distinct from 'object'
         or coalesce(v_msg ->> 'guest', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or coalesce(v_msg ->> 'invitation', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or coalesce(v_msg ->> 'email', '') = ''
         or char_length(coalesce(v_msg ->> 'subject', '')) not between 1 and 200
         or coalesce(v_msg ->> 'subject', '') ~ '[[:cntrl:]]'
         or char_length(coalesce(v_msg ->> 'body', '')) not between 1 and 5000
         -- Exactly one whole line is the link's place; the link itself is never stored.
         or (select count(*) from regexp_split_to_table(v_msg ->> 'body', E'\n') l
              where l = '[Your reply link]') <> 1
         or coalesce(v_msg ->> 'state', '') !~ '^[0-9a-f]{64}$'
         or coalesce(v_msg ->> 'hash', '') !~ '^[0-9a-f]{64}$' then
        raise exception 'invalid send' using errcode = '22023';
      end if;
    end loop;
  end loop;
  if (select count(distinct (x ->> 'kind') || ':' || (x ->> 'id')) from jsonb_array_elements(p_items) x)
       <> jsonb_array_length(p_items)
     or (select count(distinct m ->> 'hash') from jsonb_array_elements(p_items) x,
              jsonb_array_elements(x -> 'messages') m)
       <> (select count(*) from jsonb_array_elements(p_items) x, jsonb_array_elements(x -> 'messages') m)
     or exists (select 1 from jsonb_array_elements(p_items) x
                 where (select count(distinct m ->> 'guest') from jsonb_array_elements(x -> 'messages') m)
                       <> jsonb_array_length(x -> 'messages')) then
    raise exception 'invalid send' using errcode = '22023';
  end if;

  -- The request is which invitations at which versions to whom, with what text; not the digests,
  -- which a retry makes afresh. A replay sends nothing again and shows nothing new.
  v_prior := app_private.idem_claim(v_user, 'begin_invitation_sends:' || p_wedding::text,
    p_idempotency_key,
    md5((select string_agg((x ->> 'kind') || ':' || (x ->> 'id') || ':' || (x ->> 'version') || '|' ||
                             (select string_agg((m ->> 'guest') || ':' || (m ->> 'email') || ':' ||
                                                md5((m ->> 'subject') || (m ->> 'body')),
                                                ',' order by m ->> 'guest')
                                from jsonb_array_elements(x -> 'messages') m),
                           ';' order by x ->> 'kind', x ->> 'id')
           from jsonb_array_elements(p_items) x)));
  if v_prior is not null then
    return jsonb_build_object('replayed', true, 'items', '[]'::jsonb);
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_kind := v_item ->> 'kind';
    v_id := (v_item ->> 'id')::uuid;
    v_version := (v_item ->> 'version')::integer;
    v_reason := null;
    v_party := null;

    if v_kind = 'event' then
      select * into v_inv from public.invitations where id = v_id and wedding_id = p_wedding for update;
      if not found then raise exception 'not permitted' using errcode = '42501'; end if;
      if v_inv.party_id is not null then raise exception 'invalid send' using errcode = '22023'; end if;
      v_unit_version := v_inv.version; v_revoked := v_inv.revoked_at; v_token := v_inv.token_hash;
      v_issued := v_inv.issued_at; v_expires := v_inv.expires_at;
    else
      select id, version, revoked_at, token_hash, issued_at, expires_at
        into v_party, v_unit_version, v_revoked, v_token, v_issued, v_expires
        from public.invitation_parties where id = v_id and wedding_id = p_wedding for update;
      if not found then raise exception 'not permitted' using errcode = '42501'; end if;
    end if;

    -- The unit must be as reviewed, open, and never given a link of its own (shared by hand).
    if v_unit_version <> v_version or v_revoked is not null or v_expires <= now()
       or v_token is not null then
      v_reason := 'changed';
    elsif exists (select 1 from public.guest_messages g
                   where g.wedding_id = p_wedding and g.kind = 'invitation'
                     and g.dedupe_key like 'invite:' || v_kind || ':' || v_id::text || ':%'
                     and g.status = 'sending' and g.sending_since >= now() - interval '10 minutes') then
      v_reason := 'sending';
    elsif v_issued is not null
          and not exists (select 1 from public.guest_messages g
                           where g.wedding_id = p_wedding and g.kind = 'invitation'
                             and g.dedupe_key like 'invite:' || v_kind || ':' || v_id::text || ':%') then
      -- Sent some other way (a link was made and later replaced): not this flow's to send.
      v_reason := 'changed';
    end if;

    if v_reason is null then
      for v_msg in select * from jsonb_array_elements(v_item -> 'messages') loop
        select * into v_inv from public.invitations
         where id = (v_msg ->> 'invitation')::uuid and wedding_id = p_wedding;
        if not found or (v_kind = 'event' and v_inv.id <> v_id)
           or (v_kind = 'party' and v_inv.party_id is distinct from v_id) then
          raise exception 'invalid send' using errcode = '22023';
        end if;
        if v_inv.revoked_at is not null
           or not exists (select 1 from public.invitation_members m
                           where m.invitation_id = v_inv.id and m.guest_id = (v_msg ->> 'guest')::uuid
                             and m.active)
           or app_private.guest_message_state(v_inv.id) <> (v_msg ->> 'state') then
          v_reason := 'changed';
          exit;
        end if;
        select * into v_guest from public.guests
         where id = (v_msg ->> 'guest')::uuid and wedding_id = p_wedding;
        if not found or v_guest.archived_at is not null then
          v_reason := 'changed';
          exit;
        end if;
        if v_guest.email is null or lower(btrim(v_guest.email)) <> (v_msg ->> 'email') then
          v_reason := 'email';
          exit;
        end if;
        select * into v_existing from public.guest_messages
         where wedding_id = p_wedding
           and dedupe_key = 'invite:' || v_kind || ':' || v_id::text || ':' || (v_msg ->> 'guest');
        if found and v_existing.status = 'sent' then
          v_reason := 'changed';
          exit;
        end if;
      end loop;
    end if;

    if v_reason is not null then
      v_skipped := v_skipped + 1;
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'kind', v_kind, 'id', v_id, 'status', 'skipped', 'reason', v_reason));
      continue;
    end if;

    -- Sent now: its guests are no longer Not sent yet. No token of its own is stored.
    if v_kind = 'event' then
      update public.invitations set issued_at = coalesce(issued_at, now()), version = version + 1
       where id = v_id;
    else
      update public.invitation_parties set issued_at = coalesce(issued_at, now()), version = version + 1
       where id = v_id;
      update public.invitations set issued_at = coalesce(issued_at, now()), version = version + 1
       where party_id = v_id and wedding_id = p_wedding and revoked_at is null;
    end if;

    v_begun := '[]'::jsonb;
    for v_msg in select * from jsonb_array_elements(v_item -> 'messages') loop
      select * into v_inv from public.invitations where id = (v_msg ->> 'invitation')::uuid;
      v_dedupe := 'invite:' || v_kind || ':' || v_id::text || ':' || (v_msg ->> 'guest');
      select * into v_existing from public.guest_messages
       where wedding_id = p_wedding and dedupe_key = v_dedupe for update;
      if found then
        -- Another try after it didn't go out: its earlier link already stopped.
        update public.reminder_links set revoked_at = now(), revoked_reason = 'resent'
         where message_id = v_existing.id and revoked_at is null;
        update public.guest_messages
           set event_id = v_inv.event_id, invitation_id = v_inv.id,
               recipient_email = v_msg ->> 'email', subject = v_msg ->> 'subject',
               body = v_msg ->> 'body', state_hash = v_msg ->> 'state', status = 'sending',
               sending_since = now(), approved_by = v_user, approved_at = now(),
               attempts = attempts + 1, last_error = null, cancelled_at = null,
               version = version + 1
         where id = v_existing.id
         returning id, version into v_message, v_message_version;
      else
        insert into public.guest_messages (wedding_id, event_id, invitation_id, guest_id, kind,
            dedupe_key, recipient_email, subject, body, state_hash, status, attempts, created_by,
            approved_by, approved_at, sending_since)
          values (p_wedding, v_inv.event_id, v_inv.id, (v_msg ->> 'guest')::uuid, 'invitation',
                  v_dedupe, v_msg ->> 'email', v_msg ->> 'subject', v_msg ->> 'body',
                  v_msg ->> 'state', 'sending', 1, v_user, v_user, now(), now())
          returning id, version into v_message, v_message_version;
      end if;
      insert into public.reminder_links (wedding_id, message_id, invitation_id, party_id, token_hash,
          expires_at)
        values (p_wedding, v_message, v_inv.id, v_party, v_msg ->> 'hash', v_expires)
        returning id into v_link;
      v_begun := v_begun || jsonb_build_array(jsonb_build_object(
        'id', v_message, 'version', v_message_version, 'guest', v_msg ->> 'guest',
        'to', v_msg ->> 'email', 'link', v_link,
        'opens', case when v_party is null then 'invitation' else 'party' end));
      v_emails := v_emails + 1;
    end loop;
    v_units := v_units + 1;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'kind', v_kind, 'id', v_id, 'status', 'begun', 'messages', v_begun));
  end loop;

  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'invitation_batch', v_batch, 'invitation.send_approved',
            jsonb_build_object('invitations', v_units, 'emails', v_emails, 'skipped', v_skipped),
            v_wedding.revision);
  perform app_private.idem_done(v_user, 'begin_invitation_sends:' || p_wedding::text,
    p_idempotency_key, v_batch);
  return jsonb_build_object('replayed', false, 'items', v_out);
end;
$$;

revoke all on function public.begin_invitation_sends(uuid, jsonb, text) from public, anon;
grant execute on function public.begin_invitation_sends(uuid, jsonb, text) to authenticated;

-- Finishing: unchanged for confirmations and reminders (owner only). An invitation email may be
-- finished by the owner or partner who could approve it. When one doesn't go out and none of its
-- invitation's emails did, the invitation is Not sent yet again, so it is offered for another try.
create or replace function public.finish_guest_message_send(p_wedding uuid, p_message uuid, p_version integer, p_outcome text, p_provider text default null::text, p_receipt text default null::text, p_error text default null::text)
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_msg public.guest_messages%rowtype;
  v_unit_kind text;
  v_unit uuid;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if not app_private.has_role(p_wedding, array['owner', 'partner']::public.membership_role[]) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if p_outcome not in ('succeeded', 'failed', 'rate_limited', 'unconfigured')
     or (p_outcome = 'succeeded' and (nullif(btrim(p_provider), '') is null or nullif(btrim(p_receipt), '') is null)) then
    raise exception 'invalid outcome' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('guests:' || p_wedding::text, 0));
  select * into v_wedding from public.weddings where id = p_wedding for share;
  select * into v_msg from public.guest_messages
    where id = p_message and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  -- A partner finishes only invitation emails; confirmations and reminders stay the owner's.
  if v_msg.kind <> 'invitation'
     and not app_private.has_role(p_wedding, array['owner']::public.membership_role[]) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_msg.status <> 'sending' or v_msg.version <> p_version then
    raise exception 'version conflict' using errcode = '55000';
  end if;
  if p_outcome = 'succeeded' then
    update public.guest_messages
       set status = 'sent', sending_since = null, sent_at = now(), provider = left(btrim(p_provider), 40),
           provider_receipt = left(btrim(p_receipt), 200), version = version + 1
     where id = p_message returning * into v_msg;
  else
    update public.reminder_links set revoked_at = now(), revoked_reason = 'not_sent'
     where message_id = p_message and revoked_at is null;
    if p_outcome = 'unconfigured' then
      update public.guest_messages
         set status = 'draft', sending_since = null, approved_by = null, approved_at = null,
             version = version + 1
       where id = p_message returning * into v_msg;
    else
      update public.guest_messages
         set status = 'failed', sending_since = null,
             last_error = left(coalesce(nullif(btrim(p_error), ''), p_outcome), 300),
             provider = left(nullif(btrim(p_provider), ''), 40), version = version + 1
       where id = p_message returning * into v_msg;
    end if;
    if v_msg.kind = 'invitation' then
      v_unit_kind := split_part(v_msg.dedupe_key, ':', 2);
      v_unit := split_part(v_msg.dedupe_key, ':', 3)::uuid;
      if not exists (select 1 from public.guest_messages g
                      where g.wedding_id = p_wedding and g.kind = 'invitation'
                        and g.dedupe_key like 'invite:' || v_unit_kind || ':' || v_unit::text || ':%'
                        and g.status in ('sent', 'sending')) then
        if v_unit_kind = 'party' then
          update public.invitation_parties set issued_at = null, version = version + 1
           where id = v_unit and wedding_id = p_wedding and token_hash is null;
          update public.invitations set issued_at = null, version = version + 1
           where party_id = v_unit and wedding_id = p_wedding and token_hash is null
             and delivery_status = 'not_sent';
        else
          update public.invitations set issued_at = null, version = version + 1
           where id = v_unit and wedding_id = p_wedding and token_hash is null
             and delivery_status = 'not_sent';
        end if;
      end if;
    end if;
  end if;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'guest_message', p_message,
            case p_outcome when 'succeeded' then 'guest_message.sent'
                           when 'unconfigured' then 'guest_message.not_sent'
                           else 'guest_message.failed' end,
            jsonb_build_object('kind', v_msg.kind, 'outcome', p_outcome, 'provider', v_msg.provider),
            v_wedding.revision);
  return v_msg.version;
end;
$function$;
