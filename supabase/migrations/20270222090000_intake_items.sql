-- INTAKE-1 (ADR-082): "Add from a file or message" and the To check list.
--
-- A file, phone photo or pasted message is stored first as a private document (ADR-020 pipeline,
-- unchanged) and then becomes a To check item. Nothing is read here (INTAKE-2 reads text,
-- INTAKE-5/6 add AI reading). Rules:
--  * Same access as documents: can_manage_budget (owner and partner, or an editor holding the
--    budget grant). Editors without it and viewers can neither list nor change items.
--  * One item per document. A replayed create returns the first item (idempotency key, and the
--    document's own uniqueness as a second guard).
--  * The item may name a saved venue or vendor (candidate_id) or the kind of record it will become
--    (new_record_kind); never both. Neither means "decide later".
--  * Dismissing keeps the document in Documents. No status change touches the document.
--  * Pasted text is stored as a text/plain document. Only create_intake_text_intent accepts that
--    type; create_document_intent still accepts PDF and images only, so general uploads are
--    unchanged. From and Subject are kept apart on the item, never written into the file.

-- ---------------------------------------------------------------- documents accept pasted text
alter table public.documents drop constraint documents_mime_check;
alter table public.documents add constraint documents_mime_check
  check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain'));

update storage.buckets
  set allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain']
  where id = 'wedding-documents';

-- candidates already has unique (wedding_id, id): document_links references it.

-- ---------------------------------------------------------------- table
create table public.intake_items (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings (id) on delete cascade,
  document_id uuid not null,
  source text not null check (source in ('file', 'photo', 'paste')),
  status text not null default 'to_check' check (status in ('to_check', 'done', 'dismissed')),
  candidate_id uuid,
  new_record_kind text check (new_record_kind is null or new_record_kind in ('venue', 'vendor')),
  sender text check (sender is null or char_length(sender) between 1 and 200),
  subject text check (subject is null or char_length(subject) between 1 and 200),
  created_by uuid references auth.users (id) on delete set null,
  status_changed_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (wedding_id, id),
  unique (document_id),
  check (candidate_id is null or new_record_kind is null),
  -- From and Subject only describe a pasted message.
  check (source = 'paste' or (sender is null and subject is null)),
  check ((status = 'to_check') = (status_changed_at is null)),
  foreign key (wedding_id, document_id) references public.documents (wedding_id, id) on delete cascade,
  foreign key (wedding_id, candidate_id) references public.candidates (wedding_id, id) on delete set null (candidate_id)
);
create index intake_items_wedding_idx on public.intake_items (wedding_id, status, created_at desc);
create index intake_items_candidate_idx on public.intake_items (candidate_id) where candidate_id is not null;
create trigger intake_items_touch before update on public.intake_items
  for each row execute function app_private.touch_updated_at();

alter table public.intake_items enable row level security;
revoke all on public.intake_items from anon, authenticated;
grant select on public.intake_items to authenticated;
create policy intake_items_select_managers on public.intake_items
  for select to authenticated using (app_private.can_manage_budget(wedding_id));

-- ---------------------------------------------------------------- RPCs
-- The upload intent for a pasted message: a text/plain document, at most 200 KB. Same locks,
-- in-flight and stored caps and idempotency as create_document_intent.
create function public.create_intake_text_intent(
  p_wedding uuid,
  p_title text,
  p_bytes bigint,
  p_idempotency_key text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_title text := btrim(coalesce(p_title, ''));
  v_op text := 'create_intake_text_intent:' || p_wedding::text;
  v_prior uuid;
  v_id uuid := gen_random_uuid();
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  if char_length(v_title) not between 1 and 160
     or p_bytes is null or p_bytes not between 1 and 204800
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then
    raise exception 'invalid document' using errcode = '22023';
  end if;
  v_prior := app_private.idem_claim(v_user, v_op, p_idempotency_key,
    md5(concat_ws('|', v_title, p_bytes::text)));
  if v_prior is not null then
    return v_prior;
  end if;
  if (select count(*) from public.documents
        where wedding_id = p_wedding and scan_status = 'pending' and created_at > now() - interval '1 hour') >= 10
     or (select count(*) from public.documents
           where wedding_id = p_wedding and archived_at is null and scan_status <> 'rejected') >= 500 then
    raise exception 'too many documents' using errcode = '54000';
  end if;
  insert into public.documents (id, wedding_id, kind, title, storage_key, mime, bytes, uploaded_by)
    values (v_id, p_wedding, 'other', v_title, p_wedding::text || '/' || v_id::text, 'text/plain', p_bytes, v_user);
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'document', v_id, 'document.upload_started',
            jsonb_build_object('kind', 'other', 'mime', 'text/plain'), v_wedding.revision);
  perform app_private.idem_done(v_user, v_op, p_idempotency_key, v_id);
  return v_id;
end;
$$;

-- Makes a stored document a To check item, optionally for a saved venue or vendor (also linked to
-- it, so it shows in that record's Files) or for a new one. Repeating with the same key, or for
-- the same document, returns the first item.
create function public.create_intake_item(
  p_wedding uuid,
  p_document uuid,
  p_source text,
  p_idempotency_key text,
  p_candidate uuid default null,
  p_new_record_kind text default null,
  p_sender text default null,
  p_subject text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_doc public.documents%rowtype;
  v_sender text := nullif(btrim(coalesce(p_sender, '')), '');
  v_subject text := nullif(btrim(coalesce(p_subject, '')), '');
  v_op text := 'create_intake_item:' || p_wedding::text;
  v_prior uuid;
  v_id uuid;
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  if p_document is null
     or p_source is null or p_source not in ('file', 'photo', 'paste')
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128
     or (p_new_record_kind is not null and p_new_record_kind not in ('venue', 'vendor'))
     or (p_candidate is not null and p_new_record_kind is not null)
     or char_length(coalesce(v_sender, 'x')) > 200 or char_length(coalesce(v_subject, 'x')) > 200
     or (p_source <> 'paste' and (v_sender is not null or v_subject is not null)) then
    raise exception 'invalid intake item' using errcode = '22023';
  end if;
  v_prior := app_private.idem_claim(v_user, v_op, p_idempotency_key,
    md5(jsonb_build_array(p_document, p_source, p_candidate, p_new_record_kind, v_sender, v_subject)::text));
  if v_prior is not null then
    return v_prior;
  end if;

  select * into v_doc from public.documents where id = p_document and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_doc.archived_at is not null or v_doc.scan_status not in ('unscanned', 'clean')
     or (p_source = 'paste') <> (v_doc.mime = 'text/plain')
     or (p_source = 'photo' and v_doc.mime not like 'image/%') then
    raise exception 'document changed, reload' using errcode = '55000';
  end if;
  if p_candidate is not null and not exists (
    select 1 from public.candidates
    where id = p_candidate and wedding_id = p_wedding and archived_at is null
  ) then
    raise exception 'record not available' using errcode = '22023';
  end if;

  -- A second request for the same document (another key) finds the first item.
  select id into v_id from public.intake_items where document_id = p_document;
  if v_id is null then
    insert into public.intake_items (wedding_id, document_id, source, candidate_id, new_record_kind,
                                     sender, subject, created_by)
      values (p_wedding, p_document, p_source, p_candidate, p_new_record_kind, v_sender, v_subject, v_user)
      returning id into v_id;
    if p_candidate is not null then
      insert into public.document_links (wedding_id, document_id, candidate_id, created_by)
        values (p_wedding, p_document, p_candidate, v_user)
        on conflict do nothing;
    end if;
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'intake_item', v_id, 'intake_item.created',
              jsonb_build_object('source', p_source,
                                 'record', case when p_candidate is not null then 'saved'
                                                when p_new_record_kind is not null then 'new'
                                                else 'later' end),
              v_wedding.revision);
  end if;
  perform app_private.idem_done(v_user, v_op, p_idempotency_key, v_id);
  return v_id;
end;
$$;

-- to_check -> done | dismissed, and back to to_check. Checked against the item's version.
-- Never changes, archives or unlinks the document.
create function public.set_intake_status(
  p_wedding uuid,
  p_item uuid,
  p_expected_version integer,
  p_status text
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_item public.intake_items%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  if p_status is null or p_status not in ('to_check', 'done', 'dismissed') or p_expected_version is null then
    raise exception 'invalid intake item' using errcode = '22023';
  end if;
  select * into v_item from public.intake_items where id = p_item and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_item.status = p_status then
    return v_item.version;
  end if;
  if v_item.version <> p_expected_version then
    raise exception 'intake item changed, reload' using errcode = '55000';
  end if;
  update public.intake_items
    set status = p_status,
        status_changed_at = case when p_status = 'to_check' then null else now() end,
        version = version + 1
    where id = p_item;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'intake_item', p_item, 'intake_item.status_changed',
            jsonb_build_object('from', v_item.status, 'to', p_status), v_wedding.revision);
  return v_item.version + 1;
end;
$$;

revoke all on function public.create_intake_text_intent(uuid, text, bigint, text) from public, anon;
revoke all on function public.create_intake_item(uuid, uuid, text, text, uuid, text, text, text) from public, anon;
revoke all on function public.set_intake_status(uuid, uuid, integer, text) from public, anon;
grant execute on function public.create_intake_text_intent(uuid, text, bigint, text) to authenticated;
grant execute on function public.create_intake_item(uuid, uuid, text, text, uuid, text, text, text) to authenticated;
grant execute on function public.set_intake_status(uuid, uuid, integer, text) to authenticated;
