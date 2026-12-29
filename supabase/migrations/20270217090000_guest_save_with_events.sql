-- ADR-077 amendment (2026-12-28): Edit guest saves the guest's fields and their events together.
--
-- The Edit guest tray shows one checkbox per event. Ticking or unticking a box changes nothing
-- until Save changes, and then the guest's fields and every event change are saved in one
-- transaction: all of them, or none (a refused event refuses the edit, and the reverse).
--
-- No new rule is written here. Each part goes through the function that already owns it, so the
-- permissions, locks, checks and audit rows are the same as everywhere else:
--   * the fields: update_guest (version checked, 55000 when stale);
--   * ticked events: add_event_guests (no link is created or sent);
--   * unticked events without a link: set_event_guests (refuses, 55006, a guest who has a link
--     by now, so a link created since the form opened is never removed without its preview);
--   * unticked events with a link: remove_event_guest, with the link's place and version as the
--     person saw them in the removal preview (55000 when either has changed; 55006 for a live
--     multi-event link, which must be revoked first).
-- An event may appear in only one of the three lists, at most 12 in each (the event limit), and
-- every event must be this wedding's (42501).
create function public.update_guest_and_events(
  p_wedding uuid,
  p_guest_id uuid,
  p_expected_version integer,
  p_guest jsonb,
  p_add uuid[],
  p_remove uuid[],
  p_remove_links jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_add uuid[] := coalesce(p_add, '{}');
  v_remove uuid[] := coalesce(p_remove, '{}');
  v_links jsonb := coalesce(p_remove_links, '[]'::jsonb);
  v_link jsonb;
  v_link_events uuid[] := '{}';
  v_all uuid[];
  v_event uuid;
begin
  perform app_private.lock_wedding_for_guests(p_wedding);

  if jsonb_typeof(v_links) is distinct from 'array' or jsonb_array_length(v_links) > 12
     or cardinality(v_add) > 12 or cardinality(v_remove) > 12
     or array_position(v_add, null) is not null or array_position(v_remove, null) is not null then
    raise exception 'invalid guest events' using errcode = '22023';
  end if;
  for v_link in select value from jsonb_array_elements(v_links) loop
    -- "is distinct from", so a missing key (null) is refused rather than let through.
    if jsonb_typeof(v_link) is distinct from 'object'
       or jsonb_typeof(v_link -> 'event') is distinct from 'string'
       or jsonb_typeof(v_link -> 'member') is distinct from 'string'
       or jsonb_typeof(v_link -> 'version') is distinct from 'number' then
      raise exception 'invalid guest events' using errcode = '22023';
    end if;
    v_link_events := v_link_events || (v_link ->> 'event')::uuid;
  end loop;
  v_all := v_add || v_remove || v_link_events;
  if (select count(distinct e) from unnest(v_all) e) <> cardinality(v_all) then
    raise exception 'invalid guest events' using errcode = '22023';
  end if;
  if (select count(*) from public.events where wedding_id = p_wedding and id = any (v_all))
     <> cardinality(v_all) then
    raise exception 'not permitted' using errcode = '42501';
  end if;

  perform public.update_guest(p_wedding, p_guest_id, p_expected_version, p_guest);

  if cardinality(v_add) > 0 then
    perform public.add_event_guests(p_wedding, v_add, array[p_guest_id]);
  end if;
  foreach v_event in array v_remove loop
    perform public.set_event_guests(p_wedding, v_event, '{}', array[p_guest_id]);
  end loop;
  for v_link in select value from jsonb_array_elements(v_links) loop
    -- The place must still be this guest's, at this event, and active.
    if not exists (
      select 1 from public.invitation_members m
       where m.id = (v_link ->> 'member')::uuid and m.wedding_id = p_wedding
         and m.event_id = (v_link ->> 'event')::uuid and m.guest_id = p_guest_id and m.active
    ) then
      raise exception 'invitation changed, reload' using errcode = '55000';
    end if;
    perform public.remove_event_guest(
      p_wedding, (v_link ->> 'event')::uuid, (v_link ->> 'member')::uuid,
      (v_link ->> 'version')::integer);
  end loop;

  return jsonb_build_object(
    'added', cardinality(v_add),
    'removed', cardinality(v_remove) + jsonb_array_length(v_links));
end;
$$;
revoke all on function public.update_guest_and_events(uuid, uuid, integer, jsonb, uuid[], uuid[], jsonb)
  from public, anon;
grant execute on function public.update_guest_and_events(uuid, uuid, integer, jsonb, uuid[], uuid[], jsonb)
  to authenticated;
