import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { planGuestBulk } from "@/domain/guests/bulk";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// GC-8 (ADR-077): each wedding's sides, a guest's side and the wedding party mark. Sides start as
// the partners' names plus Both and follow a partner name until renamed; owners and partners
// manage them; a guest's side must be one of the same wedding's; removing a side clears it from
// its guests after the count the person saw; every guest write path carries both fields.

async function ok<T>(
  p: PromiseLike<{ data: T; error: { message: string; code?: string } | null }>,
) {
  const r = await p;
  if (r.error) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}
async function code(p: PromiseLike<{ error: { code?: string } | null }>) {
  return (await p).error?.code ?? null;
}
const q = async <T>(sql: string, params: unknown[] = []) =>
  withSuperuser(async (db) => (await db.query(sql, params)).rows as T[]);

type Side = { id: string; name: string; partner: number | null; version: number };
const sidesOf = (wedding: string) =>
  q<Side>(
    "select id, name, partner, version from public.guest_sides where wedding_id = $1 order by position, created_at",
    [wedding],
  );
type GuestRow = { side_id: string | null; wedding_party: boolean; version: number };
const guestRow = async (id: string) =>
  (
    await q<GuestRow>("select side_id, wedding_party, version from public.guests where id = $1", [
      id,
    ])
  )[0]!;

let owner: TestUser;
let partner: TestUser;
let editor: TestUser;
let viewer: TestUser;
let stranger: TestUser;
let w: string;
let other: string;
let sides: Side[];
let otherSide: string;

const guest = async (name: string, extra: Record<string, unknown> = {}) =>
  (await ok(
    owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name, ...extra } }),
  )) as string;

beforeAll(async () => {
  owner = await createUser("sides-owner");
  partner = await createUser("sides-partner");
  editor = await createUser("sides-editor");
  viewer = await createUser("sides-viewer");
  stranger = await createUser("sides-stranger");
  w = await createWedding(owner);
  other = await createWedding(stranger);
  await withSuperuser(async (db) => {
    for (const [u, role] of [
      [partner, "partner"],
      [editor, "editor"],
      [viewer, "viewer"],
    ] as const)
      await db.query(
        "insert into public.memberships (wedding_id, user_id, role) values ($1, $2, $3)",
        [w, u.id, role],
      );
  });
  sides = await sidesOf(w);
  otherSide = (await sidesOf(other))[0]!.id;
});

describe("starting sides", () => {
  it("a new wedding starts with the partners' placeholders and Both", () => {
    expect(sides.map((s) => [s.name, s.partner])).toEqual([
      ["Partner one", 1],
      ["Partner two", 2],
      ["Both", null],
    ]);
  });

  it("uses the partners' names when the wedding is made with them", async () => {
    const id = (await ok(
      owner.client.rpc("create_wedding", {
        p_name: "Named",
        p_timezone: "America/Chicago",
        p_base_currency: "USD",
        p_partner_one_name: "Ada",
        p_partner_two_name: "ada",
      }),
    )) as string;
    // The same name twice keeps the second placeholder, as names are unique per wedding.
    expect((await sidesOf(id)).map((s) => s.name)).toEqual(["Ada", "Partner two", "Both"]);
  });

  it("a partner side follows the partner's name until someone renames it", async () => {
    const id = await createWedding(owner, { name: "Follow" });
    const [one, two] = await sidesOf(id);
    await q(
      "update public.weddings set partner_one_name = 'Cy', partner_two_name = 'Di' where id = $1",
      [id],
    );
    expect((await sidesOf(id)).map((s) => s.name)).toEqual(["Cy", "Di", "Both"]);
    await ok(
      owner.client.rpc("rename_guest_side", {
        p_wedding: id,
        p_side: two!.id,
        p_name: "Di’s family",
        p_version: (await sidesOf(id))[1]!.version,
      }),
    );
    await q(
      "update public.weddings set partner_one_name = 'Cyd', partner_two_name = 'Dee' where id = $1",
      [id],
    );
    const after = await sidesOf(id);
    expect(after.map((s) => s.name)).toEqual(["Cyd", "Di’s family", "Both"]);
    expect(after[0]!.id).toBe(one!.id);
  });
});

