-- INV-4 (ADR-078): share prepared invitations by hand. The couple ticks prepared invitations (no
-- link yet) and the app makes each one's link at that moment, for them to copy, download or print.
-- The raw tokens are made on the server, shown once and never stored: only their digests arrive
-- here. Each shared invitation is marked "shared by hand" (ADR-028), so its guests move from Not
-- sent yet to Waiting. All or nothing: anything that changed since the list was read (a link was
-- made, it was revoked, its version moved, it ended) refuses the whole call with 40001, and nothing
-- is made. Same permission as making one link (the guests grant), under the guests lock.

create or replace function public.share_invitations_by_hand(
  p_wedding uuid,
  p_items jsonb,
  p_idempotency_key text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_prior uuid;
  v_batch uuid := gen_random_uuid();
  v_item jsonb;
  v_kind text;
  v_id uuid;
  v_version integer;
  v_hash text;
  v_inv public.invitations%rowtype;
  v_party public.invitation_parties%rowtype;
  v_invitations integer := 0;
  v_parties integer := 0;
begin
  v_wedding := app_private.lock_wedding_for_guests(p_wedding);
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128
     or p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) not between 1 and 200 then
    raise exception 'invalid share' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) is distinct from 'object'
       or (v_item ->> 'kind') is distinct from 'event' and (v_item ->> 'kind') is distinct from 'party'
       or (v_item ->> 'id') is null
       or (v_item ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(v_item -> 'version') is distinct from 'number'
       or (v_item ->> 'version') !~ '^[0-9]{1,9}$'
       or (v_item ->> 'hash') is null or (v_item ->> 'hash') !~ '^[0-9a-f]{64}$' then
      raise exception 'invalid share' using errcode = '22023';
    end if;
  end loop;
  if (select count(distinct (x ->> 'kind') || ':' || (x ->> 'id')) from jsonb_array_elements(p_items) x)
       <> jsonb_array_length(p_items)
     or (select count(distinct x ->> 'hash') from jsonb_array_elements(p_items) x)
       <> jsonb_array_length(p_items) then
    raise exception 'invalid share' using errcode = '22023';
  end if;

  -- The request is which invitations, at which versions. The digests differ on a retry (tokens are
  -- made per attempt), so they are not part of it. A replay makes nothing and shows no link.
  v_prior := app_private.idem_claim(v_user, 'share_invitations_by_hand:' || p_wedding::text,
    p_idempotency_key,
    md5((select string_agg((x ->> 'kind') || ':' || (x ->> 'id') || ':' || (x ->> 'version'), ','
                           order by x ->> 'kind', x ->> 'id')
           from jsonb_array_elements(p_items) x)));
  if v_prior is not null then
    return jsonb_build_object('replayed', true, 'invitations', 0, 'allEventLinks', 0);
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_kind := v_item ->> 'kind';
    v_id := (v_item ->> 'id')::uuid;
    v_version := (v_item ->> 'version')::integer;
    v_hash := v_item ->> 'hash';
    if v_kind = 'event' then
      select * into v_inv from public.invitations
       where id = v_id and wedding_id = p_wedding for update;
      if not found then raise exception 'not permitted' using errcode = '42501'; end if;
      -- An invitation grouped into an all-events link is shared through that link, never alone.
      if v_inv.party_id is not null then
        raise exception 'invalid share' using errcode = '22023';
      end if;
      if v_inv.version <> v_version or v_inv.revoked_at is not null or v_inv.token_hash is not null
         or v_inv.issued_at is not null or v_inv.expires_at <= now() then
        raise exception 'invitations changed' using errcode = '40001';
      end if;
      update public.invitations set token_hash = v_hash where id = v_id;
      -- After the link, in its own statement: a new link resets the delivery mark (ADR-028).
      update public.invitations
         set delivery_status = 'shared_manually', delivery_marked_at = now(), version = version + 1
       where id = v_id;
      v_invitations := v_invitations + 1;
    else
      select * into v_party from public.invitation_parties
       where id = v_id and wedding_id = p_wedding for update;
      if not found then raise exception 'not permitted' using errcode = '42501'; end if;
      if v_party.version <> v_version or v_party.revoked_at is not null
         or v_party.token_hash is not null or v_party.issued_at is not null
         or v_party.expires_at <= now()
         or not exists (select 1 from public.invitations i
                         where i.party_id = v_id and i.wedding_id = p_wedding
                           and i.revoked_at is null) then
        raise exception 'invitations changed' using errcode = '40001';
      end if;
      -- Stamps issued_at on the party and on every invitation in it (party_link_issued).
      update public.invitation_parties set token_hash = v_hash, version = version + 1 where id = v_id;
      update public.invitations
         set delivery_status = 'shared_manually', delivery_marked_at = now(), version = version + 1
       where party_id = v_id and wedding_id = p_wedding and revoked_at is null;
      v_invitations := v_invitations
        + (select count(*) from public.invitations i
            where i.party_id = v_id and i.wedding_id = p_wedding and i.revoked_at is null)::integer;
      v_parties := v_parties + 1;
    end if;
  end loop;

  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'invitation_batch', v_batch, 'invitation.shared_by_hand',
            jsonb_build_object('links', jsonb_array_length(p_items), 'invitations', v_invitations,
                               'allEventLinks', v_parties),
            v_wedding.revision);
  perform app_private.idem_done(v_user, 'share_invitations_by_hand:' || p_wedding::text,
    p_idempotency_key, v_batch);
  return jsonb_build_object('replayed', false, 'invitations', v_invitations, 'allEventLinks', v_parties);
end;
$$;

revoke all on function public.share_invitations_by_hand(uuid, jsonb, text) from public, anon;
grant execute on function public.share_invitations_by_hand(uuid, jsonb, text) to authenticated;
