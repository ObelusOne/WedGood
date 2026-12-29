import { readFileSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// GC-2 (ADR-076): retiring draft guest lists turns each draft into a "List: <name>" tag on its
// members, and the final list's members also get "List: Final", before the tables are dropped.
// The tables are gone once the migration has run, so each test recreates the two columns-worth of
// them inside a transaction, runs the migration's conversion exactly as written (between its
// markers) and rolls everything back.

const migration = readFileSync(
  join(process.cwd(), "supabase/migrations/20270214090000_retire_guest_lists.sql"),
  "utf8",
);
const conversion = migration.slice(
  migration.indexOf("-- convert:start"),
  migration.indexOf("-- convert:end"),
);

async function ok<T>(
  p: PromiseLike<{ data: T; error: { message: string; code?: string } | null }>,
) {
  const r = await p;
  if (r.error) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}

let owner: TestUser;
let w: string;
let other: string;

async function guest(wedding: string, name: string, tags: string[] = []) {
  return (await ok(
    owner.client.rpc("create_guest", { p_wedding: wedding, p_guest: { name, tags } }),
  )) as string;
}

type List = { name: string; final?: boolean; members: string[]; wedding?: string };

/** Recreates the retired tables with the lists given (in creation order), runs the conversion. */
async function convert(db: pg.Client, lists: List[]) {
  await db.query("begin");
  await db.query(`create table public.guest_lists (
      id uuid primary key default gen_random_uuid(), wedding_id uuid not null, name text not null,
      finalized_at timestamptz, created_at timestamptz not null)`);
  await db.query(
    "create table public.guest_list_members (list_id uuid not null, guest_id uuid not null)",
  );
  for (const [i, l] of lists.entries()) {
    const { rows } = await db.query(
      `insert into public.guest_lists (wedding_id, name, finalized_at, created_at)
       values ($1, $2, $3, now() + make_interval(secs => $4)) returning id`,
      [l.wedding ?? w, l.name, l.final ? new Date() : null, i],
    );
    for (const g of l.members) {
      await db.query("insert into public.guest_list_members values ($1, $2)", [rows[0].id, g]);
    }
  }
  await db.query(conversion);
}

async function tagsOf(db: pg.Client, id: string) {
  const { rows } = await db.query("select tags, version from public.guests where id = $1", [id]);
  return rows[0] as { tags: string[]; version: number };
}

async function audit(db: pg.Client, wedding: string) {
  const { rows } = await db.query(
    "select actor_id, entity_type, safe_changes from public.audit_events where wedding_id = $1 and action = 'guest_list.retired'",
    [wedding],
  );
  return rows;
}

beforeAll(async () => {
  owner = await createUser("retire-lists");
  w = await createWedding(owner, { name: "Retire lists (example)" });
  other = await createWedding(owner, { name: "Other (example)" });
});

describe("retiring draft lists as tags", () => {
  it("tags each draft's members in creation order, the final list first, and bumps the version", async () => {
    const ann = await guest(w, "Ann Retire", ["Family"]);
    const ben = await guest(w, "Ben Retire");
    const cal = await guest(w, "Cal Retire", ["list: everyone"]);
    await ok(
      owner.client.rpc("bulk_update_guests", {
        p_wedding: w,
        p_items: [{ id: cal, version: 1 }],
        p_action: "remove",
      }),
    );
    await withSuperuser(async (db) => {
      try {
        const before = await tagsOf(db, ann);
        await convert(db, [
          { name: "Everyone", members: [ann, ben, cal] },
          { name: "  Under   100 ", final: true, members: [ann] },
        ]);
        const a = await tagsOf(db, ann);
        // The user's tag stays first; then the final marker, then the lists in order.
        expect(a.tags).toEqual(["Family", "List: Final", "List: Everyone", "List: Under 100"]);
        expect(a.version).toBe(before.version + 3);
        expect((await tagsOf(db, ben)).tags).toEqual(["List: Everyone"]);
        // An archived guest is tagged too, and a tag they already had in another case isn't doubled.
        expect((await tagsOf(db, cal)).tags).toEqual(["list: everyone"]);
        expect(await audit(db, w)).toEqual([
          {
            actor_id: null,
            entity_type: "wedding",
            safe_changes: { lists: 2, tags_added: 4, tags_skipped: 0 },
          },
        ]);
      } finally {
        await db.query("rollback");
      }
    });
  });

  it("cuts long names to 30 characters and keeps tags unique per wedding, ignoring case", async () => {
    const dee = await guest(w, "Dee Retire");
    const eve = await guest(other, "Eve Retire");
    await withSuperuser(async (db) => {
      try {
        await convert(db, [
          { name: "Everyone from the wedding party", members: [dee] },
          { name: "everyone from the wedding party and more", members: [dee] },
          { name: "Final", members: [dee] },
          { name: "Mine", final: true, members: [dee] },
          // Another wedding's identical name doesn't clash.
          { name: "Everyone from the wedding party", members: [eve], wedding: other },
        ]);
        const tags = (await tagsOf(db, dee)).tags;
        expect(tags).toEqual([
          "List: Final",
          "List: Everyone from the weddin",
          "List: everyone from the wedd 2",
          "List: Final 2",
          "List: Mine",
        ]);
        expect(tags.every((t) => t.length <= 30)).toBe(true);
        expect((await tagsOf(db, eve)).tags).toEqual(["List: Everyone from the weddin"]);
        expect(await audit(db, other)).toHaveLength(1);
      } finally {
        await db.query("rollback");
      }
    });
  });

  it("never forces a tag on a guest already at 10, and counts what was left off", async () => {
    const full = await guest(
      w,
      "Fay Retire",
      Array.from({ length: 10 }, (_, i) => `Tag ${i + 1}`),
    );
    const nine = await guest(
      w,
      "Gus Retire",
      Array.from({ length: 9 }, (_, i) => `Tag ${i + 1}`),
    );
    await withSuperuser(async (db) => {
      try {
        const before = await tagsOf(db, full);
        await convert(db, [
          { name: "Everyone", members: [full, nine] },
          { name: "Small", final: true, members: [full, nine] },
        ]);
        const f = await tagsOf(db, full);
        expect(f.tags).toHaveLength(10);
        expect(f.tags.some((t) => t.startsWith("List:"))).toBe(false);
        expect(f.version).toBe(before.version);
        // Room for one: the final marker comes first.
        expect((await tagsOf(db, nine)).tags.slice(9)).toEqual(["List: Final"]);
        expect((await audit(db, w))[0]?.safe_changes).toEqual({
          lists: 2,
          tags_added: 1,
          tags_skipped: 5,
        });
      } finally {
        await db.query("rollback");
      }
    });
  });

  it("does nothing for a wedding with no lists", async () => {
    await withSuperuser(async (db) => {
      try {
        await convert(db, []);
        expect(await audit(db, w)).toEqual([]);
      } finally {
        await db.query("rollback");
      }
    });
  });
});

describe("after the migration", () => {
  it("has no draft tables or functions left, and priorities stay", async () => {
    const rows = await withSuperuser(
      async (db) =>
        (
          await db.query(`select
            to_regclass('public.guest_lists') as lists,
            to_regclass('public.guest_list_members') as members,
            (select count(*)::int from pg_proc where proname in ('create_guest_list',
              'rename_guest_list', 'delete_guest_list', 'set_guest_list_members',
              'set_final_guest_list', 'clear_final_guest_list', 'lock_guest_list',
              'guest_list_name')) as functions,
            (select count(*)::int from information_schema.columns
              where table_schema = 'public' and table_name = 'guests' and column_name = 'priority')
              as priority`)
        ).rows,
    );
    expect(rows[0]).toEqual({ lists: null, members: null, functions: 0, priority: 1 });
  });
});
