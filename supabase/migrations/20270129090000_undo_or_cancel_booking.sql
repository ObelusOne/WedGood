-- FLOW-6 (ADR-050): undo or cancel a booking.
--
-- Entered by mistake ("voided"): for a booking recorded in error. Only while no payment or invoice on it
-- still counts (they are marked as mistakes first). The row stays, with the reason; it no longer counts
-- anywhere. The costs it covered are freed, a cost the booking itself created (origin 'booking') is
-- archived, and the venue or vendor goes back to Considering.
--
-- Cancelled: a real cancellation. What the couple still owes or forfeits under it (non-refundable
-- amounts and fees) is recorded, or marked not known yet; it is never assumed to be zero. The app
-- counts that amount, or the whole contract while it is unknown, as money committed, and keeps every
-- payment counted, so nothing paid disappears from the budget. Payments and refunds can still be
-- recorded on it. The costs it covered are freed for a new booking (costs it created are archived
-- only when the couple asks), unpaid scheduled payments no longer count (only active bookings'
-- schedules do), and the venue or vendor moves to Cancelled. Event places are left alone.
--
-- Both: owner and partner (budget), expected version, one transaction, audited. Nothing is sent.

alter table public.commitments drop constraint commitments_status_check;
alter table public.commitments add constraint commitments_status_check
  check (status in ('active', 'superseded', 'cancelled', 'voided'));
alter table public.commitments
  add column closed_at timestamptz,
  add column close_reason text check (close_reason is null or char_length(close_reason) between 1 and 200),
  -- Cancelled only: what is still owed or forfeited. Null while not known.
  add column cancel_owed_minor bigint check (cancel_owed_minor is null or cancel_owed_minor between 0 and 100000000),
  add check ((status in ('cancelled', 'voided')) = (closed_at is not null)),
  add check (cancel_owed_minor is null or status = 'cancelled');

