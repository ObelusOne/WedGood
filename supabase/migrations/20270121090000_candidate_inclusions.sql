-- VEN-2 (ADR-049): what each venue and vendor includes.
--
-- Rules:
--  * A wedding has a fixed short list of needs (food, bar, cake, ...). For each record the couple can say a
--    need is included, extra cost, must use theirs, or not offered, with an optional quantity and note. No row
--    means "not set". Detail such as tables or chairs is added as item lines inside a need, with quantities.
--  * A price lives in one place: the record's quote. An extra-cost price edited on the What's included tab is
--    written to the record's current quote as a line tagged with the need (the quote is created when there is
--    none). The inclusion row itself never stores money. A blank price is saved as unknown, never zero.
--  * The record's current quote is the quote of its active booking when there is one, otherwise its most
--    recently added open quote. The page sends the version of the quote it showed (or null when it showed
--    none), so a quote added or changed meanwhile is refused as stale rather than priced blindly.
--  * Quote lines can be tagged with the need they cover (`proposal_lines.need`); the tab reads those lines,
--    so a line marked "included in another item" fills the tab without a second copy.
--  * Website-read inclusions (source 'website') stay unconfirmed until a member saves them on the tab.
--  * Coverage ("offered" from a quote or record, "confirmed" once booked) is derived in code, not stored.
--  * Everything is readable by members, like quotes; writes need vendors.manage and lock the record row, so
--    two edits to the same record are serialized.

create function app_private.is_need(p_need text) returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_need in ('food', 'bar', 'cake', 'florals', 'rentals', 'linens', 'lighting', 'music',
                    'photography', 'coordination', 'lodging', 'getting_ready', 'transport', 'staffing',
                    'setup_cleanup');
$$;
grant execute on function app_private.is_need(text) to authenticated;

create table public.candidate_inclusions (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null,
  candidate_id uuid not null,
  need text not null check (app_private.is_need(need)),
  status text not null check (status in ('included', 'extra', 'must_use', 'not_offered')),
  quantity integer check (quantity is null or quantity between 1 and 100000),
  note text check (note is null or char_length(note) between 1 and 300),
  source text not null default 'manual' check (source in ('manual', 'website')),
  confirmed boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (wedding_id, candidate_id, need),
  check (source = 'website' or confirmed),
  foreign key (wedding_id, candidate_id) references public.candidates (wedding_id, id) on delete cascade
);
create index candidate_inclusions_wedding_idx on public.candidate_inclusions (wedding_id, need);
create trigger candidate_inclusions_touch before update on public.candidate_inclusions
  for each row execute function app_private.touch_updated_at_only();

