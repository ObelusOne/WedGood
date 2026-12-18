-- Availability for venues and vendors, and the dates a venue or vendor has said it is free.
--   * candidates.availability: the one status for any venue or vendor (available, limited,
--     not available; null is "not checked yet", never a guess). It was venue-only on
--     public.venues; existing values are copied over, then the venue columns are dropped.
--   * The free-text availability note is removed (product decision); its column goes with it.
--   * candidate_available_dates: one row per calendar date, so a range is stored as the dates
--     it covers. Date-only values, no time zone. Writes are RPCs only; they follow the vendors
--     lock and permission and leave an audit record with counts, never the dates themselves.
--   * set_candidate_availability: changes the status alone, guarded by the candidate version,
--     like set_candidate_stage, so it can sit beside the stage in the Planning card.
-- Saving a status or a date is not a booking, an inquiry or a hold.

alter table public.candidates
  add column availability text check (
    availability is null or availability in ('available', 'limited', 'unavailable'));

update public.candidates c set availability = v.availability
  from public.venues v
 where v.candidate_id = c.id and v.availability is not null;

do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('update_candidate_profile', 'save_candidate_details', 'create_candidate_with_profile')
  loop
    execute format('drop function %s', r.sig);
  end loop;
end;
$$;

alter table public.venues
  drop column availability,
  drop column availability_note;

