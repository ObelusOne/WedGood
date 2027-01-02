-- Good to know (ADR-082 amendment, owner decisions on the "New look" prototype).
--
-- A short list per venue or vendor of rules and limits that aren't about who provides a need: a
-- curfew, a music cutoff, a décor limit, a requirement such as a vendor meal. Who provides what stays
-- in candidate_inclusions (a need's status, items and note); a quote's price terms stay on the quote.
-- Shown at the foot of the record's What's included tab.
--
--  * Member-readable, like What's included. Written only through the functions below, by members who
--    manage vendors, with the record row locked; a removed record takes its list with it.
--  * A line from a file keeps the file it came from (document_id, cleared if the document is deleted,
--    leaving the line) and the file's words (evidence). Manual lines have neither.
--  * The same words twice on one record are one line (case ignored), so a retried add is harmless.
--  * At most 30 lines per record.

create table public.candidate_good_to_know (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null,
  candidate_id uuid not null,
  body text not null check (char_length(body) between 1 and 200 and body = btrim(body)),
  source text not null default 'manual' check (source in ('manual', 'file')),
  document_id uuid,
  evidence text check (evidence is null or char_length(evidence) between 1 and 300),
  position integer not null check (position >= 0),
  created_by uuid references auth.users (id) on delete set null,
  version integer not null default 1, -- bumped by the shared touch trigger
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (source = 'file' or (document_id is null and evidence is null)),
  foreign key (wedding_id, candidate_id) references public.candidates (wedding_id, id) on delete cascade,
  foreign key (wedding_id, document_id) references public.documents (wedding_id, id)
    on delete set null (document_id)
);
create unique index candidate_good_to_know_body_uq
  on public.candidate_good_to_know (candidate_id, lower(body));
create index candidate_good_to_know_record_idx
  on public.candidate_good_to_know (wedding_id, candidate_id, position);
create index candidate_good_to_know_document_idx
  on public.candidate_good_to_know (wedding_id, document_id) where document_id is not null;
create trigger candidate_good_to_know_touch before update on public.candidate_good_to_know
  for each row execute function app_private.touch_updated_at();

alter table public.candidate_good_to_know enable row level security;
revoke all on public.candidate_good_to_know from anon, authenticated;
grant select on public.candidate_good_to_know to authenticated;
create policy candidate_good_to_know_select_member on public.candidate_good_to_know
  for select to authenticated using (app_private.is_member(wedding_id));

-- One line as typed: spaces collapsed and trimmed, 1 to 200 characters.
create function app_private.good_to_know_body(p_body text) returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_body text := regexp_replace(btrim(coalesce(p_body, '')), '\s+', ' ', 'g');
begin
  if char_length(v_body) < 1 or char_length(v_body) > 200 then
    raise exception 'invalid good to know' using errcode = '22023';
  end if;
  return v_body;
end;
$$;
revoke all on function app_private.good_to_know_body(text) from public, anon, authenticated;

-- Adds a line to a record whose row the caller has locked. Returns the line, new or already there
-- (same words). Used by add_good_to_know and by saving a file's review.
create function app_private.insert_good_to_know(
  p_wedding uuid,
  p_candidate uuid,
  p_body text,
  p_source text,
  p_document uuid,
  p_evidence text
) returns public.candidate_good_to_know
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_body text := app_private.good_to_know_body(p_body);
  v_evidence text := nullif(btrim(coalesce(p_evidence, '')), '');
  v_row public.candidate_good_to_know%rowtype;
begin
  select * into v_row from public.candidate_good_to_know
    where candidate_id = p_candidate and lower(body) = lower(v_body);
  if found then
    return v_row;
  end if;
  if (select count(*) from public.candidate_good_to_know where candidate_id = p_candidate) >= 30 then
    raise exception 'too many good to know' using errcode = '54000';
  end if;
  if char_length(coalesce(v_evidence, '')) > 300 then
    raise exception 'invalid good to know' using errcode = '22023';
  end if;
  insert into public.candidate_good_to_know (wedding_id, candidate_id, body, source, document_id, evidence,
                                             position, created_by)
    values (p_wedding, p_candidate, v_body, p_source,
            case when p_source = 'file' then p_document end,
            case when p_source = 'file' then v_evidence end,
            coalesce((select max(position) + 1 from public.candidate_good_to_know
                       where candidate_id = p_candidate), 0),
            (select auth.uid()))
    returning * into v_row;
  return v_row;
end;
$$;
revoke all on function app_private.insert_good_to_know(uuid, uuid, text, text, uuid, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------- add, change, remove
create function public.add_good_to_know(p_wedding uuid, p_candidate uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wedding public.weddings%rowtype;
  v_before integer;
  v_row public.candidate_good_to_know%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  perform app_private.lock_candidate_for_inclusions(p_wedding, p_candidate);
  select count(*) into v_before from public.candidate_good_to_know where candidate_id = p_candidate;
  v_row := app_private.insert_good_to_know(p_wedding, p_candidate, p_body, 'manual', null, null);
  if (select count(*) from public.candidate_good_to_know where candidate_id = p_candidate) > v_before then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, (select auth.uid()), 'candidate', p_candidate, 'candidate.good_to_know_added',
              jsonb_build_object('source', 'manual'), v_wedding.revision);
  end if;
  return v_row.id;
end;
$$;

-- p_expected_version: the version the page showed. Words already on the record's list are refused.
create function public.update_good_to_know(
  p_wedding uuid,
  p_item uuid,
  p_expected_version integer,
  p_body text
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wedding public.weddings%rowtype;
  v_row public.candidate_good_to_know%rowtype;
  v_body text;
  v_version integer;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  select * into v_row from public.candidate_good_to_know where id = p_item and wedding_id = p_wedding;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform app_private.lock_candidate_for_inclusions(p_wedding, v_row.candidate_id);
  select * into v_row from public.candidate_good_to_know where id = p_item for update;
  if v_row.version <> p_expected_version then
    raise exception 'good to know changed, reload' using errcode = '55000';
  end if;
  v_body := app_private.good_to_know_body(p_body);
  if v_body = v_row.body then
    return v_row.version;
  end if;
  -- Edited words are the couple's: a line from a file keeps its source but the words are now theirs.
  update public.candidate_good_to_know set body = v_body where id = p_item returning version into v_version;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, (select auth.uid()), 'candidate', v_row.candidate_id, 'candidate.good_to_know_updated',
            jsonb_build_object('item_id', p_item), v_wedding.revision);
  return v_version;
end;
$$;

create function public.remove_good_to_know(p_wedding uuid, p_item uuid, p_expected_version integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wedding public.weddings%rowtype;
  v_row public.candidate_good_to_know%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  select * into v_row from public.candidate_good_to_know where id = p_item and wedding_id = p_wedding;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform app_private.lock_candidate_for_inclusions(p_wedding, v_row.candidate_id);
  select * into v_row from public.candidate_good_to_know where id = p_item for update;
  if v_row.version <> p_expected_version then
    raise exception 'good to know changed, reload' using errcode = '55000';
  end if;
  delete from public.candidate_good_to_know where id = p_item;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, (select auth.uid()), 'candidate', v_row.candidate_id, 'candidate.good_to_know_removed',
            jsonb_build_object('source', v_row.source), v_wedding.revision);
end;
$$;

do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('add_good_to_know', 'update_good_to_know', 'remove_good_to_know')
  loop
    execute format('revoke all on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end;
$$;