create table public.candidate_inclusion_items (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null,
  candidate_id uuid not null,
  need text not null,
  item_key text check (item_key is null or item_key in (
    'tables', 'chairs', 'place_settings', 'glassware', 'tent', 'dance_floor', 'tablecloths', 'napkins',
    'uplighting', 'string_lights')),
  label text not null check (char_length(label) between 1 and 80 and label = btrim(label)),
  quantity integer check (quantity is null or quantity between 1 and 100000),
  note text check (note is null or char_length(note) between 1 and 300),
  position integer not null check (position >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (wedding_id, candidate_id, need)
    references public.candidate_inclusions (wedding_id, candidate_id, need) on delete cascade
);
create unique index candidate_inclusion_items_label_uq
  on public.candidate_inclusion_items (candidate_id, need, lower(label));
create unique index candidate_inclusion_items_key_uq
  on public.candidate_inclusion_items (candidate_id, need, item_key) where item_key is not null;
create trigger candidate_inclusion_items_touch before update on public.candidate_inclusion_items
  for each row execute function app_private.touch_updated_at_only();

alter table public.candidate_inclusions enable row level security;
alter table public.candidate_inclusion_items enable row level security;
revoke all on public.candidate_inclusions, public.candidate_inclusion_items from anon, authenticated;
grant select on public.candidate_inclusions, public.candidate_inclusion_items to authenticated;
create policy candidate_inclusions_select_member on public.candidate_inclusions
  for select to authenticated using (app_private.is_member(wedding_id));
create policy candidate_inclusion_items_select_member on public.candidate_inclusion_items
  for select to authenticated using (app_private.is_member(wedding_id));

alter table public.proposal_lines
  add column need text check (need is null or app_private.is_need(need));

-- ---------------------------------------------------------------- shared helpers
-- Locks the record for an inclusion change. Unknown, other-wedding and archived records are refused.
create function app_private.lock_candidate_for_inclusions(p_wedding uuid, p_candidate uuid)
returns public.candidates
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cand public.candidates%rowtype;
begin
  select * into v_cand from public.candidates where id = p_candidate and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_cand.archived_at is not null then
    raise exception 'candidate changed, reload' using errcode = '55000';
  end if;
  return v_cand;
end;
$$;
revoke all on function app_private.lock_candidate_for_inclusions(uuid, uuid) from public, anon, authenticated;

-- The quote a record's prices belong to: its active booking's quote, else its newest open quote.
create function app_private.current_quote(p_wedding uuid, p_candidate uuid) returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select c.proposal_id from public.commitments c
       join public.proposals p on p.id = c.proposal_id and p.archived_at is null
      where c.wedding_id = p_wedding and c.candidate_id = p_candidate and c.status = 'active'
      limit 1),
    (select p.id from public.proposals p
      where p.wedding_id = p_wedding and p.candidate_id = p_candidate and p.archived_at is null
        and p.status = 'open'
      order by p.created_at desc, p.id desc
      limit 1));
