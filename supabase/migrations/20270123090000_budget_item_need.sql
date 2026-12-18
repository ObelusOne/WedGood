-- VEN-2 part 3 (ADR-049): a budget item can say which need it is the estimate for ("covers"). A comparison
-- prices a need an option leaves uncovered from the items tagged with it, and names them; with none the
-- need's price is unknown. Optional; no matching by category or item name. The budget's own totals are
-- unchanged: this is a label, not a second amount.

alter table public.budget_items
  add column need text check (need is null or app_private.is_need(need));

-- Same as before plus p_need (null = not tied to a need). An edit that leaves p_need out clears it,
-- like the other optional fields, because the form always sends the full item.
drop function public.create_budget_item(uuid, uuid, text, text, bigint, integer, integer, text, text, text, uuid, integer);
drop function public.update_budget_item(uuid, uuid, integer, uuid, text, text, bigint, integer, integer, text, text, uuid, integer);

create function public.create_budget_item(
  p_wedding uuid,
  p_category uuid,
  p_name text,
  p_cost_mode text default 'fixed',
  p_amount_minor bigint default null,
  p_quantity integer default null,
  p_min_qty integer default null,
  p_notes text default null,
  p_idempotency_key text default null,
  p_count_source text default 'guest_target',
  p_count_event uuid default null,
  p_count_typed integer default null,
  p_need text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_hash text;
  v_prior uuid;
  v_id uuid;
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  perform app_private.assert_budget_item_fields(v_name, p_cost_mode, p_amount_minor, p_quantity, p_min_qty, v_notes);
  perform app_private.assert_budget_item_count(p_cost_mode, p_count_source, p_count_event, p_count_typed);
  if p_need is not null and not app_private.is_need(p_need) then
    raise exception 'invalid need' using errcode = '22023';
  end if;
  if p_idempotency_key is not null then
    v_hash := md5(concat_ws('|', p_category::text, v_name, p_cost_mode, coalesce(p_amount_minor::text, ''),
      coalesce(p_quantity::text, ''), coalesce(p_min_qty::text, ''), coalesce(v_notes, ''),
      p_count_source, coalesce(p_count_event::text, ''), coalesce(p_count_typed::text, ''),
      coalesce(p_need, '')));
    v_prior := app_private.idem_claim(v_user, 'create_budget_item:' || p_wedding::text, p_idempotency_key, v_hash);
    if v_prior is not null then
      return v_prior;
    end if;
  end if;
  perform 1 from public.budget_categories
    where id = p_category and wedding_id = p_wedding and archived_at is null for share;
  if not found then
    raise exception 'category not available' using errcode = '22023';
  end if;
  if p_count_event is not null then
    perform 1 from public.events where id = p_count_event and wedding_id = p_wedding for share;
    if not found then
      raise exception 'event not available' using errcode = '22023';
    end if;
  end if;
  if (select count(*) from public.budget_items where wedding_id = p_wedding and archived_at is null) >= 300 then
    raise exception 'too many costs' using errcode = '54000';
  end if;
  insert into public.budget_items (wedding_id, category_id, name, cost_mode, amount_minor, quantity, min_qty, notes,
                                   count_source, count_event_id, count_typed, need, created_by)
    values (p_wedding, p_category, v_name, p_cost_mode, p_amount_minor, p_quantity, p_min_qty, v_notes,
            p_count_source, p_count_event, p_count_typed, p_need, v_user)
    returning id into v_id;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'budget_item', v_id, 'budget.item_created',
            jsonb_build_object('costMode', p_cost_mode, 'amountKnown', p_amount_minor is not null,
                               'countSource', p_count_source), v_wedding.revision);
  if p_idempotency_key is not null then
    perform app_private.idem_done(v_user, 'create_budget_item:' || p_wedding::text, p_idempotency_key, v_id);
  end if;
  return v_id;
end;
$$;

