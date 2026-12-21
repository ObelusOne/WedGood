-- Needs attention: dismissing or showing an item again needs the area the item is about, not always
-- the guest list. Guest and seating items need guests, venue and vendor items need vendors, invoice
-- and payment items need budget. Owner and partner hold every area; an editor holds what the owner
-- granted. src/domain/attention/attention.ts (ATTENTION_CAPABILITY) mirrors this map for the UI.
-- handle_attention_item is unchanged: its only kind, seats_released, is a guest item.

-- The area for a kind, or null for a kind that does not exist.
create function app_private.attention_area(p_kind text) returns text
language sql immutable
set search_path = ''
as $$
  select case
    when p_kind in ('over_capacity', 'caterer_count', 'meals_missing', 'seats_missing', 'seats_released')
      then 'guests'
    when p_kind in ('venue_unused', 'vendor_unassigned', 'hold_ending', 'chosen_unbooked') then 'vendors'
    when p_kind in ('invoice_due', 'payment_due') then 'budget'
  end;
$$;
revoke all on function app_private.attention_area(text) from public, anon;
grant execute on function app_private.attention_area(text) to authenticated;

create or replace function public.dismiss_attention(
  p_wedding uuid,
  p_kind text,
  p_subject uuid,
  p_fingerprint text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_fp text := btrim(coalesce(p_fingerprint, ''));
  v_area text := app_private.attention_area(p_kind);
  v_ok boolean;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if v_area is null or p_kind = 'seats_released' then
    raise exception 'invalid kind' using errcode = '22023';
  end if;
  if not app_private.has_area(p_wedding, v_area) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if char_length(v_fp) not between 1 and 80 then
    raise exception 'invalid fingerprint' using errcode = '22023';
  end if;
  if p_kind in ('over_capacity', 'caterer_count', 'meals_missing', 'seats_missing') then
    select exists (select 1 from public.events where id = p_subject and wedding_id = p_wedding) into v_ok;
  elsif p_kind = 'venue_unused' then
    select exists (select 1 from public.candidates
      where id = p_subject and wedding_id = p_wedding and kind = 'venue') into v_ok;
  elsif p_kind = 'vendor_unassigned' then
    select exists (select 1 from public.candidates
      where id = p_subject and wedding_id = p_wedding and kind = 'vendor') into v_ok;
  elsif p_kind in ('hold_ending', 'chosen_unbooked') then
    select exists (select 1 from public.candidates
      where id = p_subject and wedding_id = p_wedding) into v_ok;
  elsif p_kind = 'invoice_due' then
    select exists (select 1 from public.invoices where id = p_subject and wedding_id = p_wedding) into v_ok;
  else
    select exists (select 1 from public.payment_installments
      where id = p_subject and wedding_id = p_wedding) into v_ok;
  end if;
  if not v_ok then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  -- A wedding keeps a bounded number of dismissals, so the table cannot grow without limit.
  if (select count(*) from public.attention_dismissals where wedding_id = p_wedding) >= 500
     and not exists (select 1 from public.attention_dismissals
                     where wedding_id = p_wedding and kind = p_kind and subject_id = p_subject) then
    raise exception 'too many dismissals' using errcode = '22023';
  end if;
  -- Same fingerprint again changes nothing and writes nothing.
  insert into public.attention_dismissals (wedding_id, kind, subject_id, fingerprint, dismissed_by)
    values (p_wedding, p_kind, p_subject, v_fp, v_user)
    on conflict (wedding_id, kind, subject_id) do update
      set fingerprint = excluded.fingerprint, dismissed_by = excluded.dismissed_by, dismissed_at = now()
      where public.attention_dismissals.fingerprint is distinct from excluded.fingerprint
    returning id into v_id;
  if v_id is not null then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'attention', p_subject, 'attention.dismissed',
              jsonb_build_object('kind', p_kind),
              (select revision from public.weddings where id = p_wedding));
  end if;
end;
$$;

create or replace function public.restore_attention(p_wedding uuid, p_kind text, p_subject uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_area text := app_private.attention_area(p_kind);
  v_id uuid;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if v_area is null then
    raise exception 'invalid kind' using errcode = '22023';
  end if;
  if not app_private.has_area(p_wedding, v_area) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  delete from public.attention_dismissals
    where wedding_id = p_wedding and kind = p_kind and subject_id = p_subject
    returning id into v_id;
  if v_id is not null then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'attention', p_subject, 'attention.restored',
              jsonb_build_object('kind', p_kind),
              (select revision from public.weddings where id = p_wedding));
  end if;
end;
$$;