$$;
revoke all on function app_private.current_quote(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- save
-- p_expected_version: 0 to add the need, otherwise the version the page showed.
-- Price (only with status 'extra' or 'must_use', and p_set_price): written to the current quote's line tagged with this
--   need. p_quote_version is the version of the quote the page showed, or null when it showed none. With no
--   quote, one is created ("Quote from <name>"). Several priced lines for the need are refused: the couple
--   edits those on the quote itself. p_price_minor null = unknown.
create function public.save_candidate_inclusion(
  p_wedding uuid,
  p_candidate uuid,
  p_need text,
  p_expected_version integer,
  p_status text,
  p_quantity integer default null,
  p_note text default null,
  p_set_price boolean default false,
  p_price_mode text default 'fixed',
  p_price_minor bigint default null,
  p_price_quantity integer default null,
  p_line_description text default null,
  p_quote_version integer default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_cand public.candidates%rowtype;
  v_old public.candidate_inclusions%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_desc text := btrim(coalesce(p_line_description, ''));
  v_version integer;
  v_quote uuid;
  v_quote_row public.proposals%rowtype;
  v_line uuid;
  v_lines integer;
  v_created_quote boolean := false;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  v_cand := app_private.lock_candidate_for_inclusions(p_wedding, p_candidate);
  if p_need is null or not app_private.is_need(p_need)
     or p_status is null or p_status not in ('included', 'extra', 'must_use', 'not_offered')
     or (p_quantity is not null and p_quantity not between 1 and 100000)
     or char_length(coalesce(v_note, '')) > 300
     or p_expected_version is null or p_expected_version < 0 then
    raise exception 'invalid inclusion' using errcode = '22023';
  end if;
  if p_set_price and (p_status not in ('extra', 'must_use')
     or p_price_mode is null or p_price_mode not in ('fixed', 'per_guest', 'quantity')
     or (p_price_minor is not null and p_price_minor not between 0 and 100000000)
     or (p_price_quantity is not null and (p_price_mode <> 'quantity' or p_price_quantity not between 1 and 100000))
     or char_length(v_desc) not between 1 and 200) then
    raise exception 'invalid price' using errcode = '22023';
  end if;

  select * into v_old from public.candidate_inclusions
    where wedding_id = p_wedding and candidate_id = p_candidate and need = p_need
    for update;
  if (found and v_old.version <> p_expected_version) or (not found and p_expected_version <> 0) then
    raise exception 'inclusion changed, reload' using errcode = '55000';
  end if;

  if not found then
    insert into public.candidate_inclusions (wedding_id, candidate_id, need, status, quantity, note, created_by)
      values (p_wedding, p_candidate, p_need, p_status, p_quantity, v_note, v_user)
      returning version into v_version;
  elsif v_old.status = p_status and v_old.quantity is not distinct from p_quantity
        and v_old.note is not distinct from v_note and v_old.confirmed then
    v_version := v_old.version;
  else
    update public.candidate_inclusions
       set status = p_status, quantity = p_quantity, note = v_note, confirmed = true, version = version + 1
     where id = v_old.id
     returning version into v_version;
  end if;

  if p_set_price then
    v_quote := app_private.current_quote(p_wedding, p_candidate);
    if v_quote is null then
      if p_quote_version is not null then
        raise exception 'quote changed, reload' using errcode = '55000';
      end if;
      if (select count(*) from public.proposals where candidate_id = p_candidate and archived_at is null) >= 20 then
        raise exception 'too many proposals' using errcode = '54000';
      end if;
      insert into public.proposals (wedding_id, candidate_id, title, currency, created_by)
        values (p_wedding, p_candidate, left('Quote from ' || v_cand.name, 160), v_wedding.base_currency, v_user)
        returning id into v_quote;
      insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
        values (p_wedding, v_user, 'proposal', v_quote, 'proposal.created',
                jsonb_build_object('candidate_id', p_candidate, 'from', 'inclusion'), v_wedding.revision);
      v_created_quote := true;
    end if;
    select * into v_quote_row from public.proposals where id = v_quote for update;
    if not v_created_quote and v_quote_row.version is distinct from p_quote_version then
      raise exception 'quote changed, reload' using errcode = '55000';
    end if;

    select count(*), min(id::text)::uuid into v_lines, v_line from public.proposal_lines
      where proposal_id = v_quote and need = p_need and cost_mode in ('fixed', 'per_guest', 'quantity');
    if v_lines > 1 then
      raise exception 'priced on several lines' using errcode = '22023';
    elsif v_lines = 0 then
      if (select count(*) from public.proposal_lines where proposal_id = v_quote) >= 60 then
        raise exception 'too many lines' using errcode = '54000';
      end if;
      insert into public.proposal_lines (wedding_id, proposal_id, position, description, cost_mode, amount_minor,
          quantity, need)
        values (p_wedding, v_quote,
                coalesce((select max(position) + 1 from public.proposal_lines where proposal_id = v_quote), 0),
                v_desc, p_price_mode, p_price_minor, p_price_quantity, p_need)
        returning id into v_line;
    else
      -- Leaves the description, required flag and evidence as the quote has them; min and max guests only
      -- apply per guest, so they are cleared when the mode changes away from it.
      update public.proposal_lines
         set cost_mode = p_price_mode, amount_minor = p_price_minor, quantity = p_price_quantity,
             min_qty = case when p_price_mode = 'per_guest' then min_qty end,
             max_qty = case when p_price_mode = 'per_guest' then max_qty end
       where id = v_line;
    end if;
    update public.proposals set version = version + 1 where id = v_quote;
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'proposal', v_quote,
              case when v_lines = 0 then 'proposal.line_added' else 'proposal.line_updated' end,
              jsonb_build_object('line_id', v_line, 'need', p_need, 'from', 'inclusion'), v_wedding.revision);
  end if;

  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'candidate', p_candidate, 'candidate.inclusion_saved',
            jsonb_build_object('need', p_need, 'status', p_status, 'priced', coalesce(p_set_price, false)),
            v_wedding.revision);
  return jsonb_build_object('version', v_version, 'quote_id', v_quote, 'line_id', v_line,
                            'quote_created', v_created_quote);
end;
$$;

