import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { bulkPayload, planGuestBulk, type GuestBulkItem } from "@/domain/guests/bulk";
import type { Database } from "@/server/db/database.types";
import { readBulkRemovalPreview } from "@/server/guests/removal-read";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// ADR-071: bulk_update_guests is one transaction; it checks permission, the wedding, versions and
// the answers the person saw, applies the same rules as planGuestBulk, keeps a declined guest's
// seat (ADR-070) and audits each change. create_household_with_guests saves a household and its
// people together, once per idempotency key.

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const typed = (u: TestUser) => u.client as unknown as SupabaseClient<Database>;

async function ok<T>(
  p: PromiseLike<{ data: T; error: { message: string; code?: string } | null }>,
) {
  const r = await p;
  if (r.error) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}
const q = async <T>(sql: string, params: unknown[]) =>
  withSuperuser(async (db) => (await db.query(sql, params)).rows as T[]);

let owner: TestUser;
let editor: TestUser;
let stranger: TestUser;
let w: string;
let other: string;
let event: string;
let fish: string;
let beef: string;
let layout: string;
let table: string;
const g: Record<string, string> = {};

type Row = {
  id: string;
  full_name: string;
  version: number;
  household: string | null;
  age_group: "adult" | "child" | null;
  tags: string[];
  archived_at: string | null;
  status: "accepted" | "declined" | "pending" | null;
  meal: string | null;
};

async function rows(keys: string[]): Promise<Row[]> {
  return q<Row>(
    `select g.id, g.full_name, g.version, h.name as household, g.age_group, g.tags, g.archived_at,
            m.rsvp_status as status, m.meal_option_id as meal
       from public.guests g
       left join public.households h on h.id = g.household_id
       left join public.invitation_members m on m.guest_id = g.id and m.event_id = $2 and m.active
      where g.id = any($1) order by g.full_name`,
    [keys.map((k) => g[k]), event],
  );
}

const asItems = (list: Row[], withReply: boolean): GuestBulkItem[] =>
  list.map((r) => ({
    id: r.id,
    name: r.full_name,
    version: r.version,
    householdName: r.household,
    ageGroup: r.age_group,
    tags: r.tags,
    reply: withReply ? (r.status ? { status: r.status, mealOptionId: r.meal } : null) : undefined,
  }));

function bulk(
  user: TestUser,
  items: unknown,
  action: string,
  extra: { value?: string; event?: string; reason?: string; wedding?: string } = {},
) {
  return user.client.rpc("bulk_update_guests", {
    p_wedding: extra.wedding ?? w,
    p_items: items,
    p_action: action,
    ...(extra.value !== undefined && { p_value: extra.value }),
    ...(extra.event && { p_event: extra.event }),
    ...(extra.reason !== undefined && { p_reason: extra.reason }),
  });
}

async function guest(name: string, extra: Record<string, unknown> = {}) {
  return (await ok(
    owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name, ...extra } }),
  )) as string;
}