create table public.candidate_available_dates (
  wedding_id uuid not null,
  candidate_id uuid not null,
  available_on date not null check (available_on between date '2000-01-01' and date '2100-12-31'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (candidate_id, available_on),
  foreign key (wedding_id, candidate_id) references public.candidates (wedding_id, id) on delete cascade
);
create index candidate_available_dates_wedding_idx on public.candidate_available_dates (wedding_id, candidate_id);

alter table public.candidate_available_dates enable row level security;
revoke all on public.candidate_available_dates from anon, authenticated;
grant select on public.candidate_available_dates to authenticated;
create policy candidate_available_dates_select_member on public.candidate_available_dates
  for select to authenticated using (app_private.is_member(wedding_id));

-- Adds the given dates (already expanded from any range by the app); dates already saved are
-- kept as they are. Returns how many were new. At most 366 per call and 1,000 per record.
create function public.add_candidate_available_dates(
  p_wedding uuid, p_candidate uuid, p_dates date[]
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_added integer;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  if p_dates is null or coalesce(cardinality(p_dates), 0) not between 1 and 366
     or exists (select 1 from unnest(p_dates) d where d is null or d not between date '2000-01-01' and date '2100-12-31') then
    raise exception 'invalid dates' using errcode = '22023';
  end if;
  perform 1 from public.candidates
    where id = p_candidate and wedding_id = p_wedding and archived_at is null for share;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  with ins as (
    insert into public.candidate_available_dates (wedding_id, candidate_id, available_on, created_by)
      select p_wedding, p_candidate, d, v_user from (select distinct unnest(p_dates) d) s
      on conflict do nothing
      returning 1
  )
  select count(*) into v_added from ins;
  if (select count(*) from public.candidate_available_dates where candidate_id = p_candidate) > 1000 then
    raise exception 'too many dates' using errcode = '54000';
  end if;
  if v_added > 0 then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'candidate', p_candidate, 'candidate.available_dates_added',
              jsonb_build_object('count', v_added), v_wedding.revision);
  end if;
  return v_added;
end;
$$;

create function public.remove_candidate_available_dates(
  p_wedding uuid, p_candidate uuid, p_dates date[]
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_removed integer;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  if p_dates is null or coalesce(cardinality(p_dates), 0) not between 1 and 1000 then
    raise exception 'invalid dates' using errcode = '22023';
  end if;
  perform 1 from public.candidates
    where id = p_candidate and wedding_id = p_wedding and archived_at is null for share;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  with del as (
    delete from public.candidate_available_dates
      where candidate_id = p_candidate and wedding_id = p_wedding and available_on = any (p_dates)
      returning 1
  )
  select count(*) into v_removed from del;
  if v_removed > 0 then
    insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
      values (p_wedding, v_user, 'candidate', p_candidate, 'candidate.available_dates_removed',
              jsonb_build_object('count', v_removed), v_wedding.revision);
  end if;
  return v_removed;
end;
$$;

create function public.set_candidate_availability(
  p_wedding uuid, p_candidate uuid, p_expected_version integer, p_availability text default null
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_old public.candidates%rowtype;
  v_version integer;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  if p_availability is not null and p_availability not in ('available', 'limited', 'unavailable') then
    raise exception 'invalid availability' using errcode = '22023';
  end if;
  select * into v_old from public.candidates where id = p_candidate and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_old.archived_at is not null or v_old.version <> p_expected_version then
    raise exception 'candidate changed, reload' using errcode = '55000';
  end if;
  if v_old.availability is not distinct from p_availability then
    return v_old.version;
  end if;
  update public.candidates set availability = p_availability, version = version + 1
    where id = p_candidate returning version into v_version;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'candidate', p_candidate, 'candidate.availability_changed',
            jsonb_build_object('from', v_old.availability, 'to', p_availability), v_wedding.revision);
  return v_version;
end;
$$;

-- Full replacement of the profile fields, guarded by the caller's version. Venue-only
-- fields must be null for vendors; location and region apply to both. The region must be
-- this wedding's (the composite foreign key refuses any other with 23503). Audit records
-- which groups changed, never addresses or emails.
create function public.update_candidate_profile(
  p_wedding uuid,
  p_candidate uuid,
  p_expected_version integer,
  p_general_email text default null,
  p_contact_name text default null,
  p_contact_email text default null,
  p_max_guests integer default null,
  p_availability text default null,
  p_country_code text default null,
  p_subdivision_code text default null,
  p_locality_name text default null,
  p_locality_place_id text default null,
  p_admin2_name text default null,
  p_street_address text default null,
  p_postal_code text default null,
  p_address_source text default null,
  p_address_original text default null,
  p_address_source_url text default null,
  p_address_review_reason text default null,
  p_region_id uuid default null,
  p_contact_website text default null,
  p_set_venue_category boolean default false,
  p_venue_category text default null,
  p_airport_minutes integer default null
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_wedding public.weddings%rowtype;
  v_old public.candidates%rowtype;
  v_venue public.venues%rowtype;
  v_general text := lower(nullif(btrim(coalesce(p_general_email, '')), ''));
  v_name text := nullif(regexp_replace(btrim(coalesce(p_contact_name, '')), '\s+', ' ', 'g'), '');
  v_contact text := lower(nullif(btrim(coalesce(p_contact_email, '')), ''));
  v_country text := upper(nullif(btrim(coalesce(p_country_code, '')), ''));
  v_sub text := upper(nullif(btrim(coalesce(p_subdivision_code, '')), ''));
  v_locality text := nullif(regexp_replace(btrim(coalesce(p_locality_name, '')), '\s+', ' ', 'g'), '');
  v_place text := nullif(btrim(coalesce(p_locality_place_id, '')), '');
  v_admin2 text := nullif(regexp_replace(btrim(coalesce(p_admin2_name, '')), '\s+', ' ', 'g'), '');
  v_street text := nullif(regexp_replace(btrim(coalesce(p_street_address, '')), '\s+', ' ', 'g'), '');
  v_postal text := nullif(btrim(coalesce(p_postal_code, '')), '');
  v_original text := nullif(btrim(coalesce(p_address_original, '')), '');
  v_url text := nullif(btrim(coalesce(p_address_source_url, '')), '');
  v_website text := nullif(btrim(coalesce(p_contact_website, '')), '');
  v_category text;
  v_changed text[] := '{}';
  v_version integer;
begin
  v_wedding := app_private.lock_wedding_for_vendors(p_wedding);
  select * into v_old from public.candidates where id = p_candidate and wedding_id = p_wedding for update;
  if not found then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_old.archived_at is not null or v_old.version <> p_expected_version then
    raise exception 'candidate changed, reload' using errcode = '55000';
  end if;
  if v_old.kind <> 'venue' and (p_max_guests is not null or p_airport_minutes is not null) then
    raise exception 'venue fields apply to venues only' using errcode = '22023';
  end if;
  if p_availability is not null and p_availability not in ('available', 'limited', 'unavailable') then
    raise exception 'invalid availability' using errcode = '22023';
  end if;
  if p_set_venue_category and v_old.kind <> 'venue' and nullif(btrim(coalesce(p_venue_category, '')), '') is not null then
    raise exception 'venue fields apply to venues only' using errcode = '22023';
  end if;
  v_category := case when p_set_venue_category then nullif(btrim(coalesce(p_venue_category, '')), '')
                     else v_old.venue_category end;
  if not app_private.valid_collection_category(v_category) then
    raise exception 'invalid category' using errcode = '22023';
  end if;
  select * into v_venue from public.venues where candidate_id = p_candidate;

  if v_general is distinct from v_old.general_email then v_changed := array_append(v_changed, 'general_email'); end if;
  if v_name is distinct from v_old.contact_name or v_contact is distinct from v_old.contact_email
    then v_changed := array_append(v_changed, 'contact'); end if;
  if v_website is distinct from v_old.contact_website then v_changed := array_append(v_changed, 'contact_website'); end if;
  if v_category is distinct from v_old.venue_category then v_changed := array_append(v_changed, 'category'); end if;
  if v_old.kind = 'venue' then
    if p_max_guests is distinct from v_venue.max_guests then v_changed := array_append(v_changed, 'max_guests'); end if;
    if p_airport_minutes is distinct from v_venue.airport_minutes then v_changed := array_append(v_changed, 'airport_minutes'); end if;
  end if;
  if p_availability is distinct from v_old.availability then v_changed := array_append(v_changed, 'availability'); end if;
  if (v_country, v_sub, v_locality, v_place, v_admin2, v_street, v_postal, p_address_source,
      v_original, v_url, p_address_review_reason) is distinct from
     (v_old.country_code, v_old.subdivision_code, v_old.locality_name, v_old.locality_place_id,
      v_old.admin2_name, v_old.street_address, v_old.postal_code, v_old.address_source,
      v_old.address_original, v_old.address_source_url, v_old.address_review_reason)
    then v_changed := array_append(v_changed, 'address'); end if;
  if p_region_id is distinct from v_old.region_id then v_changed := array_append(v_changed, 'region'); end if;
  if coalesce(array_length(v_changed, 1), 0) = 0 then
    return v_old.version;
  end if;

  update public.candidates set general_email = v_general, contact_name = v_name,
      contact_email = v_contact, country_code = v_country, subdivision_code = v_sub,
      locality_name = v_locality, locality_place_id = v_place, admin2_name = v_admin2,
      street_address = v_street, postal_code = v_postal, address_source = p_address_source,
      address_original = v_original, address_source_url = v_url,
      address_review_reason = p_address_review_reason, region_id = p_region_id,
      contact_website = v_website, venue_category = v_category, availability = p_availability,
      version = version + 1
    where id = p_candidate returning version into v_version;
  if v_old.kind = 'venue' then
    update public.venues set max_guests = p_max_guests, airport_minutes = p_airport_minutes
      where candidate_id = p_candidate;
  end if;
  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action, safe_changes, revision)
    values (p_wedding, v_user, 'candidate', p_candidate, 'candidate.profile_updated',
            jsonb_build_object('changed', to_jsonb(v_changed)), v_wedding.revision);
  return v_version;
end;
$$;

create function public.save_candidate_details(
  p_wedding uuid,
  p_candidate uuid,
  p_expected_version integer,
  p_category text,
  p_name text,
  p_source_url text default null,
  p_source_checked_on date default null,
  p_location text default null,
  p_pricing_display text default null,
  p_price_minor bigint default null,
  p_price_basis text default null,
  p_notes text default null,
  p_seated_capacity integer default null,
  p_ceremony_capacity integer default null,
  p_general_email text default null,
  p_contact_name text default null,
  p_contact_email text default null,
  p_max_guests integer default null,
  p_availability text default null,
  p_country_code text default null,
  p_subdivision_code text default null,
  p_locality_name text default null,
  p_locality_place_id text default null,
  p_admin2_name text default null,
  p_street_address text default null,
  p_postal_code text default null,
  p_address_source text default null,
  p_address_original text default null,
  p_address_source_url text default null,
  p_address_review_reason text default null,
  p_region_id uuid default null,
  p_contact_website text default null,
  p_set_venue_category boolean default false,
  p_venue_category text default null,
  p_airport_minutes integer default null
) returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  v_version integer;
begin
  v_version := public.update_candidate(p_wedding, p_candidate, p_expected_version, p_category, p_name,
    p_source_url, p_source_checked_on, p_location, p_pricing_display, p_price_minor, p_price_basis,
    p_notes, p_seated_capacity, p_ceremony_capacity);
  return public.update_candidate_profile(p_wedding, p_candidate, v_version, p_general_email,
    p_contact_name, p_contact_email, p_max_guests, p_availability,
    p_country_code, p_subdivision_code, p_locality_name, p_locality_place_id, p_admin2_name,
    p_street_address, p_postal_code, p_address_source, p_address_original, p_address_source_url,
    p_address_review_reason, p_region_id, p_contact_website, p_set_venue_category, p_venue_category,
    p_airport_minutes);
end;
$$;

create function public.create_candidate_with_profile(
  p_wedding uuid,
  p_kind text,
  p_category text,
  p_name text,
  p_source_url text default null,
  p_source_checked_on date default null,
  p_location text default null,
  p_pricing_display text default null,
  p_price_minor bigint default null,
  p_price_basis text default null,
  p_notes text default null,
  p_seated_capacity integer default null,
  p_ceremony_capacity integer default null,
  p_idempotency_key text default null,
  p_general_email text default null,
  p_contact_name text default null,
  p_contact_email text default null,
  p_max_guests integer default null,
  p_availability text default null,
  p_country_code text default null,
  p_subdivision_code text default null,
  p_locality_name text default null,
  p_locality_place_id text default null,
  p_admin2_name text default null,
  p_street_address text default null,
  p_postal_code text default null,
  p_address_source text default null,
  p_address_original text default null,
  p_address_source_url text default null,
  p_address_review_reason text default null,
  p_region_id uuid default null,
  p_contact_website text default null,
  p_set_venue_category boolean default false,
  p_venue_category text default null,
  p_airport_minutes integer default null
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  v_id uuid;
  v_version integer;
begin
  v_id := public.create_candidate(p_wedding, p_kind, p_category, p_name, p_source_url,
    p_source_checked_on, p_location, p_pricing_display, p_price_minor, p_price_basis, p_notes,
    p_seated_capacity, p_ceremony_capacity, p_idempotency_key);
  select version into v_version from public.candidates where id = v_id;
  if v_version = 1 then
    perform public.update_candidate_profile(p_wedding, v_id, 1, p_general_email, p_contact_name,
      p_contact_email, p_max_guests, p_availability, p_country_code,
      p_subdivision_code, p_locality_name, p_locality_place_id, p_admin2_name, p_street_address,
      p_postal_code, p_address_source, p_address_original, p_address_source_url,
      p_address_review_reason, p_region_id, p_contact_website, p_set_venue_category, p_venue_category,
    p_airport_minutes);
  end if;
  return v_id;
end;
$$;

do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('update_candidate_profile', 'save_candidate_details', 'create_candidate_with_profile',
                         'add_candidate_available_dates', 'remove_candidate_available_dates',
                         'set_candidate_availability')
  loop
    execute format('revoke all on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end;
$$;