create function public.remove_candidate_inclusion(
  p_wedding uuid, p_candidate uuid, p_need text, p_expected_version integer
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_old public.candidate_inclusions%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  perform app_private.lock_candidate_for_inclusions(p_wedding, p_candidate);
  select * into v_old from public.candidate_inclusions
    where wedding_id = p_wedding and candidate_id = p_candidate and need = p_need
    for update;
  if not found then
    return;
  end if;
  if v_old.version <> p_expected_version then
    raise exception 'inclusion changed, reload' using errcode = '55000';
  end if;
  -- Items go with it (cascade). The quote is the vendor's document and is left as it is.
  delete from public.candidate_inclusions where id = v_old.id;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'candidate', p_candidate, 'candidate.inclusion_removed',
            jsonb_build_object('need', p_need), v_wedding.revision);
end;
$$;

-- ---------------------------------------------------------------- items
-- An item is added inside a need that has been set. Items share the need's version.
create function public.add_inclusion_item(
  p_wedding uuid,
  p_candidate uuid,
  p_need text,
  p_expected_version integer,
  p_item_key text,
  p_label text,
  p_quantity integer default null,
  p_note text default null
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_inc public.candidate_inclusions%rowtype;
  v_label text := regexp_replace(btrim(coalesce(p_label, '')), '\s+', ' ', 'g');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_version integer;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  perform app_private.lock_candidate_for_inclusions(p_wedding, p_candidate);
  select * into v_inc from public.candidate_inclusions
    where wedding_id = p_wedding and candidate_id = p_candidate and need = p_need
    for update;
  if not found or v_inc.version <> p_expected_version then
    raise exception 'inclusion changed, reload' using errcode = '55000';
  end if;
  if (select count(*) from public.candidate_inclusion_items where candidate_id = p_candidate and need = p_need) >= 30 then
    raise exception 'too many items' using errcode = '54000';
  end if;
  insert into public.candidate_inclusion_items (wedding_id, candidate_id, need, item_key, label, quantity, note,
      position)
    values (p_wedding, p_candidate, p_need, nullif(p_item_key, ''), v_label, p_quantity, v_note,
            coalesce((select max(position) + 1 from public.candidate_inclusion_items
                       where candidate_id = p_candidate and need = p_need), 0));
  update public.candidate_inclusions set version = version + 1 where id = v_inc.id returning version into v_version;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'candidate', p_candidate, 'candidate.inclusion_item_added',
            jsonb_build_object('need', p_need, 'item_key', nullif(p_item_key, '')), v_wedding.revision);
  return v_version;
end;
$$;

create function public.update_inclusion_item(
  p_wedding uuid,
  p_item uuid,
  p_expected_version integer,
  p_label text,
  p_quantity integer default null,
  p_note text default null
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_item public.candidate_inclusion_items%rowtype;
  v_inc public.candidate_inclusions%rowtype;
  v_label text := regexp_replace(btrim(coalesce(p_label, '')), '\s+', ' ', 'g');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_version integer;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  select * into v_item from public.candidate_inclusion_items where id = p_item and wedding_id = p_wedding;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform app_private.lock_candidate_for_inclusions(p_wedding, v_item.candidate_id);
  select * into v_inc from public.candidate_inclusions
    where wedding_id = p_wedding and candidate_id = v_item.candidate_id and need = v_item.need
    for update;
  if v_inc.version <> p_expected_version then
    raise exception 'inclusion changed, reload' using errcode = '55000';
  end if;
  update public.candidate_inclusion_items set label = v_label, quantity = p_quantity, note = v_note
    where id = p_item;
  update public.candidate_inclusions set version = version + 1 where id = v_inc.id returning version into v_version;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'candidate', v_item.candidate_id, 'candidate.inclusion_item_updated',
            jsonb_build_object('need', v_item.need, 'item_id', p_item), v_wedding.revision);
  return v_version;
end;
$$;

