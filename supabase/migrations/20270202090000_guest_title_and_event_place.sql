-- RF-03 follow-up (ADR-057 amendment), after the owner's review of the first RF-03 migration.
--
--   * weddings.guest_title: the name shown at the top of the guest RSVP pages, its own field. It is
--     set from the website's "Appearance for guests" panel, which pre-fills it with the couple's
--     names. While it is null the guest views fall back to "Partner & Partner" (when both partner
--     names are set) and then to the wedding's name, so a wedding that never sets it still reads
--     well. set_guest_title uses the same permission as the guest theme (owners and partners: it
--     changes what the public sees), takes effect at once, does not bump the wedding's version (an
--     open Wedding Details form is not made stale) and writes an audit row without the text.
--   * The two guest projections return 'guestTitle' (the resolved text) in place of 'partnerOne'
--     and 'partnerTwo', so a guest page never learns a partner name the couple did not choose to
--     show.
--   * 'place' now follows the event's own location: guests are invited to the event and need to know
--     where it is. It is hidden only for a venue the couple has since declined, cancelled or
--     archived. (The first migration showed a venue only once booked.)
-- The projection functions are swapped from their live definitions, each anchor asserted once.

alter table public.weddings
  add column guest_title text
    check (guest_title is null or (char_length(guest_title) between 1 and 80
                                   and guest_title = btrim(guest_title)));

-- A change to guest_title alone is presentation, like guest_theme: it does not touch version.
drop trigger weddings_touch on public.weddings;
create trigger weddings_touch before update on public.weddings
  for each row
  when ((old.guest_theme is not distinct from new.guest_theme
         and old.guest_title is not distinct from new.guest_title)
        or (to_jsonb(old) - 'guest_theme' - 'guest_title')
           is distinct from (to_jsonb(new) - 'guest_theme' - 'guest_title'))
  execute function app_private.touch_updated_at();

create function public.set_guest_title(p_wedding uuid, p_title text) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_old public.weddings%rowtype;
  v_new text := nullif(regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g'), '');
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  -- Lock, then authorize. Non-members and unknown ids get the same error.
  select * into v_old from public.weddings where id = p_wedding for update;
  if not found or not app_private.can_publish_site(p_wedding) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_new is not null and char_length(v_new) > 80 then
    raise exception 'title too long' using errcode = '22023';
  end if;
  if v_old.guest_title is not distinct from v_new then
    return v_new;
  end if;
  update public.weddings set guest_title = v_new where id = p_wedding;
  -- The text itself stays out of the audit trail; only that it was set or cleared is recorded.
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'wedding', p_wedding, 'wedding.guest_title_changed',
            jsonb_build_object('set', v_new is not null), v_old.revision);
  return v_new;
end;
$$;
revoke all on function public.set_guest_title(uuid, text) from public, anon;
grant execute on function public.set_guest_title(uuid, text) to authenticated;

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

do $$
declare
  v_def text := pg_get_functiondef('app_private.rsvp_projection(uuid)'::regprocedure);
begin
  v_def := app_private.swap_once(v_def, $o$'partnerOne', w.partner_one_name,
    'partnerTwo', w.partner_two_name,$o$,
    $n$'guestTitle', coalesce(w.guest_title,
                              case when w.partner_one_name is not null and w.partner_two_name is not null
                                   then w.partner_one_name || ' & ' || w.partner_two_name end,
                              w.name),$n$);
  v_def := app_private.swap_once(v_def, $o$and c.stage = 'booked' and c.archived_at is null)),$o$,
    $n$and c.stage not in ('declined', 'cancelled') and c.archived_at is null)),$n$);
  execute v_def;
end;
$$;

do $$
declare
  v_def text := pg_get_functiondef('app_private.rsvp_party_projection(uuid)'::regprocedure);
begin
  v_def := app_private.swap_once(v_def, $o$'partnerOne', w.partner_one_name,
     'partnerTwo', w.partner_two_name,$o$,
    $n$'guestTitle', coalesce(w.guest_title,
                               case when w.partner_one_name is not null and w.partner_two_name is not null
                                    then w.partner_one_name || ' & ' || w.partner_two_name end,
                               w.name),$n$);
  v_def := app_private.swap_once(v_def, $o$- 'partnerOne' - 'partnerTwo' - 'siteSlug')$o$,
    $n$- 'guestTitle' - 'siteSlug')$n$);
  execute v_def;
end;
$$;

drop function app_private.swap_once(text, text, text);
