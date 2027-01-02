-- INTAKE-2 (ADR-082): intake accepts Word, Excel, CSV and plain text files, and the server's
-- readers store each document's text.
--
-- Rules:
--  * The new types are for "Add from a file or message" only. create_document_intent still accepts
--    PDF and images; create_intake_file_intent accepts DOCX, XLSX, CSV and plain text, after the
--    server has checked the bytes (signature, zip container, macros, encryption, uncompressed size)
--    and read them.
--  * document_texts has the document's own access (can_manage_budget). Only the server writes it,
--    with the service role, through save_document_texts, and only for the checksum the document
--    was stored with: text can't be attached to a different file or edited by a client.
--  * Text is data. Nothing here evaluates spreadsheet formulas (the readers keep cached values) and
--    the text is never rendered as HTML. Each part is capped; a capped part says so.
--  * Saving again replaces the document's parts in one transaction (a newer reader version).

-- ---------------------------------------------------------------- documents accept office files
alter table public.documents drop constraint documents_mime_check;
alter table public.documents add constraint documents_mime_check
  check (mime in (
    'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain', 'text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ));

update storage.buckets
  set allowed_mime_types = array[
    'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain', 'text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
  where id = 'wedding-documents';

-- ---------------------------------------------------------------- the upload intent for office and text files
create function public.create_intake_file_intent(
  p_wedding uuid,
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
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_title text := btrim(coalesce(p_title, ''));
  v_name text := nullif(btrim(coalesce(p_original_name, '')), '');
  v_op text := 'create_intake_file_intent:' || p_wedding::text;
  v_prior uuid;
  v_id uuid := gen_random_uuid();
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  if char_length(v_title) not between 1 and 160
     or p_mime is null or p_mime not in (
       'text/plain', 'text/csv',
       'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
       'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
     or p_bytes is null or p_bytes not between 1 and 10485760
     or char_length(coalesce(v_name, 'x')) > 200
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then
    raise exception 'invalid document' using errcode = '22023';
  end if;
  v_prior := app_private.idem_claim(v_user, v_op, p_idempotency_key,
    md5(concat_ws('|', v_title, p_mime, p_bytes::text, coalesce(v_name, ''))));
  if v_prior is not null then
    return v_prior;
  end if;
  if (select count(*) from public.documents
        where wedding_id = p_wedding and scan_status = 'pending' and created_at > now() - interval '1 hour') >= 10
     or (select count(*) from public.documents
           where wedding_id = p_wedding and archived_at is null and scan_status <> 'rejected') >= 500 then
    raise exception 'too many documents' using errcode = '54000';
  end if;
  insert into public.documents (id, wedding_id, kind, title, storage_key, mime, bytes, original_name, uploaded_by)
    values (v_id, p_wedding, 'other', v_title, p_wedding::text || '/' || v_id::text, p_mime, p_bytes, v_name, v_user);
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'document', v_id, 'document.upload_started',
            jsonb_build_object('kind', 'other', 'mime', p_mime), v_wedding.revision);
  perform app_private.idem_done(v_user, v_op, p_idempotency_key, v_id);
  return v_id;
end;
$$;

-- A pasted message is the only text document a 'paste' item may have; a 'file' item may now be
-- any stored type, including an uploaded .txt (INTAKE-1 required files to be non-text).
create or replace function public.create_intake_item(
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
     or (p_source = 'paste' and v_doc.mime <> 'text/plain')
     or (p_source = 'photo' and v_doc.mime not like 'image/%') then
    raise exception 'document changed, reload' using errcode = '55000';
  end if;
  if p_candidate is not null and not exists (
    select 1 from public.candidates
    where id = p_candidate and wedding_id = p_wedding and archived_at is null
  ) then
    raise exception 'record not available' using errcode = '22023';
  end if;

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

-- ---------------------------------------------------------------- text
create table public.document_texts (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null,
  document_id uuid not null,
  position integer not null check (position between 1 and 2000),
  kind text not null check (kind in ('page', 'paragraph', 'table', 'sheet', 'field', 'message', 'image')),
  label text not null check (char_length(label) between 1 and 200),
  body text not null check (char_length(body) <= 60000),
  -- Sheets and tables: rows of cells, each {"r": "B3", "v": "text"}; the body is the same text.
  cells jsonb check (cells is null or (jsonb_typeof(cells) = 'array' and pg_column_size(cells) <= 1048576)),
  image_only boolean not null default false,
  truncated boolean not null default false,
  reader text not null check (reader in ('pdf', 'docx', 'xlsx', 'csv', 'text', 'message', 'image')),
  reader_version text not null check (reader_version ~ '^[0-9]+$'),
  source_checksum text not null check (source_checksum ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  unique (document_id, position),
  check ((kind in ('sheet', 'table')) or cells is null),
  foreign key (wedding_id, document_id) references public.documents (wedding_id, id) on delete cascade
);
create index document_texts_wedding_idx on public.document_texts (wedding_id, document_id);

alter table public.document_texts enable row level security;
revoke all on public.document_texts from anon, authenticated;
grant select on public.document_texts to authenticated;
create policy document_texts_select_managers on public.document_texts
  for select to authenticated using (app_private.can_manage_budget(wedding_id));

-- Server only (service role), after the server read the bytes it stored. p_parts is an array of
-- {kind, label, body, cells?, image_only?, truncated?} in order. Replaces any earlier reading.
create function public.save_document_texts(
  p_document uuid,
  p_checksum text,
  p_reader text,
  p_reader_version text,
  p_parts jsonb
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_count integer;
  v_part jsonb;
  v_position integer := 0;
begin
  select * into v_doc from public.documents where id = p_document for update;
  if not found or v_doc.scan_status not in ('unscanned', 'clean') or v_doc.archived_at is not null then
    raise exception 'document not available' using errcode = '55000';
  end if;
  if p_checksum is null or p_checksum is distinct from v_doc.checksum then
    raise exception 'document changed' using errcode = '55000';
  end if;
  if p_parts is null or jsonb_typeof(p_parts) <> 'array' then
    raise exception 'invalid text' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_parts);
  if v_count not between 1 and 2000 then
    raise exception 'invalid text' using errcode = '22023';
  end if;
  delete from public.document_texts where document_id = p_document;
  for v_part in select value from jsonb_array_elements(p_parts) loop
    v_position := v_position + 1;
    -- jsonb_typeof of a missing key is null, so each check is coalesced to fail closed.
    if jsonb_typeof(v_part) <> 'object'
       or coalesce(jsonb_typeof(v_part -> 'body'), '') <> 'string'
       or coalesce(jsonb_typeof(v_part -> 'label'), '') <> 'string'
       or coalesce(jsonb_typeof(v_part -> 'kind'), '') <> 'string' then
      raise exception 'invalid text' using errcode = '22023';
    end if;
    -- Table checks (kinds, lengths, cells only on sheets and tables) refuse anything else.
    insert into public.document_texts (wedding_id, document_id, position, kind, label, body, cells,
                                       image_only, truncated, reader, reader_version, source_checksum)
      values (v_doc.wedding_id, p_document, v_position, v_part ->> 'kind', v_part ->> 'label',
              v_part ->> 'body', nullif(v_part -> 'cells', 'null'::jsonb),
              coalesce((v_part ->> 'image_only')::boolean, false),
              coalesce((v_part ->> 'truncated')::boolean, false),
              p_reader, p_reader_version, p_checksum);
  end loop;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    select v_doc.wedding_id, v_doc.uploaded_by, 'document', v_doc.id, 'document.text_read',
           jsonb_build_object('reader', p_reader, 'reader_version', p_reader_version, 'parts', v_count),
           w.revision
    from public.weddings w where w.id = v_doc.wedding_id;
  return v_count;
end;
$$;

revoke all on function public.create_intake_file_intent(uuid, text, text, bigint, text, text) from public, anon;
grant execute on function public.create_intake_file_intent(uuid, text, text, bigint, text, text) to authenticated;
revoke all on function public.save_document_texts(uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.save_document_texts(uuid, text, text, text, jsonb) to service_role;