-- Full replacement from the form. A save that changes nothing does not bump the version.
create function public.update_budget_item(
  p_wedding uuid,
  p_item uuid,
  p_expected_version integer,
  p_category uuid,
  p_name text,
  p_cost_mode text,
  p_amount_minor bigint default null,
  p_quantity integer default null,
  p_min_qty integer default null,
  p_notes text default null,
  p_count_source text default 'guest_target',
  p_count_event uuid default null,
  p_count_typed integer default null,
  p_need text default null
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_old public.budget_items%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_changed text[] := '{}';
  v_version integer;
begin
  v_wedding := app_private.lock_wedding_for_budget(p_wedding);
  perform app_private.assert_budget_item_fields(v_name, p_cost_mode, p_amount_minor, p_quantity, p_min_qty, v_notes);
  perform app_private.assert_budget_item_count(p_cost_mode, p_count_source, p_count_event, p_count_typed);
  if p_need is not null and not app_private.is_need(p_need) then
    raise exception 'invalid need' using errcode = '22023';
  end if;
  select * into v_old from public.budget_items where id = p_item and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_old.archived_at is not null or v_old.version <> p_expected_version then
    raise exception 'cost changed, reload' using errcode = '55000';
  end if;
  if p_category is distinct from v_old.category_id then
    perform 1 from public.budget_categories
      where id = p_category and wedding_id = p_wedding and archived_at is null for share;
    if not found then
      raise exception 'category not available' using errcode = '22023';
    end if;
    v_changed := array_append(v_changed, 'category');
  end if;
  if p_count_event is not null and p_count_event is distinct from v_old.count_event_id then
    perform 1 from public.events where id = p_count_event and wedding_id = p_wedding for share;
    if not found then
      raise exception 'event not available' using errcode = '22023';
    end if;
  end if;
  if v_name is distinct from v_old.name then v_changed := array_append(v_changed, 'name'); end if;
  if p_cost_mode is distinct from v_old.cost_mode then v_changed := array_append(v_changed, 'costMode'); end if;
  if p_amount_minor is distinct from v_old.amount_minor then v_changed := array_append(v_changed, 'amount'); end if;
  if p_quantity is distinct from v_old.quantity or p_min_qty is distinct from v_old.min_qty
    then v_changed := array_append(v_changed, 'quantity'); end if;
  if p_count_source is distinct from v_old.count_source
     or p_count_event is distinct from v_old.count_event_id
     or p_count_typed is distinct from v_old.count_typed
    then v_changed := array_append(v_changed, 'countSource'); end if;
  if v_notes is distinct from v_old.notes then v_changed := array_append(v_changed, 'notes'); end if;
  if p_need is distinct from v_old.need then v_changed := array_append(v_changed, 'need'); end if;
  if coalesce(array_length(v_changed, 1), 0) = 0 then
    return v_old.version;
  end if;
  update public.budget_items set category_id = p_category, name = v_name, cost_mode = p_cost_mode,
      amount_minor = p_amount_minor, quantity = p_quantity, min_qty = p_min_qty, notes = v_notes,
      count_source = p_count_source, count_event_id = p_count_event, count_typed = p_count_typed,
      need = p_need
    where id = p_item returning version into v_version;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'budget_item', p_item, 'budget.item_updated',
            jsonb_build_object('changed', to_jsonb(v_changed)), v_wedding.revision);
  return v_version;
end;
$$;

revoke all on function public.create_budget_item(uuid, uuid, text, text, bigint, integer, integer, text, text, text, uuid, integer, text) from public, anon;
revoke all on function public.update_budget_item(uuid, uuid, integer, uuid, text, text, bigint, integer, integer, text, text, uuid, integer, text) from public, anon;
grant execute on function public.create_budget_item(uuid, uuid, text, text, bigint, integer, integer, text, text, text, uuid, integer, text) to authenticated;
grant execute on function public.update_budget_item(uuid, uuid, integer, uuid, text, text, bigint, integer, integer, text, text, uuid, integer, text) to authenticated;
