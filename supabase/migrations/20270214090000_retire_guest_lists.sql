-- GC-2 (ADR-076): retire draft guest lists and the final list.
--
-- One master guest list with priority tiers, tags and each event's own guest list replaces them.
-- Nothing is lost: each draft becomes a tag on its members, "List: <name>", and the final list's
-- members also get "List: Final", before the tables and their functions are dropped.
--
--   * A tag is at most 30 characters (app_private.tags_ok), so the name is cut to fit. Tags made
--     here are unique per wedding ignoring case; a clash gets " 2", " 3"… within the 30.
--   * A guest who already has the tag (any case) keeps theirs. A guest already at 10 tags keeps
--     their tags and doesn't get it: those pairs are counted and reported, never forced in.
--   * Archived guests are tagged too, so a restored guest still shows where they were.
--   * Each tagged guest's version goes up (guests_touch), so a form open on the old version is
--     refused rather than writing over the new tag.
--   * One audit row per wedding that had lists, counts only, no names.
--   * guests.priority stays. Audit rows about the lists stay (append-only).
--
-- The conversion between the markers below is run as written by
-- tests/integration/retire-guest-lists.test.ts against its own fixture, so keep it self-contained.

-- convert:start
do $convert$
declare
  v_list record;
  v_pair record;
  v_wedding uuid := null;
  v_used text[];
  v_name text;
  v_tag text;
  v_n integer;
  v_tags text[];
  v_total_tagged integer := 0;
  v_total_skipped integer := 0;
begin
  create temporary table retire_list_tags (
    wedding_id uuid not null,
    list_id uuid not null,
    tag text not null,
    ord integer not null
  ) on commit drop;
  create temporary table retire_counts (
    wedding_id uuid primary key,
    lists integer not null default 0,
    tagged integer not null default 0,
    skipped integer not null default 0
  ) on commit drop;

  -- One tag per list, in the order the lists were made; "List: Final" first where a final exists.
  for v_list in
    select l.id, l.wedding_id, l.name, l.finalized_at is not null as final,
           exists (select 1 from public.guest_lists f
                    where f.wedding_id = l.wedding_id and f.finalized_at is not null) as has_final
      from public.guest_lists l
     order by l.wedding_id, l.created_at, l.id
  loop
    if v_wedding is distinct from v_list.wedding_id then
      v_wedding := v_list.wedding_id;
      v_used := case when v_list.has_final then array['list: final'] else array[]::text[] end;
      insert into retire_counts (wedding_id) values (v_wedding);
    end if;
    update retire_counts set lists = lists + 1 where wedding_id = v_wedding;
    if v_list.final then
      insert into retire_list_tags values (v_wedding, v_list.id, 'List: Final', 0);
    end if;
    v_name := regexp_replace(btrim(v_list.name), '\s+', ' ', 'g');
    v_tag := rtrim(left('List: ' || v_name, 30));
    v_n := 1;
    while lower(v_tag) = any (v_used) loop
      v_n := v_n + 1;
      v_tag := rtrim(left('List: ' || v_name, 30 - length(' ' || v_n))) || ' ' || v_n;
    end loop;
    v_used := v_used || lower(v_tag);
    insert into retire_list_tags
      values (v_wedding, v_list.id, v_tag, (select count(*) from retire_list_tags t
                                             where t.wedding_id = v_wedding) + 1);
  end loop;

  -- Each member gets their lists' tags in that order, while they have room.
  for v_pair in
    select m.guest_id, t.wedding_id, t.tag
      from public.guest_list_members m
      join retire_list_tags t on t.list_id = m.list_id
     order by m.guest_id, t.ord
  loop
    select g.tags into v_tags from public.guests g where g.id = v_pair.guest_id for update;
    if exists (select 1 from unnest(v_tags) x where lower(x) = lower(v_pair.tag)) then
      continue;
    end if;
    if cardinality(v_tags) >= 10 then
      update retire_counts set skipped = skipped + 1 where wedding_id = v_pair.wedding_id;
      v_total_skipped := v_total_skipped + 1;
      continue;
    end if;
    update public.guests set tags = tags || v_pair.tag where id = v_pair.guest_id;
    update retire_counts set tagged = tagged + 1 where wedding_id = v_pair.wedding_id;
    v_total_tagged := v_total_tagged + 1;
  end loop;

  insert into public.audit_events (wedding_id, actor_id, entity_type, entity_id, action,
                                   safe_changes, revision)
  select c.wedding_id, null, 'wedding', c.wedding_id, 'guest_list.retired',
         jsonb_build_object('lists', c.lists, 'tags_added', c.tagged, 'tags_skipped', c.skipped),
         w.revision
    from retire_counts c
    join public.weddings w on w.id = c.wedding_id;

  raise notice 'retire_guest_lists: % tags added, % skipped (guest already at 10 tags)',
    v_total_tagged, v_total_skipped;
end;
$convert$;
-- convert:end

drop function public.create_guest_list(uuid, text, text, text[], uuid, text);
drop function public.rename_guest_list(uuid, uuid, text, integer);
drop function public.delete_guest_list(uuid, uuid, integer);
drop function public.set_guest_list_members(uuid, uuid, uuid[], uuid[]);
drop function public.set_final_guest_list(uuid, uuid, integer, boolean);
drop function public.clear_final_guest_list(uuid);
drop function app_private.lock_guest_list(uuid, uuid);
drop function app_private.guest_list_name(text);

drop table public.guest_list_members;
drop table public.guest_lists;