describe("who may read and change sides", () => {
  it("every member reads the list; another wedding's member reads none", async () => {
    for (const u of [owner, partner, editor, viewer]) {
      const { data } = await u.client.from("guest_sides").select("id").eq("wedding_id", w);
      expect(data).toHaveLength(3);
    }
    const { data } = await stranger.client.from("guest_sides").select("id").eq("wedding_id", w);
    expect(data).toEqual([]);
  });

  it("no member writes the table directly", async () => {
    const { error } = await owner.client
      .from("guest_sides")
      .insert({ wedding_id: w, name: "Direct" });
    expect(error).not.toBeNull();
    const { error: upd } = await owner.client
      .from("guest_sides")
      .update({ name: "Direct" })
      .eq("id", sides[2]!.id)
      .select();
    expect(upd?.code ?? "no rows").not.toBeNull();
    expect((await sidesOf(w))[2]!.name).toBe("Both");
  });

  it("owners and partners add and rename; editors and strangers cannot", async () => {
    expect(await code(editor.client.rpc("add_guest_side", { p_wedding: w, p_name: "Work" }))).toBe(
      "42501",
    );
    expect(
      await code(stranger.client.rpc("add_guest_side", { p_wedding: w, p_name: "Work" })),
    ).toBe("42501");
    await ok(partner.client.rpc("add_guest_side", { p_wedding: w, p_name: "  Work   friends " }));
    expect((await sidesOf(w)).map((s) => s.name)).toContain("Work friends");
    expect(
      await code(owner.client.rpc("add_guest_side", { p_wedding: w, p_name: "work FRIENDS" })),
    ).toBe("23505");
    expect(await code(owner.client.rpc("add_guest_side", { p_wedding: w, p_name: "   " }))).toBe(
      "22023",
    );
    const work = (await sidesOf(w)).find((s) => s.name === "Work friends")!;
    expect(
      await code(
        owner.client.rpc("rename_guest_side", {
          p_wedding: w,
          p_side: work.id,
          p_name: "Work",
          p_version: work.version + 1,
        }),
      ),
    ).toBe("55000");
    expect(
      await code(
        owner.client.rpc("rename_guest_side", {
          p_wedding: w,
          p_side: otherSide,
          p_name: "Mine now",
          p_version: 1,
        }),
      ),
    ).toBe("42501");
    await ok(
      owner.client.rpc("rename_guest_side", {
        p_wedding: w,
        p_side: work.id,
        p_name: "Work",
        p_version: work.version,
      }),
    );
    const audit = await q<{ action: string; safe_changes: object }>(
      "select action, safe_changes from public.audit_events where entity_id = $1 order by occurred_at, action",
      [work.id],
    );
    expect(audit).toEqual([
      { action: "guest_side.created", safe_changes: {} },
      { action: "guest_side.renamed", safe_changes: {} },
    ]);
  });

  it("allows at most six sides", async () => {
    const id = await createWedding(owner, { name: "Six" });
    for (const name of ["Four", "Five", "Six"])
      await ok(owner.client.rpc("add_guest_side", { p_wedding: id, p_name: name }));
    expect(await code(owner.client.rpc("add_guest_side", { p_wedding: id, p_name: "Seven" }))).toBe(
      "54000",
    );
  });
});

