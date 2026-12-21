-- RF-03C (decision D6): a start time on each event, and what a guest's RSVP page may now say about
-- it. Allowlist changes to the two guest projections are listed below; nothing private is added.
--
--   * events.start_time: an optional wall-clock time ("18:00") read in the event's own effective
--     zone, so the calendar file can carry a real time. Null means no time was set and the guest's
--     calendar file keeps an all-day entry. It is written only through create_event/update_event
--     (same permission and version check as the rest of the event); an update that omits the key
--     keeps the stored time, as it does for the zone.
--   * rsvp_projection (single link and each event of a party link) adds, per event:
--       'startTime'  "HH:MM" or null
--       'place'      {name, address} of the event's venue, or null. Only a venue the couple has BOOKED
--                    and not archived is named: a venue still being considered is tentative (ADR-049)
--                    and is never shown to a guest. The address is the street address and locality
--                    only: no phone, notes, capacity, prices or space.
--     and, once per reply: 'partnerOne', 'partnerTwo' (the couple's names, for the page title) and
--     'siteSlug' (the slug of the guest website when it is published, else null).
--   * rsvp_party_projection returns the same three top-level keys once and strips them from each
--     event, as it already does for the wedding name.
--
-- The functions are swapped in place from their live definitions (each anchor asserted exactly
-- once), the technique the lodging and details migrations use, so no other line can drift.

alter table public.events
  add column start_time time
    check (start_time is null or date_trunc('minute', start_time) = start_time);

create function app_private.swap_once(p_def text, p_old text, p_new text) returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if (length(p_def) - length(replace(p_def, p_old, ''))) <> length(p_old) then
    raise exception 'anchor not found exactly once: %', left(p_old, 60);
  end if;
  return replace(p_def, p_old, p_new);
end;
$$;
revoke all on function app_private.swap_once(text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- the event editor accepts a start time
do $$
declare
  v_def text := pg_get_functiondef('app_private.event_ok(jsonb)'::regprocedure);
begin
  v_def := app_private.swap_once(v_def, $o$'planningBasis', 'timeZone'] loop$o$,
                                        $n$'planningBasis', 'timeZone', 'startTime'] loop$n$);
  v_def := app_private.swap_once(v_def, $o$return true;
exception when others then$o$, $n$n := app_private.jtext(j, 'startTime');
  if n is not null and (n !~ '^([01]\d|2[0-3]):[0-5]\d$') then
    return false;
  end if;
  return true;
exception when others then$n$);
  execute v_def;
end;
$$;

do $$
declare
  v_def text := pg_get_functiondef('public.create_event(uuid, jsonb, text)'::regprocedure);
begin
  v_def := app_private.swap_once(v_def, $o$invitations_final, time_zone)$o$,
                                        $n$invitations_final, time_zone, start_time)$n$);
  v_def := app_private.swap_once(v_def, $o$app_private.jtext(p_event, 'timeZone'))
    returning id into v_id;$o$, $n$app_private.jtext(p_event, 'timeZone'),
            (app_private.jtext(p_event, 'startTime'))::time)
    returning id into v_id;$n$);
  execute v_def;
end;
$$;

do $$
declare
  v_def text := pg_get_functiondef('public.update_event(uuid, uuid, integer, jsonb)'::regprocedure);
begin
  v_def := app_private.swap_once(v_def, $o$  v_zone text;
$o$, $n$  v_zone text;
  v_start time;
$n$);
  v_def := app_private.swap_once(v_def,
    $o$v_zone := case when p_event ? 'timeZone' then app_private.jtext(p_event, 'timeZone') else v_old.time_zone end;$o$,
    $n$v_zone := case when p_event ? 'timeZone' then app_private.jtext(p_event, 'timeZone') else v_old.time_zone end;
  -- Absent key keeps the stored start time; present (even blank or null) sets it.
  v_start := case when p_event ? 'startTime' then (app_private.jtext(p_event, 'startTime'))::time else v_old.start_time end;$n$);
  v_def := app_private.swap_once(v_def,
    $o$if v_zone is distinct from v_old.time_zone then v_changed := array_append(v_changed, 'timeZone'); end if;$o$,
    $n$if v_zone is distinct from v_old.time_zone then v_changed := array_append(v_changed, 'timeZone'); end if;
  if v_start is distinct from v_old.start_time then v_changed := array_append(v_changed, 'startTime'); end if;$n$);
  v_def := app_private.swap_once(v_def, $o$time_zone = v_zone, version = version + 1$o$,
                                        $n$time_zone = v_zone, start_time = v_start, version = version + 1$n$);
  execute v_def;
end;
$$;

-- ---------------------------------------------------------------- the guest projections
do $$
declare
  v_def text := pg_get_functiondef('app_private.rsvp_projection(uuid)'::regprocedure);
begin
  v_def := app_private.swap_once(v_def, $o$'weddingName', w.name,$o$,
    $n$'weddingName', w.name,
    'partnerOne', w.partner_one_name,
    'partnerTwo', w.partner_two_name,
    'siteSlug', (select s.slug from public.wedding_sites s
                  where s.wedding_id = i.wedding_id and s.published is not null),$n$);
  v_def := app_private.swap_once(v_def, $o$'timezone', coalesce(e.time_zone, w.timezone)),$o$,
    $n$'timezone', coalesce(e.time_zone, w.timezone),
                                'startTime', to_char(e.start_time, 'HH24:MI'),
                                'place', (select jsonb_build_object('name', c.name,
                                            'address', nullif(btrim(concat_ws(', ', c.street_address, c.locality_name)), ''))
                                            from public.event_locations l
                                            join public.candidates c
                                              on c.wedding_id = l.wedding_id and c.id = l.candidate_id
                                           where l.event_id = e.id and l.wedding_id = i.wedding_id
                                             and c.stage = 'booked' and c.archived_at is null)),$n$);
  execute v_def;
end;
$$;

do $$
declare
  v_def text := pg_get_functiondef('app_private.rsvp_party_projection(uuid)'::regprocedure);
begin
  v_def := app_private.swap_once(v_def, $o$'weddingName', w.name,$o$,
    $n$'weddingName', w.name,
     'partnerOne', w.partner_one_name,
     'partnerTwo', w.partner_two_name,
     'siteSlug', (select s.slug from public.wedding_sites s
                   where s.wedding_id = p.wedding_id and s.published is not null),$n$);
  v_def := app_private.swap_once(v_def, $o$- 'workspaceId' - 'weddingName' - 'label')$o$,
    $n$- 'workspaceId' - 'weddingName' - 'label' - 'partnerOne' - 'partnerTwo' - 'siteSlug')$n$);
  execute v_def;
end;
$$;

drop function app_private.swap_once(text, text, text);