create function public.remove_inclusion_item(p_wedding uuid, p_item uuid, p_expected_version integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_item public.candidate_inclusion_items%rowtype;
  v_inc public.candidate_inclusions%rowtype;
  v_version integer;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  select * into v_item from public.candidate_inclusion_items where id = p_item and wedding_id = p_wedding;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  perform app_private.lock_candidate_for_inclusions(p_wedding, v_item.candidate_id);
  select * into v_inc from public.candidate_inclusions
    where wedding_id = p_wedding and candidate_id = v_item.candidate_id and need = v_item.need
    for update;
  if v_inc.version <> p_expected_version then
    raise exception 'inclusion changed, reload' using errcode = '55000';
  end if;
  delete from public.candidate_inclusion_items where id = p_item;
  update public.candidate_inclusions set version = version + 1 where id = v_inc.id returning version into v_version;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'candidate', v_item.candidate_id, 'candidate.inclusion_item_removed',
            jsonb_build_object('need', v_item.need), v_wedding.revision);
  return v_version;
end;
$$;

-- ---------------------------------------------------------------- quote lines carry their need
-- Same as before, plus p_need (null = not tied to a need). The idempotency hash includes it.
drop function public.add_proposal_line(uuid, uuid, integer, text, text, bigint, integer, integer, integer, integer,
  boolean, boolean, text, uuid, text, text);
create function public.add_proposal_line(
  p_wedding uuid,
  p_proposal uuid,
  p_expected_version integer,
  p_description text,
  p_cost_mode text,
  p_amount_minor bigint default null,
  p_quantity integer default null,
  p_min_qty integer default null,
  p_max_qty integer default null,
  p_rate_bp integer default null,
  p_percent_base boolean default false,
  p_required boolean default true,
  p_certainty text default 'quoted',
  p_included_in_line_id uuid default null,
  p_evidence text default null,
  p_idempotency_key text default null,
  p_need text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_prop public.proposals%rowtype;
  v_desc text := btrim(coalesce(p_description, ''));
  v_hash text;
  v_existing public.idempotency_keys%rowtype;
  v_id uuid;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  select * into v_prop from public.proposals where id = p_proposal and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;

  if p_idempotency_key is not null then
    v_hash := md5(concat_ws('|', p_proposal::text, v_desc, p_cost_mode, coalesce(p_amount_minor::text, ''),
      coalesce(p_quantity::text, ''), coalesce(p_min_qty::text, ''), coalesce(p_max_qty::text, ''),
      coalesce(p_rate_bp::text, ''), coalesce(p_percent_base::text, ''), coalesce(p_required::text, ''),
      coalesce(p_certainty, ''), coalesce(p_included_in_line_id::text, ''), coalesce(p_evidence, ''),
      coalesce(p_need, '')));
    insert into public.idempotency_keys (actor_scope, operation, key, request_hash)
      values (v_user::text, 'add_proposal_line:' || p_wedding::text, p_idempotency_key, v_hash)
      on conflict do nothing;
    select * into v_existing from public.idempotency_keys
      where actor_scope = v_user::text and operation = 'add_proposal_line:' || p_wedding::text
        and key = p_idempotency_key
      for update;
    if v_existing.request_hash <> v_hash then
      raise exception 'idempotency key reused with different request' using errcode = '23505';
    end if;
    if v_existing.response_ref is not null then
      return v_existing.response_ref;
    end if;
  end if;

  if v_prop.archived_at is not null or v_prop.version <> p_expected_version then
    raise exception 'proposal changed, reload' using errcode = '55000';
  end if;
  if (select count(*) from public.proposal_lines where proposal_id = p_proposal) >= 60 then
    raise exception 'too many lines' using errcode = '54000';
  end if;
  if p_need is not null and not app_private.is_need(p_need) then
    raise exception 'invalid need' using errcode = '22023';
  end if;
  perform app_private.assert_line_links(p_proposal, null, p_cost_mode, p_included_in_line_id);

  insert into public.proposal_lines (wedding_id, proposal_id, position, description, cost_mode, amount_minor,
      quantity, min_qty, max_qty, rate_bp, percent_base, required, certainty, included_in_line_id, evidence, need)
    values (p_wedding, p_proposal,
            coalesce((select max(position) + 1 from public.proposal_lines where proposal_id = p_proposal), 0),
            v_desc, p_cost_mode, p_amount_minor, p_quantity, p_min_qty, p_max_qty, p_rate_bp,
            coalesce(p_percent_base, false), coalesce(p_required, true), coalesce(p_certainty, 'quoted'),
            p_included_in_line_id, nullif(btrim(coalesce(p_evidence, '')), ''), p_need)
    returning id into v_id;
  update public.proposals set version = version + 1 where id = p_proposal;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'proposal', p_proposal, 'proposal.line_added',
            jsonb_build_object('line_id', v_id, 'cost_mode', p_cost_mode), v_wedding.revision);
  if p_idempotency_key is not null then
    update public.idempotency_keys set response_ref = v_id
      where actor_scope = v_user::text and operation = 'add_proposal_line:' || p_wedding::text
        and key = p_idempotency_key;
  end if;
  return v_id;
