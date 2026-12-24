-- RF-04B couple photos on the guest website (ADR-060, decision D5).
--
-- Rules:
--  * A website holds at most two photos: a "cover" for the top of the page and an optional "story"
--    photo. They live beside the draft, in `wedding_sites.photos`, not inside the `draft` document, so
--    saving the text can never drop or change a photo and the draft's allowlist stays text only.
--  * The bytes are never stored as uploaded. The app re-encodes each photo (orientation applied,
--    metadata dropped) into three WebP sizes and stores only those, in one PRIVATE bucket with no
--    client policy at all: only the service role reads or writes it.
--      draft/{wedding}/{photo}/{480|960|1600}.webp       the couple's private copy
--      published/{wedding}/{photo}/{480|960|1600}.webp   a copy made at Publish
--  * Publishing needs the published copies to exist, then snapshots the photo (id, alt text and size
--    only; never the rights answer) into the published document. The public photo route serves a
--    photo only while the live snapshot names it, so Unpublish (which clears the snapshot) ends
--    access in the same transaction. Deleting the published objects afterwards is housekeeping.
--  * Every photo needs alt text and a rights answer ("own" or "permission"); both are checked here,
--    so a direct RPC call cannot store a photo the editor would refuse.
--  * Photo changes bump the site `version` and `draft_rev`, so Publish still publishes exactly what
--    the editor last saw, and "unpublished changes" shows.

alter table public.wedding_sites
  add column photos jsonb not null default '{}'::jsonb
    check (jsonb_typeof(photos) = 'object' and pg_column_size(photos) <= 4000);

grant select (photos) on public.wedding_sites to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('wedding-site-photos', 'wedding-site-photos', false, 3145728, array['image/webp'])
  on conflict (id) do nothing;

-- ---------------------------------------------------------------- helpers
create function app_private.site_photo_prefix(p_place text, p_wedding uuid, p_photo uuid) returns text
language sql immutable
set search_path = ''
as $$
  select p_place || '/' || p_wedding::text || '/' || p_photo::text || '/';
$$;
revoke all on function app_private.site_photo_prefix(text, uuid, uuid) from public, anon, authenticated;

-- True when all three sizes exist in one place ("draft" or "published").
create function app_private.site_photo_stored(p_place text, p_wedding uuid, p_photo uuid) returns boolean
language sql stable
set search_path = ''
as $$
  select (select count(*) from storage.objects o
           where o.bucket_id = 'wedding-site-photos'
             and o.name in (app_private.site_photo_prefix(p_place, p_wedding, p_photo) || '480.webp',
                            app_private.site_photo_prefix(p_place, p_wedding, p_photo) || '960.webp',
                            app_private.site_photo_prefix(p_place, p_wedding, p_photo) || '1600.webp')) = 3;
$$;
revoke all on function app_private.site_photo_stored(text, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- RPCs (editors)
-- Sets or replaces a photo, or changes the alt text of the one already there (same p_photo).
-- Returns the id of the photo this replaced, so the app can delete its private copies; else null.
create function public.set_site_photo(
  p_wedding uuid, p_expected_version integer, p_slot text, p_photo uuid,
  p_alt text, p_rights text, p_width integer, p_height integer
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_old public.wedding_sites%rowtype;
  v_alt text := regexp_replace(btrim(coalesce(p_alt, '')), '\s+', ' ', 'g');
  v_before uuid;
begin
  v_wedding := app_private.lock_wedding_for_plan(p_wedding);
  if p_slot is null or p_slot not in ('cover', 'story') or p_photo is null
     or char_length(v_alt) not between 1 and 200 or v_alt ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]'
     or p_rights is null or p_rights not in ('own', 'permission')
     or p_width is null or p_width not between 1 and 10000
     or p_height is null or p_height not between 1 and 10000 then
    raise exception 'invalid photo' using errcode = '22023';
  end if;
  select * into v_old from public.wedding_sites where wedding_id = p_wedding for update;
  if not found or v_old.version <> p_expected_version then
    raise exception 'site changed, reload' using errcode = '55000';
  end if;
  -- Another slot already uses this photo, or the private copies are not all there.
  if (v_old.photos -> (case p_slot when 'cover' then 'story' else 'cover' end) ->> 'id') = p_photo::text
     or not app_private.site_photo_stored('draft', p_wedding, p_photo) then
    raise exception 'invalid photo' using errcode = '22023';
  end if;
  v_before := nullif(v_old.photos -> p_slot ->> 'id', '')::uuid;
  update public.wedding_sites
    set photos = photos || jsonb_build_object(p_slot, jsonb_build_object(
          'id', p_photo, 'alt', v_alt, 'w', p_width, 'h', p_height, 'rights', p_rights)),
        version = version + 1,
        draft_rev = draft_rev + 1
    where id = v_old.id;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'wedding_site', v_old.id, 'wedding_site.photo_set',
            jsonb_build_object('slot', p_slot, 'rights', p_rights,
                               'replaced', v_before is not null and v_before <> p_photo),
            v_wedding.revision);
  return case when v_before is distinct from p_photo then v_before end;
