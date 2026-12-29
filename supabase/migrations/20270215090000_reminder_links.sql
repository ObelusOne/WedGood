-- GC-5 (ADR-076 option A): a reply reminder carries its own link.
--
-- A reminder email gets a separate reply link, made only when the owner approves that email
-- (begin_guest_message_send). The app generates a 256-bit token, sends only its SHA-256 hash here,
-- and puts the raw link into the text it hands to the mail adapter. The raw link is never stored,
-- logged, audited or shown in the review screen; guest_messages.body keeps a placeholder line.
--
-- The link opens the same answers as the original link, through the same functions, throttle and
-- route (so the same noindex and no-referrer rules): rsvp_view / rsvp_submit for one invitation,
-- rsvp_party_view / rsvp_party_submit when the invitation was answered through a household's party
-- link at approval time.
--
-- It stops working when:
--   * it expires (the invitation's or party's expiry at approval; the target's own expiry and
--     revocation are also checked on every lookup, so it never outlives what it opens);
--   * the invitation is revoked, or "New link" rotates the invitation's own link (a rotation means
--     a link leaked, so every link for that invitation goes);
--   * the party link it opens is revoked or rotated;
--   * someone who manages guests stops it (revoke_reminder_link);
--   * the same email is approved again (a stale 'sending' row or a failed attempt): the earlier
--     link is revoked before the new one is made, so a message has at most one working link;
--   * the send did not happen (finish_guest_message_send with any outcome but 'succeeded').
--
-- Reply confirmations never carry a link: approval refuses a link hash for them.

-- ---------------------------------------------------------------- the table
create table public.reminder_links (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings (id) on delete cascade,
  message_id uuid not null,
  invitation_id uuid not null,
  -- Set when the link opens the household's party link instead of the one invitation.
  party_id uuid,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_reason text check (revoked_reason in (
    'stopped', 'invitation_revoked', 'new_link', 'party_revoked', 'party_new_link', 'resent', 'not_sent')),
  created_at timestamptz not null default now(),
  unique (wedding_id, id),
  check ((revoked_at is null) = (revoked_reason is null)),
  foreign key (wedding_id, message_id) references public.guest_messages (wedding_id, id) on delete cascade,
  foreign key (wedding_id, invitation_id) references public.invitations (wedding_id, id) on delete cascade,
  foreign key (wedding_id, party_id) references public.invitation_parties (wedding_id, id) on delete cascade
);
-- At most one working link per email.
create unique index reminder_links_one_live_uq on public.reminder_links (message_id) where revoked_at is null;
create index reminder_links_invitation_idx on public.reminder_links (invitation_id) where revoked_at is null;
create index reminder_links_party_idx on public.reminder_links (party_id)
  where party_id is not null and revoked_at is null;

alter table public.reminder_links enable row level security;
revoke all on public.reminder_links from anon, authenticated;
-- Everything but the hash, to the people who manage guests. No client writes.
grant select (id, wedding_id, message_id, invitation_id, party_id, expires_at, revoked_at, revoked_reason, created_at)
  on public.reminder_links to authenticated;
create policy reminder_links_select_managers on public.reminder_links
  for select to authenticated using (app_private.can_manage_guests(wedding_id));

-- ---------------------------------------------------------------- lookup
-- The working invitation a hash opens: its own link, else a working reminder link for it. Null
-- when neither works. Callers keep the throttle and their own checks.
create function app_private.rsvp_invitation_for(p_token_hash text) returns uuid
language sql stable
set search_path = ''
as $$
  select i.id
    from public.invitations i
   where i.id = coalesce(
           (select x.id from public.invitations x where x.token_hash = p_token_hash),
           (select r.invitation_id from public.reminder_links r
             where r.token_hash = p_token_hash and r.party_id is null
               and r.revoked_at is null and r.expires_at > now()))
     and i.revoked_at is null and i.expires_at > now();
$$;

-- The working party a hash opens: its own link, else a working reminder link for it.
create function app_private.rsvp_party_for(p_token_hash text) returns uuid
language sql stable
set search_path = ''
as $$
  select p.id
    from public.invitation_parties p
   where p.id = coalesce(
           (select x.id from public.invitation_parties x where x.token_hash = p_token_hash),
           (select r.party_id from public.reminder_links r
             where r.token_hash = p_token_hash and r.party_id is not null
               and r.revoked_at is null and r.expires_at > now()))
     and p.revoked_at is null and p.expires_at > now();
$$;
revoke all on function app_private.rsvp_invitation_for(text), app_private.rsvp_party_for(text)
  from public, anon, authenticated;