describe("a guest's side and the wedding party", () => {
  it("create_guest sets both; a side from another wedding is refused", async () => {
    const id = await guest("Side Example", { side_id: sides[0]!.id, wedding_party: true });
    expect(await guestRow(id)).toMatchObject({ side_id: sides[0]!.id, wedding_party: true });
    const plain = await guest("Plain Example");
    expect(await guestRow(plain)).toMatchObject({ side_id: null, wedding_party: false });
    expect(
      await code(
        owner.client.rpc("create_guest", {
          p_wedding: w,
          p_guest: { name: "Cross Example", side_id: otherSide },
        }),
      ),
    ).toBe("22023");
    expect(
      await code(
        owner.client.rpc("create_guest", {
          p_wedding: w,
          p_guest: { name: "Bad Example", wedding_party: "yes" },
        }),
      ),
    ).toBe("22023");
  });

  it("update_guest keeps both when the keys are absent and audits only field names", async () => {
    const id = await guest("Update Example", { side_id: sides[1]!.id, wedding_party: true });
    const before = await guestRow(id);
    await ok(
      owner.client.rpc("update_guest", {
        p_wedding: w,
        p_guest_id: id,
        p_expected_version: before.version,
        p_guest: { name: "Update Example", tags: ["kept"] },
      }),
    );
    const kept = await guestRow(id);
    expect(kept).toMatchObject({ side_id: sides[1]!.id, wedding_party: true });
    await ok(
      owner.client.rpc("update_guest", {
        p_wedding: w,
        p_guest_id: id,
        p_expected_version: kept.version,
        p_guest: { name: "Update Example", tags: ["kept"], side_id: null, wedding_party: false },
      }),
    );
    expect(await guestRow(id)).toMatchObject({ side_id: null, wedding_party: false });
    const [audit] = await q<{ safe_changes: { fields: string[] } }>(
      "select safe_changes from public.audit_events where entity_id = $1 and action = 'guest.updated' order by occurred_at desc limit 1",
      [id],
    );
    expect(audit!.safe_changes.fields.sort()).toEqual(["side", "wedding_party"]);
    expect(
      await code(
        owner.client.rpc("update_guest", {
          p_wedding: w,
          p_guest_id: id,
          p_expected_version: (await guestRow(id)).version,
          p_guest: { name: "Update Example", side_id: otherSide },
        }),
      ),
    ).toBe("22023");
  });

  it("bulk sets a side and the wedding party as planGuestBulk does", async () => {
    const a = await guest("Bulk A", { side_id: sides[0]!.id });
    const b = await guest("Bulk B");
    const items = async () => {
      const rows = await Promise.all([a, b].map(guestRow));
      return [a, b].map((id, i) => ({
        id,
        name: id,
        version: rows[i]!.version,
        householdName: null,
        ageGroup: null,
        tags: [],
        sideId: rows[i]!.side_id,
        weddingParty: rows[i]!.wedding_party,
      }));
    };
    const first = await items();
    const plan = planGuestBulk(first, { type: "side", sideId: sides[0]!.id });
    const res = (await ok(
      owner.client.rpc("bulk_update_guests", {
        p_wedding: w,
        p_items: first.map((i) => ({ id: i.id, version: i.version })),
        p_action: "side",
        p_value: sides[0]!.id,
      }),
    )) as { changed: number; unchanged: number };
    expect(res).toMatchObject({ changed: plan.change.length, unchanged: plan.unchanged.length });
    expect((await guestRow(b)).side_id).toBe(sides[0]!.id);

    const second = await items();
    expect(
      await code(
        owner.client.rpc("bulk_update_guests", {
          p_wedding: w,
          p_items: second.map((i) => ({ id: i.id, version: i.version })),
          p_action: "side",
          p_value: otherSide,
        }),
      ),
    ).toBe("22023");
    await ok(
      owner.client.rpc("bulk_update_guests", {
        p_wedding: w,
        p_items: second.map((i) => ({ id: i.id, version: i.version })),
        p_action: "wedding_party",
        p_value: "true",
      }),
    );
    expect((await guestRow(a)).wedding_party).toBe(true);
    expect(
      await code(
        owner.client.rpc("bulk_update_guests", {
          p_wedding: w,
          p_items: [{ id: a, version: (await guestRow(a)).version }],
          p_action: "wedding_party",
          p_value: "maybe",
        }),
      ),
    ).toBe("22023");
  });

  it("an import row and a new household carry a side", async () => {
    await ok(
      owner.client.rpc("commit_guest_import", {
        p_wedding: w,
        p_rows: [{ name: "Imported Example", side_id: sides[2]!.id, tags: ["Cousins"] }],
        p_idempotency_key: `import-${randomUUID()}`,
      }),
    );
    const [row] = await q<{ side_id: string | null }>(
      "select side_id from public.guests where wedding_id = $1 and full_name = 'Imported Example'",
      [w],
    );
    expect(row!.side_id).toBe(sides[2]!.id);
    expect(
      await code(
        owner.client.rpc("commit_guest_import", {
          p_wedding: w,
          p_rows: [{ name: "Cross Import", side_id: otherSide }],
          p_idempotency_key: `import-${randomUUID()}`,
        }),
      ),
    ).toBe("22023");
    await ok(
      owner.client.rpc("create_household_with_guests", {
        p_wedding: w,
        p_name: "Side Household",
        p_address: "",
        p_notes: "",
        p_guests: [{ name: "House Example", side_id: sides[1]!.id, wedding_party: true }],
        p_idempotency_key: `house-${randomUUID()}`,
      }),
    );
    const [house] = await q<GuestRow>(
      "select side_id, wedding_party, version from public.guests where wedding_id = $1 and full_name = 'House Example'",
      [w],
    );
    expect(house).toMatchObject({ side_id: sides[1]!.id, wedding_party: true });
  });
});