end;
$$;

-- Removes a photo from the draft. Returns its id so the app can delete its private copies.
create function public.remove_site_photo(p_wedding uuid, p_expected_version integer, p_slot text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_old public.wedding_sites%rowtype;
  v_before uuid;
begin
  v_wedding := app_private.lock_wedding_for_plan(p_wedding);
  if p_slot is null or p_slot not in ('cover', 'story') then
    raise exception 'invalid photo' using errcode = '22023';
  end if;
  select * into v_old from public.wedding_sites where wedding_id = p_wedding for update;
  if not found or v_old.version <> p_expected_version then
    raise exception 'site changed, reload' using errcode = '55000';
  end if;
  v_before := nullif(v_old.photos -> p_slot ->> 'id', '')::uuid;
  if v_before is null then
    return null;
  end if;
  update public.wedding_sites
    set photos = photos - p_slot, version = version + 1, draft_rev = draft_rev + 1
    where id = v_old.id;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'wedding_site', v_old.id, 'wedding_site.photo_removed',
            jsonb_build_object('slot', p_slot), v_wedding.revision);
  return v_before;
end;
$$;

revoke all on function public.set_site_photo(uuid, integer, text, uuid, text, text, integer, integer) from public, anon;
revoke all on function public.remove_site_photo(uuid, integer, text) from public, anon;
grant execute on function public.set_site_photo(uuid, integer, text, uuid, text, text, integer, integer) to authenticated;
grant execute on function public.remove_site_photo(uuid, integer, text) to authenticated;

-- ---------------------------------------------------------------- publishing
-- Same as the live publish_site, plus the photos: the published copies must exist, and the snapshot
-- carries each photo's id, alt text and size (never the rights answer or any storage path).
create or replace function public.publish_site(p_wedding uuid, p_expected_version integer, p_slug text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_old public.wedding_sites%rowtype;
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_version integer;
  v_snapshot jsonb;
  v_photo record;
begin
  v_wedding := app_private.lock_wedding_for_publish(p_wedding);
  select * into v_old from public.wedding_sites where wedding_id = p_wedding for update;
  if not found or v_old.version <> p_expected_version then
    raise exception 'site changed, reload' using errcode = '55000';
  end if;
  if not app_private.site_slug_ok(v_slug) or not app_private.site_draft_ok(v_old.draft, p_wedding) then
    raise exception 'invalid site' using errcode = '22023';
  end if;
  v_snapshot := app_private.site_snapshot(p_wedding, v_old.draft);
  if v_old.photos <> '{}'::jsonb then
    for v_photo in select k as slot, v from jsonb_each(v_old.photos) as t(k, v) loop
      if not app_private.site_photo_stored('published', p_wedding, (v_photo.v ->> 'id')::uuid) then
        raise exception 'photo not ready' using errcode = '22023';
      end if;
    end loop;
    v_snapshot := v_snapshot || jsonb_build_object('photos', (
      select jsonb_object_agg(t.k, jsonb_build_object(
               'id', t.v ->> 'id', 'alt', t.v ->> 'alt', 'w', t.v -> 'w', 'h', t.v -> 'h'))
        from jsonb_each(v_old.photos) as t(k, v)));
  end if;
  update public.wedding_sites
    set slug = v_slug,
        published = v_snapshot,
        published_at = now(),
        published_draft_rev = v_old.draft_rev,
        version = version + 1
    where id = v_old.id returning version into v_version;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'wedding_site', v_old.id, 'wedding_site.published',
            jsonb_build_object('slugChanged', v_old.slug is distinct from v_slug), v_wedding.revision);
  return v_version;
