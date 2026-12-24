-- RF-04B follow-up (ADR-060 amendment), after the owner's answer: Home shows the cover photo only
-- once it is published, and draft photos are for the people who edit the plan alone.
--   * site_cover_photo now reads the PUBLISHED snapshot and returns the site's slug beside the photo,
--     so Home draws it through the same public route as the website. Any member may ask (the photo is
--     already public); nothing is returned while the site is unpublished.
--   * site_draft_photo_prefix serves a draft photo (cover or story) only to those who edit the plan.

drop function public.site_cover_photo(uuid);
create function public.site_cover_photo(p_wedding uuid) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('slug', s.slug,
                            'id', s.published -> 'photos' -> 'cover' -> 'id',
                            'alt', s.published -> 'photos' -> 'cover' -> 'alt',
                            'w', s.published -> 'photos' -> 'cover' -> 'w',
                            'h', s.published -> 'photos' -> 'cover' -> 'h')
    from public.wedding_sites s
   where s.wedding_id = p_wedding and s.published is not null
     and s.published -> 'photos' ? 'cover' and app_private.is_member(p_wedding);
$$;
revoke all on function public.site_cover_photo(uuid) from public, anon;
grant execute on function public.site_cover_photo(uuid) to authenticated;

create or replace function public.site_draft_photo_prefix(p_wedding uuid, p_photo uuid) returns text
language sql stable
security definer
set search_path = ''
as $$
  select app_private.site_photo_prefix('draft', s.wedding_id, p_photo)
    from public.wedding_sites s
   where s.wedding_id = p_wedding and p_photo is not null
     and p_photo::text in (s.photos -> 'cover' ->> 'id', s.photos -> 'story' ->> 'id')
     and app_private.can_edit_plan(p_wedding);
$$;
