-- FLOW-1 (ADR-050): booking without a budget detour.
--
-- Rules:
--  * A booking may create its own planned cost instead of covering one that already exists. The
--    cost is labelled by `origin = 'booking'` ("Added when you booked") and stays an ordinary,
--    editable budget item. Its category is named by the caller (the app maps the vendor's kind);
--    an active category with that name is reused, otherwise one is created. Its estimate is the
--    booking amount and the booking covers all of it, so it counts once in the forecast.
--  * A planned cost that already has payments of its own may be covered when the caller says so
--    (`p_move_payments`): those payments, voided ones included, move onto the booking first, and
--    each move is audited. Without the flag the old rule stands ('cost has payments').
--  * An optional deposit already paid is recorded as a charge on the new booking: dated no later
--    than the wedding's today, never a transfer.
--  * Everything happens in the one transaction and under the one idempotency key of the booking.
--  * A venue or vendor with an active booking cannot be removed on its own (bulk removal already
--    skips booked records).

alter table public.budget_items
  add column origin text not null default 'manual' check (origin in ('manual', 'booking'));

-- ---------------------------------------------------------------- book_commitment
drop function public.book_commitment(uuid, uuid, integer, text, bigint, jsonb, jsonb, boolean, uuid, date, text);
create function public.book_commitment(
  p_wedding uuid,
  p_candidate uuid,
  p_expected_candidate_version integer,
  p_title text,
  p_amount_minor bigint,
  p_allocations jsonb,
  p_installments jsonb,
  p_confirmed boolean,
  p_proposal uuid default null,
  p_signed_on date default null,
  p_idempotency_key text default null,
  -- {"categoryName": text, "name": text, "need": text?}: create the cost this booking covers.
  p_new_cost jsonb default null,
  -- {"amountMinor": n, "paidOn": "YYYY-MM-DD", "method": text?}: a deposit already paid.
  p_deposit jsonb default null,
  p_move_payments boolean default false
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_candidate public.candidates%rowtype;
  v_title text := btrim(coalesce(p_title, ''));
  v_hash text;
  v_prior uuid;
  v_id uuid;
  v_allocations jsonb := coalesce(p_allocations, '[]'::jsonb);
  v_cat_name text;
  v_cost_name text;
  v_need text;
  v_category uuid;
  v_item uuid;
  v_dep_amount bigint;
  v_dep_on date;
  v_dep_method text;
  v_moved record;
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  if p_confirmed is not true
     or char_length(v_title) not between 1 and 160
     or p_amount_minor is null or p_amount_minor not between 1 and 100000000
     or (p_signed_on is not null and p_signed_on not between date '2000-01-01' and date '2100-12-31')
     or jsonb_typeof(v_allocations) <> 'array' then
    raise exception 'invalid booking' using errcode = '22023';
  end if;

  if p_new_cost is not null then
    if jsonb_typeof(p_new_cost) <> 'object' or jsonb_array_length(v_allocations) > 0 then
      raise exception 'invalid booking' using errcode = '22023';
    end if;
    v_cat_name := regexp_replace(btrim(coalesce(p_new_cost ->> 'categoryName', '')), '\s+', ' ', 'g');
    v_cost_name := regexp_replace(btrim(coalesce(p_new_cost ->> 'name', '')), '\s+', ' ', 'g');
    v_need := nullif(btrim(coalesce(p_new_cost ->> 'need', '')), '');
    if char_length(v_cat_name) not between 1 and 80 or char_length(v_cost_name) not between 1 and 160
       or (v_need is not null and not app_private.is_need(v_need)) then
      raise exception 'invalid booking' using errcode = '22023';
    end if;
  end if;

  if p_deposit is not null then
    if jsonb_typeof(p_deposit) <> 'object' or jsonb_typeof(p_deposit -> 'amountMinor') <> 'number'
       or jsonb_typeof(p_deposit -> 'paidOn') <> 'string' then
      raise exception 'invalid deposit' using errcode = '22023';
    end if;
    v_dep_amount := (p_deposit ->> 'amountMinor')::bigint;
    v_dep_on := (p_deposit ->> 'paidOn')::date;
    v_dep_method := nullif(btrim(coalesce(p_deposit ->> 'method', '')), '');
    if v_dep_amount not between 1 and 100000000
       or v_dep_on < date '2000-01-01'
       or v_dep_on > (now() at time zone v_wedding.timezone)::date
       or char_length(coalesce(v_dep_method, 'x')) > 60 then
      raise exception 'invalid deposit' using errcode = '22023';
    end if;
  end if;

  if p_idempotency_key is not null then
    v_hash := md5(concat_ws('|', p_candidate::text, coalesce(p_proposal::text, ''), v_title,
      p_amount_minor::text, coalesce(p_signed_on::text, ''), v_allocations::text, p_installments::text,
      coalesce(p_new_cost::text, ''), coalesce(p_deposit::text, ''), coalesce(p_move_payments, false)::text));
    v_prior := app_private.idem_claim(v_user, 'book_commitment:' || p_wedding::text, p_idempotency_key, v_hash);
    if v_prior is not null then
      return v_prior;
    end if;
  end if;

  select * into v_candidate from public.candidates
    where id = p_candidate and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_candidate.archived_at is not null or v_candidate.version <> p_expected_candidate_version then
    raise exception 'candidate changed, reload' using errcode = '55000';
  end if;
  if v_candidate.stage in ('booked', 'cancelled', 'declined') then
    raise exception 'stage not available' using errcode = '22023';
  end if;
  if p_proposal is not null then
    perform 1 from public.proposals
      where id = p_proposal and wedding_id = p_wedding and candidate_id = p_candidate
        and archived_at is null and status = 'open';
    if not found then
      raise exception 'quote not available' using errcode = '22023';
    end if;
  end if;

  insert into public.commitments (wedding_id, candidate_id, proposal_id, title, amount_minor, currency, signed_on, created_by)
    values (p_wedding, p_candidate, p_proposal, v_title, p_amount_minor, v_wedding.base_currency, p_signed_on, v_user)
    returning id into v_id;

  if p_new_cost is not null then
    select id into v_category from public.budget_categories
      where wedding_id = p_wedding and archived_at is null and lower(name) = lower(v_cat_name)
      for update;
    if v_category is null then
      if (select count(*) from public.budget_categories where wedding_id = p_wedding and archived_at is null) >= 40 then
        raise exception 'too many categories' using errcode = '54000';
      end if;
      insert into public.budget_categories (wedding_id, name, sort_order, created_by)
        values (p_wedding, v_cat_name,
                coalesce((select max(sort_order) + 10 from public.budget_categories where wedding_id = p_wedding), 1000),
                v_user)
        returning id into v_category;
      insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
        values (p_wedding, v_user, 'budget_category', v_category, 'budget.category_created',
                jsonb_build_object('fromBooking', true), v_wedding.revision);
    end if;
    insert into public.budget_items (wedding_id, category_id, name, cost_mode, amount_minor, need, origin, created_by)
      values (p_wedding, v_category, v_cost_name, 'fixed', p_amount_minor, v_need, 'booking', v_user)
      returning id into v_item;
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'budget_item', v_item, 'budget.item_created',
              jsonb_build_object('fromBooking', true), v_wedding.revision);
    v_allocations := jsonb_build_array(jsonb_build_object('itemId', v_item, 'amountMinor', p_amount_minor));
  elsif coalesce(p_move_payments, false) then
    -- Earlier payments on the covered costs move to the booking before the costs are checked.
    for v_moved in
      update public.payments p set budget_item_id = null, commitment_id = v_id
        where p.wedding_id = p_wedding
          and p.budget_item_id in (
            select (a ->> 'itemId')::uuid from jsonb_array_elements(v_allocations) a
             where jsonb_typeof(a -> 'itemId') = 'string'
               and (a ->> 'itemId') ~ '^[0-9a-fA-F-]{36}$')
          and exists (select 1 from public.budget_items i
                       where i.id = p.budget_item_id and i.wedding_id = p_wedding and i.archived_at is null)
          and not exists (select 1 from public.commitment_allocations ca
                           where ca.budget_item_id = p.budget_item_id and ca.active)
        returning p.id
    loop
      insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
        values (p_wedding, v_user, 'payment', v_moved.id, 'ledger.payment_moved_to_booking',
                jsonb_build_object('commitmentId', v_id), v_wedding.revision);
    end loop;
  end if;

  perform app_private.write_commitment_lines(p_wedding, v_id, p_amount_minor, v_allocations, p_installments);
  update public.candidates set stage = 'booked', stage_changed_at = now(), version = version + 1
    where id = p_candidate;

  if p_deposit is not null then
    insert into public.payments (wedding_id, commitment_id, kind, amount_minor, paid_on, method_label, created_by)
      values (p_wedding, v_id, 'charge', v_dep_amount, v_dep_on, v_dep_method, v_user);
  end if;

  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'commitment', v_id, 'ledger.commitment_booked',
            jsonb_build_object('candidateId', p_candidate, 'allocations', jsonb_array_length(v_allocations),
                               'installments', jsonb_array_length(p_installments),
                               'newCost', p_new_cost is not null, 'deposit', p_deposit is not null,
                               'movedPayments', coalesce(p_move_payments, false)),
            v_wedding.revision);
  if p_idempotency_key is not null then
    perform app_private.idem_done(v_user, 'book_commitment:' || p_wedding::text, p_idempotency_key, v_id);
  end if;
  return v_id;
end;
$$;

revoke all on function public.book_commitment(uuid, uuid, integer, text, bigint, jsonb, jsonb, boolean, uuid, date, text, jsonb, jsonb, boolean)
  from public, anon;
grant execute on function public.book_commitment(uuid, uuid, integer, text, bigint, jsonb, jsonb, boolean, uuid, date, text, jsonb, jsonb, boolean)
  to authenticated;

-- ---------------------------------------------------------------- archive_candidate
create or replace function public.archive_candidate(p_wedding uuid, p_candidate uuid, p_expected_version integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_old public.candidates%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  select * into v_old from public.candidates where id = p_candidate and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_old.archived_at is not null then
    return;
  end if;
  if v_old.version <> p_expected_version then
    raise exception 'candidate changed, reload' using errcode = '55000';
  end if;
  if v_old.stage = 'booked'
     or exists (select 1 from public.commitments
                 where candidate_id = p_candidate and wedding_id = p_wedding and status = 'active') then
    raise exception 'candidate is booked' using errcode = '22023';
  end if;
  update public.candidates set archived_at = now(), version = version + 1 where id = p_candidate;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'candidate', p_candidate, 'candidate.archived', '{}'::jsonb, v_wedding.revision);
end;
$$;
