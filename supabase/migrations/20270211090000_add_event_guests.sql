-- ADR-075 (EVT-2): put the same guests on several events' guest lists at once, in one
-- transaction ("Add to events…" on the guest list, and adding the final list to events). Each
-- event goes through set_event_guests, so the rules and audit are the same: every id this
-- wedding's (42501), an archived guest refused unless already on that list (55000), a retry
-- changes nothing. Up to 12 events (the event limit) and 2,000 guests. Creates no link.
create function public.add_event_guests(p_wedding uuid, p_events uuid[], p_guests uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_events uuid[];
  v_event uuid;
  v_result jsonb;
  v_total integer := 0;
  v_by_event jsonb := '[]'::jsonb;
begin
  perform app_private.lock_wedding_for_guests(p_wedding);
  select array_agg(distinct e) into v_events from unnest(coalesce(p_events, '{}')) e;
  if v_events is null or cardinality(v_events) > 12 or array_position(v_events, null) is not null
     or coalesce(cardinality(p_guests), 0) not between 1 and 2000 then
    raise exception 'invalid event guests' using errcode = '22023';
  end if;
  if (select count(*) from public.events where wedding_id = p_wedding and id = any (v_events))
     <> cardinality(v_events) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  foreach v_event in array v_events loop
    v_result := public.set_event_guests(p_wedding, v_event, p_guests, '{}');
    v_total := v_total + (v_result ->> 'added')::integer;
    v_by_event := v_by_event || jsonb_build_object('event', v_event, 'added', (v_result ->> 'added')::integer);
  end loop;
  return jsonb_build_object('added', v_total, 'events', v_by_event);
end;
$$;
revoke all on function public.add_event_guests(uuid, uuid[], uuid[]) from public, anon;
grant execute on function public.add_event_guests(uuid, uuid[], uuid[]) to authenticated;
