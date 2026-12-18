-- FLOW-3 (ADR-050): payment due dates reach the couple. A scheduled payment on an active booking that
-- is past due or due within a week, and not yet covered by recorded payments, is a computed Needs
-- attention item like an unpaid invoice. Its subject is the schedule row; dismissing it is stored the
-- same way, and only hides it while the row looks the same.

alter table public.attention_dismissals drop constraint attention_dismissals_kind_check;
alter table public.attention_dismissals add constraint attention_dismissals_kind_check check (kind in (
  'over_capacity', 'caterer_count', 'meals_missing', 'seats_missing',
  'venue_unused', 'vendor_unassigned', 'invoice_due', 'hold_ending', 'chosen_unbooked', 'payment_due'
));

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
  v_ok boolean;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if not app_private.can_manage_guests(p_wedding) then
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
  elsif p_kind = 'payment_due' then
    select exists (select 1 from public.payment_installments
      where id = p_subject and wedding_id = p_wedding) into v_ok;
  else
    raise exception 'invalid kind' using errcode = '22023';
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