beforeAll(async () => {
  owner = await createUser("bulk-guests-owner");
  stranger = await createUser("bulk-guests-stranger");
  editor = await createUser("bulk-guests-editor");
  w = await createWedding(owner);
  other = await createWedding(stranger);
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'editor')", [
      w,
      editor.id,
    ]),
  );
  event = (await ok(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "reception" },
    }),
  )) as string;
  fish = (await ok(
    owner.client.rpc("add_meal_option", { p_wedding: w, p_event_id: event, p_name: "Fish" }),
  )) as string;
  beef = (await ok(
    owner.client.rpc("add_meal_option", { p_wedding: w, p_event_id: event, p_name: "Beef" }),
  )) as string;
  g.ada = await guest("Ada Example", { household: "The Examples", tags: ["family"] });
  g.bo = await guest("Bo Example", { age_group: "adult" });
  g.cy = await guest("Cy Example", {
    tags: Array.from({ length: 10 }, (_, i) => `t${i}`),
  });
  g.di = await guest("Di Example");
  g.uninvited = await guest("Uninvited Example");
  await ok(
    owner.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: event,
      p_groups: [{ guestIds: [g.ada!, g.bo!, g.cy!, g.di!], householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
  const [ada] = await q<{ id: string }>(
    "select id from public.invitation_members where guest_id = $1 and event_id = $2 and active",
    [g.ada, event],
  );
  await ok(
    owner.client.rpc("override_rsvp_response", {
      p_wedding: w,
      p_member_id: ada!.id,
      p_status: "accepted",
      p_reason: "setup",
      p_meal_option_id: fish,
    }),
  );
  layout = (await ok(
    owner.client.rpc("ensure_seating_layout", { p_wedding: w, p_event_id: event }),
  )) as string;
  table = (await ok(
    owner.client.rpc("add_seating_table", {
      p_wedding: w,
      p_layout: layout,
      p_label: "Table 1",
      p_capacity: 8,
    }),
  )) as string;
  await ok(
    owner.client.rpc("assign_guest_seat", {
      p_wedding: w,
      p_layout: layout,
      p_guest: g.ada!,
      p_table: table,
    }),
  );
});

describe("bulk_update_guests: guest fields", () => {
  it("moves guests to a new household, created once, matching planGuestBulk", async () => {
    const before = await rows(["ada", "bo", "di"]);
    const plan = planGuestBulk(asItems(before, false), { type: "household", name: "The Bulks" });
    const result = (await ok(
      bulk(owner, bulkPayload(asItems(before, false), "household"), "household", {
        value: "  The   Bulks ",
      }),
    )) as { changed: number; unchanged: number };
    expect(result).toMatchObject({ changed: plan.change.length, unchanged: 0 });
    const after = await rows(["ada", "bo", "di"]);
    expect(after.map((r) => r.household)).toEqual(["The Bulks", "The Bulks", "The Bulks"]);
    const households = await q<{ n: number }>(
      "select count(*)::int as n from public.households where wedding_id = $1 and lower(name) = 'the bulks'",
      [w],
    );
    expect(households[0]!.n).toBe(1);
    // A retry with the old versions is a no-op, not an error: they are already there.
    const again = (await ok(
      bulk(owner, bulkPayload(asItems(before, false), "household"), "household", {
        value: "the bulks",
      }),
    )) as { changed: number; unchanged: number };
    expect(again).toMatchObject({ changed: 0, unchanged: 3 });
    const audits = await q<{ n: number }>(
      `select count(*)::int as n from public.audit_events
        where wedding_id = $1 and action = 'guest.updated' and safe_changes->>'bulk' = 'true'`,
      [w],
    );
    expect(audits[0]!.n).toBe(3);
  });

  it("takes people out of their household, sets age, adds and removes a tag", async () => {
    let list = await rows(["ada", "bo"]);
    await ok(bulk(owner, bulkPayload(asItems(list, false), "household"), "household"));
    list = await rows(["ada", "bo"]);
    expect(list.map((r) => r.household)).toEqual([null, null]);

    await ok(bulk(owner, bulkPayload(asItems(list, false), "age"), "age", { value: "child" }));
    list = await rows(["ada", "bo"]);
    expect(list.map((r) => r.age_group)).toEqual(["child", "child"]);

    const three = await rows(["ada", "bo", "cy"]);
    const plan = planGuestBulk(asItems(three, false), { type: "tag_add", tag: "Family" });
    const added = (await ok(
      bulk(owner, bulkPayload(asItems(three, false), "tag_add"), "tag_add", { value: "Family" }),
    )) as { changed: number; unchanged: number; skipped: { id: string; reason: string }[] };
    expect(added.changed).toBe(plan.change.length);
    expect(added.unchanged).toBe(plan.unchanged.length);
    expect(added.skipped).toEqual([{ id: g.cy, reason: "tags_full" }]);
    const tagged = await rows(["ada", "bo", "cy"]);
    expect(tagged[0]!.tags).toEqual(["family"]); // Ada already had it, in lower case
    expect(tagged[1]!.tags).toEqual(["Family"]);
    expect(tagged[2]!.tags).toHaveLength(10);

    await ok(
      bulk(owner, bulkPayload(asItems(tagged, false), "tag_remove"), "tag_remove", {
        value: "FAMILY",
      }),
    );
    expect((await rows(["ada", "bo"])).map((r) => r.tags)).toEqual([[], []]);
  });

  it("stops the whole batch when one guest changed since it was read", async () => {
    const list = await rows(["bo", "di"]);
    const items = bulkPayload(asItems(list, false), "age");
    items[1] = { ...items[1]!, version: items[1]!.version - 1 };
    const { error } = await bulk(owner, items, "age", { value: "adult" });
    expect(error?.code).toBe("55000");
    expect((await rows(["bo", "di"])).map((r) => r.age_group)).toEqual(
      list.map((r) => r.age_group),
    );
  });

  it("refuses an editor, a stranger, another wedding's guest, duplicates and bad values", async () => {
    const list = bulkPayload(asItems(await rows(["bo"]), false), "age");
    expect((await bulk(editor, list, "age", { value: "adult" })).error?.code).toBe("42501");
    expect((await bulk(stranger, list, "age", { value: "adult" })).error?.code).toBe("42501");
    expect(
      (await bulk(stranger, list, "age", { value: "adult", wedding: other })).error?.code,
    ).toBe("42501");
    const foreign = (await ok(
      stranger.client.rpc("create_guest", { p_wedding: other, p_guest: { name: "Not yours" } }),
    )) as string;
    const mixed = [...list, { id: foreign, version: 1 }];
    expect((await bulk(owner, mixed, "age", { value: "adult" })).error?.code).toBe("42501");
    expect((await bulk(owner, [...list, ...list], "age", { value: "adult" })).error?.code).toBe(
      "22023",
    );
    expect((await bulk(owner, list, "age", { value: "teen" })).error?.code).toBe("22023");
    expect((await bulk(owner, list, "tag_add", { value: "a,b" })).error?.code).toBe("22023");
    expect((await bulk(owner, [], "age", { value: "adult" })).error?.code).toBe("22023");
    expect((await bulk(owner, list, "delete")).error?.code).toBe("22023");
  });
});

describe("bulk_update_guests: reply and meal", () => {
  it("needs an event of this wedding and a reason", async () => {
    const items = bulkPayload(asItems(await rows(["bo"]), true), "reply");
    expect(
      (await bulk(owner, items, "reply", { value: "accepted", reason: "phone" })).error?.code,
    ).toBe("42501");
    expect(
      (await bulk(owner, items, "reply", { value: "accepted", event, reason: " " })).error?.code,
    ).toBe("22023");
    expect(
      (await bulk(owner, items, "reply", { value: "maybe", event, reason: "x" })).error?.code,
    ).toBe("22023");
  });

  it("marks attending, skips the uninvited, records the reason and moves the revision once", async () => {
    const list = await rows(["bo", "di", "uninvited"]);
    const items = asItems(list, true);
    const plan = planGuestBulk(items, { type: "reply", status: "accepted" });
    const before = (
      await q<{ revision: number }>("select revision from public.weddings where id = $1", [w])
    )[0]!.revision;
    const result = (await ok(
      bulk(owner, bulkPayload(items, "reply"), "reply", {
        value: "accepted",
        event,
        reason: "Told us by phone",
      }),
    )) as { changed: number; skipped: { id: string; reason: string }[] };
    expect(result.changed).toBe(plan.change.length);
    expect(result.skipped).toEqual([{ id: g.uninvited, reason: "not_invited" }]);
    expect((await rows(["bo", "di"])).map((r) => r.status)).toEqual(["accepted", "accepted"]);
    const after = (
      await q<{ revision: number }>("select revision from public.weddings where id = $1", [w])
    )[0]!.revision;
    expect(after).toBe(before + 1);
    const changes = await q<{ reason: string; source: string }>(
      "select reason, source from public.rsvp_changes where event_id = $1 and guest_id = $2 order by occurred_at desc limit 1",
      [event, g.bo],
    );
    expect(changes[0]).toEqual({ reason: "Told us by phone", source: "couple" });
  });

  it("sets a meal only for attending guests and stops when an answer moved since", async () => {
    const list = await rows(["ada", "bo", "cy"]);
    const items = asItems(list, true);
    const plan = planGuestBulk(items, { type: "meal", mealOptionId: beef }, new Set([fish, beef]));
    const result = (await ok(
      bulk(owner, bulkPayload(items, "meal"), "meal", { value: beef, event, reason: "Asked" }),
    )) as { changed: number; skipped: { id: string; reason: string }[] };
    expect(result.changed).toBe(plan.change.length);
    expect(result.skipped).toEqual([{ id: g.cy, reason: "waiting" }]);
    const after = await rows(["ada", "bo", "cy"]);
    expect(after.map((r) => r.meal)).toEqual([beef, beef, null]);

    // The page still shows Ada on fish: the meal moved since, so nothing is saved.
    const stale = bulkPayload(items, "meal");
    const { error } = await bulk(owner, stale, "meal", { value: fish, event, reason: "Asked" });
    expect(error?.code).toBe("55000");
    expect((await rows(["ada", "bo"])).map((r) => r.meal)).toEqual([beef, beef]);
  });

  it("a bulk decline clears the meal and keeps the seat (ADR-070)", async () => {
    const list = await rows(["ada"]);
    await ok(
      bulk(owner, bulkPayload(asItems(list, true), "reply"), "reply", {
        value: "declined",
        event,
        reason: "Can't come",
      }),
    );
    const [ada] = await rows(["ada"]);
    expect(ada).toMatchObject({ status: "declined", meal: null });
    const seats = await q<{ n: number }>(
      "select count(*)::int as n from public.seat_assignments where layout_id = $1 and guest_id = $2",
      [layout, g.ada],
    );
    expect(seats[0]!.n).toBe(1);
  });
});

describe("bulk remove", () => {
  it("previews the released seat, then archives and releases it", async () => {
    const preview = await readBulkRemovalPreview(typed(owner), w, [g.ada!, g.uninvited!]);
    expect(preview.count).toBe(2);
    expect(preview.effects.events[0]?.lines).toContain("1 seat is released.");

    const list = await rows(["ada", "uninvited"]);
    const result = (await ok(
      bulk(owner, bulkPayload(asItems(list, false), "remove"), "remove"),
    )) as { changed: number };
    expect(result.changed).toBe(2);
    expect((await rows(["ada", "uninvited"])).every((r) => r.archived_at !== null)).toBe(true);
    const seats = await q<{ n: number }>(
      "select count(*)::int as n from public.seat_assignments where layout_id = $1 and guest_id = $2",
      [layout, g.ada],
    );
    expect(seats[0]!.n).toBe(0);
    // A retry is a no-op; other actions refuse archived guests.
    const again = (await ok(
      bulk(owner, bulkPayload(asItems(list, false), "remove"), "remove"),
    )) as { unchanged: number };
    expect(again.unchanged).toBe(2);
    expect(
      (await bulk(owner, bulkPayload(asItems(list, false), "age"), "age", { value: "adult" })).error
        ?.code,
    ).toBe("55000");
  });
});

describe("create_household_with_guests", () => {
  const add = (user: TestUser, name: string, key: string, people = ["One", "Two"]) =>
    user.client.rpc("create_household_with_guests", {
      p_wedding: w,
      p_name: name,
      p_address: "1 Example Lane",
      p_notes: "",
      p_guests: people.map((n) => ({
        name: `${n} Newhouse`,
        age_group: "adult",
        household: "Ignored",
      })),
      p_idempotency_key: key,
    });

  it("creates the household and its people together, once per key", async () => {
    const key = `key-${randomUUID()}`;
    const id = await ok(add(owner, "The Newhouses", key));
    expect(await ok(add(owner, "The Newhouses", key))).toBe(id);
    const people = await q<{ full_name: string; household_id: string }>(
      "select full_name, household_id from public.guests where wedding_id = $1 and full_name like '%Newhouse' order by full_name",
      [w],
    );
    expect(people).toEqual([
      { full_name: "One Newhouse", household_id: id },
      { full_name: "Two Newhouse", household_id: id },
    ]);
    const ignored = await q<{ n: number }>(
      "select count(*)::int as n from public.households where wedding_id = $1 and name = 'Ignored'",
      [w],
    );
    expect(ignored[0]!.n).toBe(0);
  });

  it("refuses a name in use, a bad person (saving nothing), an editor and a stranger", async () => {
    expect((await add(owner, "the newhouses", `key-${randomUUID()}`)).error?.code).toBe("23505");
    const { error } = await owner.client.rpc("create_household_with_guests", {
      p_wedding: w,
      p_name: "Half Made",
      p_address: "",
      p_notes: "",
      p_guests: [{ name: "Fine" }, { name: "" }],
      p_idempotency_key: `key-${randomUUID()}`,
    });
    expect(error?.code).toBe("22023");
    const half = await q<{ n: number }>(
      "select count(*)::int as n from public.households where wedding_id = $1 and name = 'Half Made'",
      [w],
    );
    expect(half[0]!.n).toBe(0);
    expect((await add(editor, "Editors", `key-${randomUUID()}`)).error?.code).toBe("42501");
    expect((await add(stranger, "Strangers", `key-${randomUUID()}`)).error?.code).toBe("42501");
    expect((await add(owner, "No people", `key-${randomUUID()}`, [])).error?.code).toBe("22023");
  });
});
