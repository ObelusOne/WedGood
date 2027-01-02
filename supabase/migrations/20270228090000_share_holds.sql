-- INTAKE-9 (ADR-082): sharing files and text from another app on an Android phone.
--
-- The installed app is a Web Share Target. Android posts what was shared to /share, where the
-- server checks the origin, sign-in and size and reads every file with the intake readers. The
-- person then picks a wedding, so what passed is held here for one hour, for that person only:
--  * A hold belongs to one signed-in user (never a wedding yet): its row is readable only by that
--    user, and its files sit in the private bucket `share-holds` under `<user>/<hold>/<n>`, with
--    no storage policy at all, so only the server (service role) reads or writes them.
--  * Holds are written only by the server (hold_share, service role), at most 5 open per user.
--  * The user moves a hold into one wedding where they manage documents (claim_share_hold). It
--    can go to one wedding only; claiming again into the same wedding is a retry. The files then
--    go through the ordinary intents, so every document rule, cap and audit applies unchanged.
--  * The server removes the files once the items exist, and removes expired holds' files.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('share-holds', 'share-holds', false, 10485760, array[
    'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain', 'text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ])
  on conflict (id) do update set public = false;

create table public.share_holds (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 hour',
  -- Shared title and text (a link is added to the text by the server). Capped as pasted text.
  title text check (title is null or char_length(title) between 1 and 300),
  body text check (body is null or char_length(body) between 1 and 50000),
  -- Files kept: [{name, mime, bytes, checksum}] in the order shared; stored at <user>/<id>/<index>.
  files jsonb not null default '[]'::jsonb
    check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) <= 10),
  -- Files refused by the readers: [{name, reason}], shown on the hold page, never stored.
  skipped jsonb not null default '[]'::jsonb
    check (jsonb_typeof(skipped) = 'array' and jsonb_array_length(skipped) <= 11),
  wedding_id uuid references public.weddings (id) on delete set null,
  claimed_at timestamptz,
  finished_at timestamptz,
  items integer check (items is null or items between 0 and 11),
  files_removed_at timestamptz,
  check (body is not null or jsonb_array_length(files) > 0 or jsonb_array_length(skipped) > 0),
  check (finished_at is null or claimed_at is not null)
);
create index share_holds_user_idx on public.share_holds (user_id, created_at);
create index share_holds_expiry_idx on public.share_holds (expires_at) where files_removed_at is null;

alter table public.share_holds enable row level security;
revoke all on public.share_holds from anon, authenticated;
grant select on public.share_holds to authenticated;
create policy share_holds_select_own on public.share_holds
  for select to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------------- server (service role)
-- Records a hold after the server has checked the request and stored the files. Refuses a sixth
-- open hold for the same user (P0001 'too many holds') under a per-user lock.
create function public.hold_share(
  p_id uuid,
  p_user uuid,
  p_title text,
  p_body text,
  p_files jsonb,
  p_skipped jsonb
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_open integer;
begin
  if p_id is null or p_user is null then
    raise exception 'invalid hold' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('share:' || p_user::text, 0));
  select count(*) into v_open from public.share_holds
    where user_id = p_user and finished_at is null and expires_at > now();
  if v_open >= 5 then
    raise exception 'too many holds' using errcode = 'P0001';
  end if;
  insert into public.share_holds (id, user_id, title, body, files, skipped)
    values (p_id, p_user, nullif(btrim(p_title), ''), nullif(p_body, ''),
            coalesce(p_files, '[]'::jsonb), coalesce(p_skipped, '[]'::jsonb));
  return p_id;
end;
$$;

-- ---------------------------------------------------------------- the person (authenticated)
-- Moves a hold into a wedding where the caller manages documents. One wedding per hold: a second
-- call with the same wedding is a retry (returns the hold), another wedding is refused (55000).
-- An expired or finished hold is refused (22023), as is someone else's (no such hold, 22023).
create function public.claim_share_hold(p_hold uuid, p_wedding uuid) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_hold public.share_holds;
begin
  if v_user is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_wedding is null or not app_private.can_manage_budget(p_wedding) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_hold from public.share_holds
    where id = p_hold and user_id = v_user for update;
  if not found or v_hold.finished_at is not null or v_hold.files_removed_at is not null
     or v_hold.expires_at <= now() then
    raise exception 'no such hold' using errcode = '22023';
  end if;
  if v_hold.claimed_at is not null then
    if v_hold.wedding_id is distinct from p_wedding then
      raise exception 'hold claimed elsewhere' using errcode = '55000';
    end if;
    return v_hold.id;
  end if;
  update public.share_holds set wedding_id = p_wedding, claimed_at = now() where id = p_hold;
  return p_hold;
end;
$$;

revoke all on function public.hold_share(uuid, uuid, text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.hold_share(uuid, uuid, text, text, jsonb, jsonb) to service_role;
revoke all on function public.claim_share_hold(uuid, uuid) from public, anon;
grant execute on function public.claim_share_hold(uuid, uuid) to authenticated;