-- ---------------------------------------------------------------- shared
-- Frees what a closing booking covered and archives the costs named in p_archive that it created.
create function app_private.release_commitment_costs(
  p_wedding uuid,
  p_commitment uuid,
  p_archive uuid[]
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item uuid;
begin
  foreach v_item in array coalesce(p_archive, '{}'::uuid[]) loop
    -- Only a cost this booking created and covers may be archived with it.
    perform 1 from public.budget_items i
      where i.id = v_item and i.wedding_id = p_wedding and i.origin = 'booking' and i.archived_at is null
        and exists (select 1 from public.commitment_allocations a
                     where a.budget_item_id = i.id and a.commitment_id = p_commitment and a.active)
      for update;
    if not found then
      raise exception 'cost not available' using errcode = '22023';
    end if;
  end loop;
  update public.commitment_allocations set active = false
    where commitment_id = p_commitment and wedding_id = p_wedding and active;
  update public.budget_items set archived_at = now()
    where id = any (coalesce(p_archive, '{}'::uuid[])) and wedding_id = p_wedding;
end;
$$;
revoke all on function app_private.release_commitment_costs(uuid, uuid, uuid[]) from public, anon, authenticated;

-- ---------------------------------------------------------------- void_commitment
create function public.void_commitment(
  p_wedding uuid,
  p_commitment uuid,
  p_expected_version integer,
  p_reason text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_c public.commitments%rowtype;
  v_reason text := regexp_replace(btrim(coalesce(p_reason, '')), '\s+', ' ', 'g');
  v_created uuid[];
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  if char_length(v_reason) not between 1 and 200 then
    raise exception 'invalid reason' using errcode = '22023';
  end if;
  select * into v_c from public.commitments where id = p_commitment and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_c.status <> 'active' or v_c.version <> p_expected_version then
    raise exception 'booking changed, reload' using errcode = '55000';
  end if;
  if exists (select 1 from public.payments where commitment_id = p_commitment and voided_at is null) then
    raise exception 'booking has payments' using errcode = '22023';
  end if;
  if exists (select 1 from public.invoices where commitment_id = p_commitment and voided_at is null) then
    raise exception 'booking has invoices' using errcode = '22023';
  end if;
  select coalesce(array_agg(i.id), '{}') into v_created
    from public.budget_items i
    join public.commitment_allocations a on a.budget_item_id = i.id
   where a.commitment_id = p_commitment and a.active and i.origin = 'booking' and i.archived_at is null;
  perform app_private.release_commitment_costs(p_wedding, p_commitment, v_created);
  update public.commitments
     set status = 'voided', closed_at = now(), close_reason = v_reason
   where id = p_commitment;
  if v_c.candidate_id is not null then
    update public.candidates set stage = 'considering', stage_changed_at = now(), version = version + 1
      where id = v_c.candidate_id and stage = 'booked';
  end if;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'commitment', p_commitment, 'ledger.commitment_voided',
            jsonb_build_object('archivedCosts', coalesce(array_length(v_created, 1), 0)), v_wedding.revision);
end;
$$;

-- ---------------------------------------------------------------- cancel_commitment
create function public.cancel_commitment(
  p_wedding uuid,
  p_commitment uuid,
  p_expected_version integer,
  p_owed_minor bigint,
  p_owed_unknown boolean,
  p_reason text,
  p_archive_costs uuid[] default '{}'
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_c public.commitments%rowtype;
  v_reason text := regexp_replace(btrim(coalesce(p_reason, '')), '\s+', ' ', 'g');
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  -- Exactly one of: a known amount (zero allowed when nothing at all is kept), or "not known yet".
  if p_owed_unknown is null
     or (p_owed_unknown and p_owed_minor is not null)
     or (not p_owed_unknown and (p_owed_minor is null or p_owed_minor not between 0 and 100000000))
     or char_length(v_reason) > 200 then
    raise exception 'invalid cancellation' using errcode = '22023';
  end if;
  select * into v_c from public.commitments where id = p_commitment and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_c.status <> 'active' or v_c.version <> p_expected_version then
    raise exception 'booking changed, reload' using errcode = '55000';
  end if;
  perform app_private.release_commitment_costs(p_wedding, p_commitment, p_archive_costs);
  update public.commitments
     set status = 'cancelled', closed_at = now(), close_reason = nullif(v_reason, ''),
         cancel_owed_minor = case when p_owed_unknown then null else p_owed_minor end
   where id = p_commitment;
  if v_c.candidate_id is not null then
    update public.candidates set stage = 'cancelled', stage_changed_at = now(), version = version + 1
      where id = v_c.candidate_id;
  end if;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'commitment', p_commitment, 'ledger.commitment_cancelled',
            jsonb_build_object('owedKnown', not p_owed_unknown,
                               'archivedCosts', coalesce(array_length(p_archive_costs, 1), 0)),
            v_wedding.revision);
end;
$$;

-- ---------------------------------------------------------------- set_cancellation_owed
-- Once the cancellation terms are known (or change), the amount still owed is recorded or corrected.
create function public.set_cancellation_owed(
  p_wedding uuid,
  p_commitment uuid,
  p_expected_version integer,
  p_owed_minor bigint
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_c public.commitments%rowtype;
  v_version integer;
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  if p_owed_minor is null or p_owed_minor not between 0 and 100000000 then
    raise exception 'invalid cancellation' using errcode = '22023';
  end if;
  select * into v_c from public.commitments where id = p_commitment and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_c.status <> 'cancelled' or v_c.version <> p_expected_version then
    raise exception 'booking changed, reload' using errcode = '55000';
  end if;
  update public.commitments set cancel_owed_minor = p_owed_minor where id = p_commitment
    returning version into v_version;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'commitment', p_commitment, 'ledger.cancellation_owed_set',
            jsonb_build_object('wasKnown', v_c.cancel_owed_minor is not null), v_wedding.revision);
  return v_version;
end;
$$;

-- ---------------------------------------------------------------- record_payment on a cancelled booking
create or replace function public.record_payment(
  p_wedding uuid,
  p_kind text,
  p_amount_minor bigint,
  p_paid_on date,
  p_commitment uuid default null,
  p_item uuid default null,
  p_method text default null,
  p_note text default null,
  p_external_ref text default null,
  p_idempotency_key text default null,
  p_invoice uuid default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_method text := nullif(btrim(coalesce(p_method, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_ref text := nullif(btrim(coalesce(p_external_ref, '')), '');
  v_hash text;
  v_prior uuid;
  v_id uuid;
  v_commitment public.commitments%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  if p_kind is null or p_kind not in ('charge', 'refund')
     or p_amount_minor is null or p_amount_minor not between 1 and 100000000
     or p_paid_on is null or p_paid_on < date '2000-01-01'
     or p_paid_on > (now() at time zone v_wedding.timezone)::date
     or (p_commitment is null) = (p_item is null)
     or (p_invoice is not null and (p_commitment is null or p_kind <> 'charge'))
     or char_length(coalesce(v_method, 'x')) > 60
     or char_length(coalesce(v_note, 'x')) > 500
     or char_length(coalesce(v_ref, 'x')) > 120 then
    raise exception 'invalid payment' using errcode = '22023';
  end if;
  if p_idempotency_key is not null then
    v_hash := md5(concat_ws('|', p_kind, p_amount_minor::text, p_paid_on::text, coalesce(p_commitment::text, ''),
      coalesce(p_item::text, ''), coalesce(v_method, ''), coalesce(v_note, ''), coalesce(v_ref, ''),
      coalesce(p_invoice::text, '')));
    v_prior := app_private.idem_claim(v_user, 'record_payment:' || p_wedding::text, p_idempotency_key, v_hash);
    if v_prior is not null then
      return v_prior;
    end if;
  end if;

  if p_commitment is not null then
    select * into v_commitment from public.commitments
      where id = p_commitment and wedding_id = p_wedding for update;
    if not found then
      raise exception 'not permitted' using errcode = '42501';
    end if;
    -- A cancelled booking still takes payments and refunds (FLOW-6): what is owed, or coming back.
    if v_commitment.status not in ('active', 'cancelled')
       or (v_commitment.status = 'cancelled' and p_invoice is not null) then
      raise exception 'booking changed, reload' using errcode = '55000';
    end if;
    if p_invoice is not null then
      perform 1 from public.invoices
        where id = p_invoice and wedding_id = p_wedding and commitment_id = p_commitment
          and voided_at is null
        for update;
      if not found then
        raise exception 'invoice not available' using errcode = '22023';
      end if;
    end if;
  else
    perform 1 from public.budget_items where id = p_item and wedding_id = p_wedding and archived_at is null for update;
    if not found then
      raise exception 'cost not available' using errcode = '22023';
    end if;
    if exists (select 1 from public.commitment_allocations where budget_item_id = p_item and active) then
      raise exception 'cost is booked' using errcode = '22023';
    end if;
  end if;
  if p_kind = 'refund' and p_amount_minor > app_private.net_paid(p_commitment, p_item) then
    raise exception 'refund exceeds paid' using errcode = '22023';
  end if;

  insert into public.payments (wedding_id, commitment_id, budget_item_id, invoice_id, kind, amount_minor,
                               paid_on, method_label, note, external_ref, created_by)
    values (p_wedding, p_commitment, p_item, p_invoice, p_kind, p_amount_minor, p_paid_on, v_method, v_note,
            v_ref, v_user)
    returning id into v_id;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'payment', v_id, 'ledger.payment_recorded',
            jsonb_build_object('kind', p_kind, 'target', case when p_commitment is null then 'item' else 'commitment' end,
                               'invoiced', p_invoice is not null),
            v_wedding.revision);
  if p_idempotency_key is not null then
    perform app_private.idem_done(v_user, 'record_payment:' || p_wedding::text, p_idempotency_key, v_id);
  end if;
  return v_id;
end;
$$;

revoke all on function public.void_commitment(uuid, uuid, integer, text) from public, anon;
revoke all on function public.cancel_commitment(uuid, uuid, integer, bigint, boolean, text, uuid[]) from public, anon;
revoke all on function public.set_cancellation_owed(uuid, uuid, integer, bigint) from public, anon;
grant execute on function public.void_commitment(uuid, uuid, integer, text) to authenticated;
grant execute on function public.cancel_commitment(uuid, uuid, integer, bigint, boolean, text, uuid[]) to authenticated;
grant execute on function public.set_cancellation_owed(uuid, uuid, integer, bigint) to authenticated;