end;
$$;

drop function public.update_proposal_line(uuid, uuid, integer, text, text, bigint, integer, integer, integer,
  integer, boolean, boolean, text, uuid, text);
create function public.update_proposal_line(
  p_wedding uuid,
  p_line uuid,
  p_expected_version integer,
  p_description text,
  p_cost_mode text,
  p_amount_minor bigint default null,
  p_quantity integer default null,
  p_min_qty integer default null,
  p_max_qty integer default null,
  p_rate_bp integer default null,
  p_percent_base boolean default false,
  p_required boolean default true,
  p_certainty text default 'quoted',
  p_included_in_line_id uuid default null,
  p_evidence text default null,
  p_need text default null
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_prop public.proposals%rowtype;
  v_old public.proposal_lines%rowtype;
  v_desc text := btrim(coalesce(p_description, ''));
  v_evidence text := nullif(btrim(coalesce(p_evidence, '')), '');
  v_version integer;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  select * into v_old from public.proposal_lines where id = p_line and wedding_id = p_wedding;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  select * into v_prop from public.proposals where id = v_old.proposal_id for update;
  if v_prop.archived_at is not null or v_prop.version <> p_expected_version then
    raise exception 'proposal changed, reload' using errcode = '55000';
  end if;
  if p_need is not null and not app_private.is_need(p_need) then
    raise exception 'invalid need' using errcode = '22023';
  end if;
  select * into v_old from public.proposal_lines where id = p_line;
  perform app_private.assert_line_links(v_old.proposal_id, p_line, p_cost_mode, p_included_in_line_id);

  if v_desc = v_old.description and p_cost_mode = v_old.cost_mode
     and p_amount_minor is not distinct from v_old.amount_minor and p_quantity is not distinct from v_old.quantity
     and p_min_qty is not distinct from v_old.min_qty and p_max_qty is not distinct from v_old.max_qty
     and p_rate_bp is not distinct from v_old.rate_bp and coalesce(p_percent_base, false) = v_old.percent_base
     and coalesce(p_required, true) = v_old.required and coalesce(p_certainty, 'quoted') = v_old.certainty
     and p_included_in_line_id is not distinct from v_old.included_in_line_id
     and v_evidence is not distinct from v_old.evidence and p_need is not distinct from v_old.need then
    return v_prop.version;
  end if;

  update public.proposal_lines set description = v_desc, cost_mode = p_cost_mode, amount_minor = p_amount_minor,
      quantity = p_quantity, min_qty = p_min_qty, max_qty = p_max_qty, rate_bp = p_rate_bp,
      percent_base = coalesce(p_percent_base, false), required = coalesce(p_required, true),
      certainty = coalesce(p_certainty, 'quoted'), included_in_line_id = p_included_in_line_id,
      evidence = v_evidence, need = p_need
    where id = p_line;
  update public.proposals set version = version + 1 where id = v_old.proposal_id returning version into v_version;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'proposal', v_old.proposal_id, 'proposal.line_updated',
            jsonb_build_object('line_id', p_line), v_wedding.revision);
  return v_version;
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
       and p.proname in ('save_candidate_inclusion', 'remove_candidate_inclusion', 'add_inclusion_item',
                         'update_inclusion_item', 'remove_inclusion_item', 'add_proposal_line',
                         'update_proposal_line')
  loop
    execute format('revoke all on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end;
$$;
