-- RF-03D follow-up from the independent review: a link that has passed its end date is not "a
-- link". The planner called such a household `has_link`, so the bulk page said it was fine while
-- nobody in it could reply.
--
-- Bulk links still cannot cover them: an expired invitation keeps its guests' places at that event
-- (one active place per guest per event), and silently replacing it would drop their replies. So
-- the planner now names the case, `expired`, and the page says it is left alone and why. (There is
-- no way yet in the app to move an invitation's end date; New link keeps the old date.)
-- Eligibility for `new` is unchanged. Same signature and return
-- type, so the function is replaced in place and keeps its grants (none to clients).

create or replace function app_private.bulk_link_plan(p_wedding uuid, p_event_ids uuid[])
returns table (
  g_key text,
  g_household uuid,
  g_label text,
  g_status text,
  g_guest_ids uuid[],
  g_guest_names text[],
  g_plus_one boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with people as (
    select g.id, g.full_name, g.household_id,
           -- Named by a guest as their plus-one (not chosen by the couple), here or at another event.
           ('plus-one' = any (g.tags)
            or exists (select 1 from public.invitation_members m
                        where m.guest_id = g.id and m.wedding_id = p_wedding and m.is_plus_one)) as plus,
           exists (select 1 from public.invitation_members m
                    where m.guest_id = g.id and m.wedding_id = p_wedding
                      and m.event_id = any (p_event_ids)) as ever,
           exists (select 1 from public.invitation_members m
                    where m.guest_id = g.id and m.wedding_id = p_wedding
                      and m.event_id = any (p_event_ids) and m.active) as live,
           -- A place on an invitation whose link still works (not revoked, not past its end date).
           exists (select 1 from public.invitation_members m
                     join public.invitations i on i.id = m.invitation_id and i.wedding_id = m.wedding_id
                    where m.guest_id = g.id and m.wedding_id = p_wedding
                      and m.event_id = any (p_event_ids) and m.active
                      and i.revoked_at is null and i.expires_at > now()) as working
      from public.guests g
     where g.wedding_id = p_wedding and g.archived_at is null
  ),
  homes as (
    select h.id, h.name,
           exists (select 1 from public.invitations i
                    where i.wedding_id = p_wedding and i.household_id = h.id
                      and i.event_id = any (p_event_ids) and i.revoked_at is null
                      and i.expires_at > now()) as working_link,
           exists (select 1 from public.invitations i
                    where i.wedding_id = p_wedding and i.household_id = h.id
                      and i.event_id = any (p_event_ids) and i.revoked_at is null) as unrevoked_link,
           exists (select 1 from public.invitations i
                    where i.wedding_id = p_wedding and i.household_id = h.id
                      and i.event_id = any (p_event_ids)) as any_link
      from public.households h
     where h.wedding_id = p_wedding and h.archived_at is null
  )
  select 'h:' || h.id::text, h.id, h.name,
         case
           when h.working_link then 'has_link'
           when h.unrevoked_link then 'expired'
           when h.any_link then 'revoked_before'
           when count(*) filter (where not p.ever) = 0 then 'has_link'
           when count(*) filter (where not p.ever) > 12 then 'too_large'
           else 'new'
         end,
         coalesce(array_agg(p.id order by p.full_name, p.id) filter (where not p.ever), '{}'),
         coalesce(array_agg(p.full_name order by p.full_name, p.id) filter (where not p.ever), '{}'),
         coalesce(bool_or(p.plus) filter (where not p.ever), false)
    from homes h
    join people p on p.household_id = h.id
   group by h.id, h.name, h.working_link, h.unrevoked_link, h.any_link
  union all
  select 'g:' || p.id::text, null::uuid, p.full_name,
         case
           when not p.ever then 'new'
           when p.working then 'has_link'
           when p.live then 'expired'
           else 'revoked_before'
         end,
         case when not p.ever then array[p.id] else '{}'::uuid[] end,
         case when not p.ever then array[p.full_name] else '{}'::text[] end,
         p.plus and not p.ever
    from people p
   where p.household_id is null
  order by 3, 1;
$$;
revoke all on function app_private.bulk_link_plan(uuid, uuid[]) from public, anon, authenticated;
