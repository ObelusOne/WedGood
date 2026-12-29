-- Pin a note or comment to the top of its thread. Any active member may pin or unpin (the thread is
-- shared); pinning never edits the text, so it does not bump the version or mark it edited.

alter table public.comments add column pinned_at timestamptz;

create function public.set_comment_pinned(p_wedding uuid, p_comment uuid, p_pinned boolean) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_old public.comments%rowtype;
begin
  v_wedding := app_private.lock_wedding_for_member(p_wedding);
  select * into v_old from public.comments where id = p_comment and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if (v_old.pinned_at is not null) = coalesce(p_pinned, false) then
    return;
  end if;
  update public.comments
    set pinned_at = case when p_pinned then now() else null end
    where id = p_comment;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'comment', p_comment,
            case when p_pinned then 'comment.pinned' else 'comment.unpinned' end,
            jsonb_build_object('subject_kind', v_old.subject_kind), v_wedding.revision);
end;
$$;
revoke all on function public.set_comment_pinned(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_comment_pinned(uuid, uuid, boolean) to authenticated;

drop function public.list_comments(uuid, text, uuid);
create function public.list_comments(p_wedding uuid, p_kind text, p_subject uuid)
returns table (
  id uuid,
  body text,
  author_name text,
  is_mine boolean,
  version integer,
  created_at timestamptz,
  edited_at timestamptz,
  pinned_at timestamptz
)
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if not app_private.is_member(p_wedding) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  return query
    select c.id, c.body, p.display_name, c.author_id is not distinct from (select auth.uid()),
           c.version, c.created_at, c.edited_at, c.pinned_at
    from public.comments c
    left join public.profiles p on p.user_id = c.author_id
    where c.wedding_id = p_wedding and c.subject_kind = p_kind and c.subject_id = p_subject
    order by (c.pinned_at is null), c.pinned_at desc, c.created_at, c.id
    limit 500;
end;
$$;
revoke all on function public.list_comments(uuid, text, uuid) from public, anon;
grant execute on function public.list_comments(uuid, text, uuid) to authenticated;
