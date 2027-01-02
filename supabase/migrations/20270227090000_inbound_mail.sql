-- INTAKE-8 (ADR-082): forward by email.
--
-- Each wedding can have one forwarding address at a time. Mail sent to it by a member, from the
-- email they sign in with and passing the provider's sender authentication, becomes To check items
-- through the same document pipeline as an upload (ADR-020, INTAKE-1, INTAKE-2). Rules:
--  * The address is random (128 bits), readable by those who manage documents (can_manage_budget,
--    as for To check) and replaceable by them. A replaced address stops working at once.
--  * Only the service role receives mail, after the server has checked the webhook signature and
--    the sender authentication. The member is found here, from a confirmed auth email with
--    documents access in that wedding; anything else is refused and only counted (day, reason,
--    wedding when the address was known). Refused mail is never stored.
--  * One message per wedding and Message-ID (hashed): a replay returns the first result. A
--    message left half received by a failure is finished by the retry.
--  * Documents are created by the existing intents, run as the member inside the same
--    transaction (act_as_inbound_member), so the type, size, rate and storage caps, idempotency
--    and audit are the ones uploads use. Items are inserted here with source 'email';
--    create_intake_item still refuses that source, so a member can't make a fake forwarded item.

-- ---------------------------------------------------------------- addresses
create table public.inbound_mail_addresses (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings (id) on delete cascade,
  local_part text not null unique check (local_part ~ '^w[0-9a-f]{32}$'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  replaced_at timestamptz,
  unique (wedding_id, id)
);
create unique index inbound_mail_addresses_one_active
  on public.inbound_mail_addresses (wedding_id) where replaced_at is null;

alter table public.inbound_mail_addresses enable row level security;
revoke all on public.inbound_mail_addresses from anon, authenticated;
grant select on public.inbound_mail_addresses to authenticated;
create policy inbound_mail_addresses_select_managers on public.inbound_mail_addresses
  for select to authenticated using (app_private.can_manage_budget(wedding_id));

-- ---------------------------------------------------------------- messages received
create table public.inbound_mail_messages (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings (id) on delete cascade,
  address_id uuid not null,
  message_key text not null check (message_key ~ '^[0-9a-f]{64}$'),
  actor_id uuid references auth.users (id) on delete set null,
  status text not null default 'receiving' check (status in ('receiving', 'done')),
  items integer not null default 0 check (items between 0 and 20),
  -- Attachments not kept: [{name, reason}], names already cleaned by the server.
  skipped jsonb not null default '[]'::jsonb
    check (jsonb_typeof(skipped) = 'array' and jsonb_array_length(skipped) <= 50),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (wedding_id, message_key),
  unique (wedding_id, id),
  check ((status = 'done') = (finished_at is not null)),
  foreign key (wedding_id, address_id) references public.inbound_mail_addresses (wedding_id, id)
    on delete cascade
);
create index inbound_mail_messages_day_idx on public.inbound_mail_messages (wedding_id, created_at);

alter table public.inbound_mail_messages enable row level security;
revoke all on public.inbound_mail_messages from anon, authenticated;
grant select on public.inbound_mail_messages to authenticated;
create policy inbound_mail_messages_select_managers on public.inbound_mail_messages
  for select to authenticated using (app_private.can_manage_budget(wedding_id));

-- ---------------------------------------------------------------- refusals, counted only
create table public.inbound_mail_refusals (
  day date not null,
  -- Null when the address matched no wedding.
  wedding_id uuid references public.weddings (id) on delete cascade,
  reason text not null check (reason in (
    'unknown_address', 'replaced_address', 'sender_not_member', 'sender_not_authenticated',
    'over_limit', 'unreadable', 'nothing_kept')),
  count integer not null default 0 check (count >= 0)
);
create unique index inbound_mail_refusals_key on public.inbound_mail_refusals
  (day, coalesce(wedding_id, '00000000-0000-0000-0000-000000000000'::uuid), reason);

alter table public.inbound_mail_refusals enable row level security;
revoke all on public.inbound_mail_refusals from anon, authenticated;
grant select on public.inbound_mail_refusals to authenticated;
create policy inbound_mail_refusals_select_managers on public.inbound_mail_refusals
  for select to authenticated
  using (wedding_id is not null and app_private.can_manage_budget(wedding_id));

-- ---------------------------------------------------------------- To check items from mail
alter table public.intake_items drop constraint intake_items_source_check;
alter table public.intake_items add constraint intake_items_source_check
  check (source in ('file', 'photo', 'paste', 'email'));
alter table public.intake_items drop constraint intake_items_check1;
alter table public.intake_items add constraint intake_items_sender_subject_check
  check (source in ('paste', 'email') or (sender is null and subject is null));
alter table public.intake_items add column inbound_message_id uuid;
alter table public.intake_items add constraint intake_items_inbound_message_fk
  foreign key (wedding_id, inbound_message_id)
  references public.inbound_mail_messages (wedding_id, id) on delete set null (inbound_message_id);
alter table public.intake_items add constraint intake_items_inbound_source_check
  check (inbound_message_id is null or source = 'email');

-- ---------------------------------------------------------------- helpers
-- A member who may forward to this wedding: active, with documents access (owner, partner, or an
-- editor holding the budget grant), with a confirmed email and an account in good standing.
create function app_private.inbound_member_ok(p_wedding uuid, p_user uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    join auth.users u on u.id = m.user_id
    where m.wedding_id = p_wedding and m.user_id = p_user and m.status = 'active'
      and (m.role in ('owner', 'partner') or (m.role = 'editor' and m.permissions ->> 'budget' = 'true'))
      and u.email_confirmed_at is not null
      and u.deleted_at is null
      and coalesce(u.is_anonymous, false) = false
      and (u.banned_until is null or u.banned_until < now())
  );
$$;
revoke all on function app_private.inbound_member_ok(uuid, uuid) from public, anon, authenticated;

-- Runs the rest of this transaction as the member, so the existing intents apply their own
-- checks to them. Only reachable from the service-role functions below, after inbound_member_ok.
create function app_private.act_as_inbound_member(p_user uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end;
$$;
revoke all on function app_private.act_as_inbound_member(uuid) from public, anon, authenticated;

create function app_private.count_inbound_refusal(p_wedding uuid, p_reason text) returns void
language sql security definer
set search_path = ''
as $$
  insert into public.inbound_mail_refusals as r (day, wedding_id, reason, count)
    values ((now() at time zone 'utc')::date, p_wedding, p_reason, 1)
    on conflict (day, coalesce(wedding_id, '00000000-0000-0000-0000-000000000000'::uuid), reason)
    do update set count = r.count + 1;
$$;
revoke all on function app_private.count_inbound_refusal(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- RPCs for members
-- Creates the wedding's forwarding address, or replaces the current one. p_current names the
-- address being replaced; null means "create one if there is none" and returns the current one
-- otherwise, so a double click never makes two. Replacing an address that was already replaced
-- is refused (reload). The old address stops working at once.
create function public.replace_inbound_address(p_wedding uuid, p_current uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_active public.inbound_mail_addresses%rowtype;
  v_id uuid;
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  perform pg_advisory_xact_lock(hashtextextended('inbound:' || p_wedding::text, 0));
  select * into v_active from public.inbound_mail_addresses
    where wedding_id = p_wedding and replaced_at is null for update;
  if p_current is null then
    if found then
      return v_active.id;
    end if;
  elsif not found or v_active.id <> p_current then
    raise exception 'address changed, reload' using errcode = '55000';
  else
    update public.inbound_mail_addresses set replaced_at = now() where id = v_active.id;
  end if;
  insert into public.inbound_mail_addresses (wedding_id, local_part, created_by)
    values (p_wedding, 'w' || encode(extensions.gen_random_bytes(16), 'hex'), v_user)
    returning id into v_id;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'inbound_mail_address', v_id,
            case when p_current is null then 'inbound_mail_address.created'
                 else 'inbound_mail_address.replaced' end,
            '{}'::jsonb, v_wedding.revision);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- RPCs for the server (service role)
-- A refusal found by the server before the member check: a recipient that isn't one of our
-- addresses, sender authentication that failed, or a message that couldn't be read. Counted for
-- the address's wedding when the address exists, else without one. Nothing else is kept. (A
-- message over the size cap is refused before its signature can be checked, so it isn't counted.)
create function public.count_inbound_refusal(p_local_part text, p_reason text) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wedding uuid;
begin
  if p_reason is null or p_reason not in ('unknown_address', 'sender_not_authenticated', 'unreadable') then
    raise exception 'invalid refusal' using errcode = '22023';
  end if;
  select wedding_id into v_wedding from public.inbound_mail_addresses
    where local_part = lower(coalesce(p_local_part, ''));
  perform app_private.count_inbound_refusal(v_wedding, p_reason);
end;
$$;

-- Finds the wedding and the member for a signed, authenticated message and claims its
-- Message-ID. Returns {outcome: refused, reason} (counted), {outcome: duplicate, items} for a
-- message already received, or {outcome: accepted, message, wedding, actor}.
create function public.begin_inbound_mail(
  p_local_part text,
  p_sender_email text,
  p_message_key text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_address public.inbound_mail_addresses%rowtype;
  v_user uuid;
  v_message public.inbound_mail_messages%rowtype;
begin
  if p_message_key is null or p_message_key !~ '^[0-9a-f]{64}$'
     or p_sender_email is null or char_length(p_sender_email) not between 3 and 320 then
    raise exception 'invalid message' using errcode = '22023';
  end if;
  select * into v_address from public.inbound_mail_addresses
    where local_part = lower(coalesce(p_local_part, ''));
  if not found then
    perform app_private.count_inbound_refusal(null, 'unknown_address');
    return jsonb_build_object('outcome', 'refused', 'reason', 'unknown_address');
  end if;
  if v_address.replaced_at is not null then
    perform app_private.count_inbound_refusal(v_address.wedding_id, 'replaced_address');
    return jsonb_build_object('outcome', 'refused', 'reason', 'replaced_address');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('inbound:' || v_address.wedding_id::text, 0));

  select u.id into v_user from auth.users u
    where lower(u.email) = lower(btrim(p_sender_email))
      and app_private.inbound_member_ok(v_address.wedding_id, u.id);
  if v_user is null then
    perform app_private.count_inbound_refusal(v_address.wedding_id, 'sender_not_member');
    return jsonb_build_object('outcome', 'refused', 'reason', 'sender_not_member');
  end if;

  select * into v_message from public.inbound_mail_messages
    where wedding_id = v_address.wedding_id and message_key = p_message_key for update;
  if found then
    if v_message.status = 'done' then
      return jsonb_build_object('outcome', 'duplicate', 'message', v_message.id,
        'wedding', v_message.wedding_id,
        'items', coalesce((select jsonb_agg(id order by created_at) from public.intake_items
                           where inbound_message_id = v_message.id), '[]'::jsonb));
    end if;
    -- A retry after a failure part-way: carry on as the member who first sent it.
    return jsonb_build_object('outcome', 'accepted', 'message', v_message.id,
      'wedding', v_message.wedding_id, 'actor', v_message.actor_id);
  end if;

  if (select count(*) from public.inbound_mail_messages
        where wedding_id = v_address.wedding_id
          and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc') >= 50 then
    perform app_private.count_inbound_refusal(v_address.wedding_id, 'over_limit');
    return jsonb_build_object('outcome', 'refused', 'reason', 'over_limit');
  end if;

  insert into public.inbound_mail_messages (wedding_id, address_id, message_key, actor_id)
    values (v_address.wedding_id, v_address.id, p_message_key, v_user)
    returning * into v_message;
  return jsonb_build_object('outcome', 'accepted', 'message', v_message.id,
    'wedding', v_message.wedding_id, 'actor', v_user);
end;
$$;

-- The upload intent for one part of a message, created as the member by the same intents uploads
-- use: PDF and images through create_document_intent, Word, Excel, CSV and text through
-- create_intake_file_intent.
create function public.inbound_document_intent(
  p_message uuid,
  p_title text,
  p_mime text,
  p_bytes bigint,
  p_idempotency_key text,
  p_original_name text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message public.inbound_mail_messages%rowtype;
begin
  select * into v_message from public.inbound_mail_messages where id = p_message;
  if not found or v_message.status <> 'receiving' or v_message.actor_id is null
     or not app_private.inbound_member_ok(v_message.wedding_id, v_message.actor_id) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform app_private.act_as_inbound_member(v_message.actor_id);
  if p_mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') then
    return public.create_document_intent(v_message.wedding_id, 'other', p_title, p_mime, p_bytes,
                                         p_original_name, p_idempotency_key);
  end if;
  return public.create_intake_file_intent(v_message.wedding_id, p_title, p_mime, p_bytes,
                                          p_idempotency_key, p_original_name);
end;
$$;

-- Makes the stored parts To check items (source 'email'), linked to the matched record when there
-- is one, and closes the message. Documents must be this member's, stored since the message began
-- and finished. Repeating it returns the items already made.
create function public.finish_inbound_mail(
  p_message uuid,
  p_documents uuid[],
  p_candidate uuid default null,
  p_sender text default null,
  p_subject text default null,
  p_skipped jsonb default '[]'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message public.inbound_mail_messages%rowtype;
  v_revision bigint;
  v_sender text := nullif(btrim(coalesce(p_sender, '')), '');
  v_subject text := nullif(btrim(coalesce(p_subject, '')), '');
  v_candidate uuid;
  v_doc uuid;
  v_item uuid;
  v_items jsonb := '[]'::jsonb;
begin
  select * into v_message from public.inbound_mail_messages where id = p_message for update;
  if not found or v_message.actor_id is null then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_message.status = 'done' then
    return jsonb_build_object('items', coalesce((select jsonb_agg(id order by created_at)
      from public.intake_items where inbound_message_id = p_message), '[]'::jsonb));
  end if;
  if not app_private.inbound_member_ok(v_message.wedding_id, v_message.actor_id) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if p_documents is null or cardinality(p_documents) > 11
     or char_length(coalesce(v_sender, 'x')) > 200 or char_length(coalesce(v_subject, 'x')) > 200
     or p_skipped is null or jsonb_typeof(p_skipped) <> 'array' or jsonb_array_length(p_skipped) > 50
     or exists (
       select 1 from jsonb_array_elements(p_skipped) s
       where jsonb_typeof(s) <> 'object'
          or char_length(coalesce(s ->> 'name', '')) not between 1 and 120
          or coalesce(s ->> 'reason', '') not in ('type', 'unreadable', 'too_large', 'too_many', 'empty')
          or (select count(*) from jsonb_object_keys(s)) <> 2) then
    raise exception 'invalid message' using errcode = '22023';
  end if;
  select revision into v_revision from public.weddings where id = v_message.wedding_id for share;
  select id into v_candidate from public.candidates
    where id = p_candidate and wedding_id = v_message.wedding_id and archived_at is null;

  foreach v_doc in array p_documents loop
    if not exists (
      select 1 from public.documents d
      where d.id = v_doc and d.wedding_id = v_message.wedding_id
        and d.uploaded_by = v_message.actor_id
        and d.created_at >= v_message.created_at
        and d.archived_at is null and d.scan_status in ('unscanned', 'clean')
    ) then
      raise exception 'document changed, reload' using errcode = '55000';
    end if;
    v_item := null;
    insert into public.intake_items (wedding_id, document_id, source, candidate_id, sender, subject,
                                     created_by, inbound_message_id)
      values (v_message.wedding_id, v_doc, 'email', v_candidate, v_sender, v_subject,
              v_message.actor_id, p_message)
      on conflict (document_id) do nothing
      returning id into v_item;
    if v_item is not null then
      v_items := v_items || to_jsonb(v_item);
      if v_candidate is not null then
        insert into public.document_links (wedding_id, document_id, candidate_id, created_by)
          values (v_message.wedding_id, v_doc, v_candidate, v_message.actor_id)
          on conflict do nothing;
      end if;
    end if;
  end loop;

  update public.inbound_mail_messages
    set status = 'done', finished_at = now(), items = jsonb_array_length(v_items), skipped = p_skipped
    where id = p_message;
  if jsonb_array_length(v_items) = 0 then
    perform app_private.count_inbound_refusal(v_message.wedding_id, 'nothing_kept');
  end if;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (v_message.wedding_id, v_message.actor_id, 'inbound_mail', p_message, 'inbound_mail.received',
            jsonb_build_object('items', jsonb_array_length(v_items),
                               'skipped', jsonb_array_length(p_skipped),
                               'record', case when v_candidate is null then 'later' else 'saved' end),
            v_revision);
  return jsonb_build_object('items', v_items);
end;
$$;

revoke all on function public.replace_inbound_address(uuid, uuid) from public, anon;
grant execute on function public.replace_inbound_address(uuid, uuid) to authenticated;

revoke all on function public.count_inbound_refusal(text, text) from public, anon, authenticated;
revoke all on function public.begin_inbound_mail(text, text, text) from public, anon, authenticated;
revoke all on function public.inbound_document_intent(uuid, text, text, bigint, text, text) from public, anon, authenticated;
revoke all on function public.finish_inbound_mail(uuid, uuid[], uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.count_inbound_refusal(text, text) to service_role;
grant execute on function public.begin_inbound_mail(text, text, text) to service_role;
grant execute on function public.inbound_document_intent(uuid, text, text, bigint, text, text) to service_role;
grant execute on function public.finish_inbound_mail(uuid, uuid[], uuid, text, text, jsonb) to service_role;