-- The four public entry points, unchanged except for the lookup. Each submit re-runs the lookup
-- after taking the guests lock, so a link revoked or rotated while it waited is refused.
create or replace function public.rsvp_view(p_token_hash text, p_client text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv uuid;
begin
  perform app_private.rsvp_throttle(p_client, false);
  v_inv := app_private.rsvp_invitation_for(p_token_hash);
  if v_inv is null then
    perform app_private.rsvp_throttle(p_client, true);
    return null;
  end if;
  return app_private.rsvp_projection(v_inv);
end;
$$;

create or replace function public.rsvp_submit(
  p_token_hash text, p_client text, p_expected_version integer, p_responses jsonb,
  p_plus_one jsonb default null, p_form_version uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invitations%rowtype;
  v_id uuid;
  v_res jsonb;
  v_revision integer;
begin
  perform app_private.rsvp_throttle(p_client, false);
  v_id := app_private.rsvp_invitation_for(p_token_hash);
  if v_id is null then
    perform app_private.rsvp_throttle(p_client, true);
    return null;
  end if;
  select * into v_inv from public.invitations where id = v_id;
  perform pg_advisory_xact_lock(hashtextextended('guests:' || v_inv.wedding_id::text, 0));
  select * into v_inv from public.invitations where id = v_id for update;
  if app_private.rsvp_invitation_for(p_token_hash) is distinct from v_id then
    perform app_private.rsvp_throttle(p_client, true);
    return null;
  end if;
  if v_inv.deadline is not null and now() > v_inv.deadline then
    raise exception 'responses closed' using errcode = 'RS410';
  end if;
  if v_inv.version <> p_expected_version then
    raise exception 'version conflict' using errcode = '55000';
  end if;
  v_res := app_private.rsvp_apply_with_form(v_inv.id, p_responses, p_plus_one, null, p_form_version);
  if (v_res ->> 'changed')::boolean then
    update public.weddings set revision = revision + 1 where id = v_inv.wedding_id
      returning revision into v_revision;
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (v_inv.wedding_id, null, 'invitation', v_inv.id, 'rsvp.responded',
              app_private.rsvp_audit_changes(v_res, false), v_revision);
    perform app_private.rsvp_record_submission(
      gen_random_uuid(), v_inv.id, null, p_responses, p_plus_one, v_res, v_revision, p_form_version);
  end if;
  return app_private.rsvp_projection(v_inv.id);
end;
$$;

create or replace function public.rsvp_party_view(p_token_hash text, p_client text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_party uuid;
begin
  perform app_private.rsvp_throttle(p_client, false);
  v_party := app_private.rsvp_party_for(p_token_hash);
  if v_party is null then
    perform app_private.rsvp_throttle(p_client, true);
    return null;
  end if;
  return app_private.rsvp_party_projection(v_party);
end;
$$;

create or replace function public.rsvp_party_submit(p_token_hash text, p_client text, p_replies jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_party public.invitation_parties%rowtype;
  v_pid uuid;
  v_r jsonb;
  v_inv public.invitations%rowtype;
  v_ids uuid[] := '{}';
  v_id uuid;
  v_res jsonb;
  v_changed uuid[] := '{}';
  v_results jsonb := '{}'::jsonb;
  v_revision integer;
  v_send uuid := gen_random_uuid();
  v_form uuid;
begin
  perform app_private.rsvp_throttle(p_client, false);
  v_pid := app_private.rsvp_party_for(p_token_hash);
  if v_pid is null then
    perform app_private.rsvp_throttle(p_client, true);
    return null;
  end if;
  select * into v_party from public.invitation_parties where id = v_pid;
  perform pg_advisory_xact_lock(hashtextextended('guests:' || v_party.wedding_id::text, 0));
  select * into v_party from public.invitation_parties where id = v_pid for update;
  if app_private.rsvp_party_for(p_token_hash) is distinct from v_pid then
    perform app_private.rsvp_throttle(p_client, true);
    return null;
  end if;
  perform 1 from public.invitations
    where party_id = v_pid and wedding_id = v_party.wedding_id and revoked_at is null and expires_at > now()
    order by id for update;

  if p_replies is null or jsonb_typeof(p_replies) <> 'array' or jsonb_array_length(p_replies) not between 1 and 12 then
    raise exception 'invalid response' using errcode = '22023';
  end if;
  for v_r in select * from jsonb_array_elements(p_replies) loop
    if jsonb_typeof(v_r) <> 'object'
       or coalesce(jsonb_typeof(v_r -> 'invitationId'), '') <> 'string'
       or not app_private.is_uuid(v_r ->> 'invitationId')
       or coalesce(jsonb_typeof(v_r -> 'expectedVersion'), '') <> 'number'
       or (v_r ->> 'expectedVersion') !~ '^\d{1,9}$'
       or coalesce(jsonb_typeof(v_r -> 'formVersionId'), 'null') not in ('null', 'string')
       or (jsonb_typeof(v_r -> 'formVersionId') = 'string' and not app_private.is_uuid(v_r ->> 'formVersionId')) then
      raise exception 'invalid response' using errcode = '22023';
    end if;
    v_id := (v_r ->> 'invitationId')::uuid;
    if v_id = any (v_ids) then
      raise exception 'invalid response' using errcode = '22023';
    end if;
    v_ids := v_ids || v_id;
    select * into v_inv from public.invitations
      where id = v_id and party_id = v_pid and wedding_id = v_party.wedding_id
        and revoked_at is null and expires_at > now();
    if not found then
      raise exception 'invalid response' using errcode = '22023';
    end if;
  end loop;
  for v_r in select * from jsonb_array_elements(p_replies) loop
    select * into v_inv from public.invitations where id = (v_r ->> 'invitationId')::uuid;
    if v_inv.deadline is not null and now() > v_inv.deadline then
      raise exception 'responses closed' using errcode = 'RS410';
    end if;
  end loop;
  for v_r in select * from jsonb_array_elements(p_replies) loop
    select * into v_inv from public.invitations where id = (v_r ->> 'invitationId')::uuid;
    if v_inv.version <> (v_r ->> 'expectedVersion')::integer then
      raise exception 'version conflict' using errcode = '55000';
    end if;
  end loop;

  for v_r in select * from jsonb_array_elements(p_replies) loop
    v_id := (v_r ->> 'invitationId')::uuid;
    v_form := nullif(v_r ->> 'formVersionId', '')::uuid;
    v_res := app_private.rsvp_apply_with_form(
      v_id, coalesce(v_r -> 'responses', 'null'::jsonb), v_r -> 'plusOne', v_pid, v_form);
    if (v_res ->> 'changed')::boolean then
      v_changed := v_changed || v_id;
      v_results := v_results || jsonb_build_object(v_id::text, v_res);
    end if;
  end loop;

  if cardinality(v_changed) > 0 then
    update public.weddings set revision = revision + 1 where id = v_party.wedding_id
      returning revision into v_revision;
    foreach v_id in array v_changed loop
      v_res := v_results -> v_id::text;
      insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
        values (v_party.wedding_id, null, 'invitation', v_id, 'rsvp.responded',
                app_private.rsvp_audit_changes(v_res, true), v_revision);
      select r into v_r from jsonb_array_elements(p_replies) r where (r ->> 'invitationId')::uuid = v_id;
      perform app_private.rsvp_record_submission(
        v_send, v_id, v_pid, coalesce(v_r -> 'responses', 'null'::jsonb), v_r -> 'plusOne', v_res,
        v_revision, nullif(v_r ->> 'formVersionId', '')::uuid);
    end loop;
  end if;
  return app_private.rsvp_party_projection(v_pid);
end;
$$;

-- ---------------------------------------------------------------- revocation that follows the original
-- Triggers rather than edits to each function, so every path that revokes or rotates a link
-- (revoke_invitation, reissue_invitation, bulk guest actions, removing a guest, the party
-- functions, and any later one) takes the reminder links with it.
create function app_private.reminder_links_follow_invitation() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.reminder_links
     set revoked_at = now(),
         revoked_reason = case when new.revoked_at is not null then 'invitation_revoked' else 'new_link' end
   where invitation_id = new.id and revoked_at is null;
  return null;
end;
$$;
create trigger invitations_reminder_links
  after update of token_hash, revoked_at on public.invitations
  for each row
  when (old.token_hash is distinct from new.token_hash
        or (old.revoked_at is null and new.revoked_at is not null))
  execute function app_private.reminder_links_follow_invitation();

create function app_private.reminder_links_follow_party() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.reminder_links
     set revoked_at = now(),
         revoked_reason = case when new.revoked_at is not null then 'party_revoked' else 'party_new_link' end
   where party_id = new.id and revoked_at is null;
  return null;
end;
$$;
create trigger invitation_parties_reminder_links
  after update of token_hash, revoked_at on public.invitation_parties
  for each row
  when (old.token_hash is distinct from new.token_hash
        or (old.revoked_at is null and new.revoked_at is not null))
  execute function app_private.reminder_links_follow_party();
revoke all on function app_private.reminder_links_follow_invitation(), app_private.reminder_links_follow_party()
  from public, anon, authenticated;

-- ---------------------------------------------------------------- approve and send (step 1)
-- As before, plus the reminder's link. A reminder must come with p_link_hash (a fresh token's
-- SHA-256, made by the app for this approval); a confirmation must not. Any earlier working link
-- for this email is revoked first ('resent'). The link opens the household's party link when the
-- invitation belongs to a working one, else the invitation, and expires with what it opens.
-- Returns { id, version, to, subject, body, link: null | { id, opens: 'invitation' | 'party' } }.
-- The link id is the idempotency key for a reminder, so approving again sends a fresh email with
-- the new link rather than being folded into the earlier attempt whose link was just revoked.
drop function public.begin_guest_message_send(uuid, uuid, integer);
create function public.begin_guest_message_send(
  p_wedding uuid, p_message uuid, p_expected_version integer, p_link_hash text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_msg public.guest_messages%rowtype;
  v_inv public.invitations%rowtype;
  v_party public.invitation_parties%rowtype;
  v_blocker text;
  v_link uuid;
  v_opens text;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if not app_private.has_role(p_wedding, array['owner']::public.membership_role[]) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('guests:' || p_wedding::text, 0));
  select * into v_wedding from public.weddings where id = p_wedding for share;
  select * into v_msg from public.guest_messages
    where id = p_message and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_msg.version <> p_expected_version
     or not (v_msg.status in ('draft', 'failed')
             or (v_msg.status = 'sending' and v_msg.sending_since < now() - interval '10 minutes')) then
    raise exception 'version conflict' using errcode = '55000';
  end if;
  if (v_msg.kind = 'reply_reminder') <> (p_link_hash is not null)
     or (p_link_hash is not null and p_link_hash !~ '^[0-9a-f]{64}$') then
    raise exception 'invalid link' using errcode = '22023';
  end if;
  v_blocker := app_private.guest_message_blocker(
    p_wedding, v_msg.kind, v_msg.invitation_id, v_msg.guest_id, v_msg.recipient_email, v_msg.state_hash);
  if v_blocker is not null then
    raise exception 'message no longer applies: %', v_blocker using errcode = 'GM409';
  end if;

  if v_msg.kind = 'reply_reminder' then
    update public.reminder_links set revoked_at = now(), revoked_reason = 'resent'
     where message_id = p_message and revoked_at is null;
    select * into v_inv from public.invitations where id = v_msg.invitation_id and wedding_id = p_wedding;
    if v_inv.party_id is not null then
      select * into v_party from public.invitation_parties
        where id = v_inv.party_id and wedding_id = p_wedding and revoked_at is null and expires_at > now();
    end if;
    v_opens := case when v_party.id is not null then 'party' else 'invitation' end;
    insert into public.reminder_links (wedding_id, message_id, invitation_id, party_id, token_hash, expires_at)
      values (p_wedding, p_message, v_inv.id, v_party.id, p_link_hash,
              case when v_party.id is not null then v_party.expires_at else v_inv.expires_at end)
      returning id into v_link;
  end if;

  update public.guest_messages
     set status = 'sending', sending_since = now(), approved_by = v_user, approved_at = now(),
         attempts = attempts + 1, last_error = null, version = version + 1
   where id = p_message
   returning * into v_msg;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'guest_message', p_message, 'guest_message.approved',
            jsonb_build_object('kind', v_msg.kind, 'attempt', v_msg.attempts, 'replyLink', v_opens),
            v_wedding.revision);
  return jsonb_build_object('id', v_msg.id, 'version', v_msg.version, 'to', v_msg.recipient_email,
                            'subject', v_msg.subject, 'body', v_msg.body,
                            'link', case when v_link is null then null
                                         else jsonb_build_object('id', v_link, 'opens', v_opens) end);
end;
$$;

-- ---------------------------------------------------------------- approve and send (step 2)
-- As before, plus: any outcome but 'succeeded' means nothing reached the guest, so the attempt's
-- reply link is revoked ('not_sent').
create or replace function public.finish_guest_message_send(
  p_wedding uuid, p_message uuid, p_version integer, p_outcome text,
  p_provider text default null, p_receipt text default null, p_error text default null
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_msg public.guest_messages%rowtype;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if not app_private.has_role(p_wedding, array['owner']::public.membership_role[]) then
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
$$;

-- ---------------------------------------------------------------- stop one reminder's link
-- Anyone who manages guests may stop the working link a reminder email carried; the original
-- invitation link keeps working. Errors: 28000, 42501, 55000 (no working link for that email).
create function public.revoke_reminder_link(p_wedding uuid, p_message uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_link uuid;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  update public.reminder_links set revoked_at = now(), revoked_reason = 'stopped'
   where message_id = p_message and wedding_id = p_wedding and revoked_at is null
   returning id into v_link;
  if v_link is null then
    raise exception 'no working link' using errcode = '55000';
  end if;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'guest_message', p_message, 'reminder_link.revoked', '{}'::jsonb,
            v_wedding.revision);
end;
$$;

revoke all on function public.begin_guest_message_send(uuid, uuid, integer, text),
  public.revoke_reminder_link(uuid, uuid)
  from public, anon;
grant execute on function public.begin_guest_message_send(uuid, uuid, integer, text),
  public.revoke_reminder_link(uuid, uuid)
  to authenticated;