end;
$$;

-- ---------------------------------------------------------------- reads
-- Public (service role only): where a published photo's files are, or null when the live snapshot
-- does not name it. Unpublished, unknown and replaced photos all look the same.
create function public.public_site_photo(p_slug text, p_photo uuid) returns text
language sql stable
security definer
set search_path = ''
as $$
  select app_private.site_photo_prefix('published', s.wedding_id, p_photo)
    from public.wedding_sites s
   where s.slug = lower(coalesce(p_slug, '')) and s.published is not null
     and p_photo is not null
     and p_photo::text in (s.published -> 'photos' -> 'cover' ->> 'id',
                           s.published -> 'photos' -> 'story' ->> 'id');
$$;
revoke all on function public.public_site_photo(text, uuid) from public, anon, authenticated;
grant execute on function public.public_site_photo(text, uuid) to service_role;

-- Signed-in members: where a DRAFT photo's files are. Every member may see the cover (Home shows it
-- beside the wedding's name); the story photo is for those who edit the plan. Null otherwise.
create function public.site_draft_photo_prefix(p_wedding uuid, p_photo uuid) returns text
language sql stable
security definer
set search_path = ''
as $$
  select app_private.site_photo_prefix('draft', s.wedding_id, p_photo)
    from public.wedding_sites s
   where s.wedding_id = p_wedding and p_photo is not null
     and ((s.photos -> 'cover' ->> 'id' = p_photo::text and app_private.is_member(p_wedding))
          or (s.photos -> 'story' ->> 'id' = p_photo::text and app_private.can_edit_plan(p_wedding)));
$$;
revoke all on function public.site_draft_photo_prefix(uuid, uuid) from public, anon;
grant execute on function public.site_draft_photo_prefix(uuid, uuid) to authenticated;

-- Signed-in members: the draft cover photo for Home's hero, or null.
create function public.site_cover_photo(p_wedding uuid) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', s.photos -> 'cover' -> 'id', 'alt', s.photos -> 'cover' -> 'alt',
                            'w', s.photos -> 'cover' -> 'w', 'h', s.photos -> 'cover' -> 'h')
    from public.wedding_sites s
   where s.wedding_id = p_wedding and s.photos ? 'cover' and app_private.is_member(p_wedding);
$$;
revoke all on function public.site_cover_photo(uuid) from public, anon;
grant execute on function public.site_cover_photo(uuid) to authenticated;

-- ---------------------------------------------------------------- guest RSVP pages
-- The two guest projections also return the published cover photo (id, alt text, size), for the
-- confirmation. It is null while the site is unpublished or has none, like 'siteSlug'.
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
  v_def := app_private.swap_once(v_def, $o$    'label', i.label,$o$,
    $n$    'coverPhoto', (select s.published -> 'photos' -> 'cover' from public.wedding_sites s
                    where s.wedding_id = i.wedding_id and s.published is not null),
    'label', i.label,$n$);
  execute v_def;
end;
$$;

do $$
declare
  v_def text := pg_get_functiondef('app_private.rsvp_party_projection(uuid)'::regprocedure);
begin
  v_def := app_private.swap_once(v_def, $o$    'label', p.label,$o$,
    $n$    'coverPhoto', (select s.published -> 'photos' -> 'cover' from public.wedding_sites s
                    where s.wedding_id = p.wedding_id and s.published is not null),
    'label', p.label,$n$);
  v_def := app_private.swap_once(v_def, $o$- 'guestTitle' - 'siteSlug')$o$,
    $n$- 'guestTitle' - 'siteSlug' - 'coverPhoto')$n$);
  execute v_def;
end;
$$;

drop function app_private.swap_once(text, text, text);