describe("removing a side", () => {
  it("needs the count the person saw, then clears it from its guests", async () => {
    await ok(owner.client.rpc("add_guest_side", { p_wedding: w, p_name: "Neighbours" }));
    const side = (await sidesOf(w)).find((s) => s.name === "Neighbours")!;
    const x = await guest("Neighbour X", { side_id: side.id });
    const y = await guest("Neighbour Y", { side_id: side.id });
    const gone = await guest("Neighbour Gone", { side_id: side.id });
    await q("update public.guests set archived_at = now() where id = $1", [gone]);
    const before = await guestRow(x);

    expect(
      await code(
        editor.client.rpc("remove_guest_side", {
          p_wedding: w,
          p_side: side.id,
          p_version: side.version,
          p_expected_guests: 2,
        }),
      ),
    ).toBe("42501");
    // Shown one guest, but two have it now: nothing changes.
    expect(
      await code(
        owner.client.rpc("remove_guest_side", {
          p_wedding: w,
          p_side: side.id,
          p_version: side.version,
          p_expected_guests: 1,
        }),
      ),
    ).toBe("55000");
    expect((await guestRow(x)).side_id).toBe(side.id);

    const n = await ok(
      owner.client.rpc("remove_guest_side", {
        p_wedding: w,
        p_side: side.id,
        p_version: side.version,
        p_expected_guests: 2,
      }),
    );
    expect(n).toBe(2);
    for (const id of [x, y, gone]) expect((await guestRow(id)).side_id).toBeNull();
    // The guest moved on, so an edit form opened before is stale.
    expect((await guestRow(x)).version).toBe(before.version + 1);
    expect((await sidesOf(w)).some((s) => s.id === side.id)).toBe(false);
    const [audit] = await q<{ safe_changes: object }>(
      "select safe_changes from public.audit_events where entity_id = $1 and action = 'guest_side.removed'",
      [side.id],
    );
    expect(audit!.safe_changes).toEqual({ guests: 2 });
  });

  it("refuses another wedding's side", async () => {
    expect(
      await code(
        owner.client.rpc("remove_guest_side", {
          p_wedding: w,
          p_side: otherSide,
          p_version: 1,
          p_expected_guests: 0,
        }),
      ),
    ).toBe("42501");
    expect((await sidesOf(other)).some((s) => s.id === otherSide)).toBe(true);
  });
});
