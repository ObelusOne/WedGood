import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// ADR-077 amendment: Edit guest saves the guest's fields and their events in one transaction
// (update_guest_and_events). Everything is saved or nothing is: a refused event refuses the field
// edit too, and the reverse. Each part keeps its own function's rules (update_guest's version,
// set_event_guests refusing a guest with a link, remove_event_guest's link version). Every name
// is synthetic.

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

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

let owner: TestUser;
let viewer: TestUser; // editor with no areas
let stranger: TestUser;
let otherEvent: string;

async function setup() {
  const w = await createWedding(owner, { name: "Save with events (example)" });
  await withSuperuser((db) =>
    db.query(
      `insert into public.memberships (wedding_id, user_id, role, permissions)
       values ($1, $2, 'editor', '{}')`,
      [w, viewer.id],
    ),
  );
  const guest = async (name: string) =>
    (await ok(owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name } }))) as string;
  const event = async (name: string) =>
    (await ok(
      owner.client.rpc("create_event", { p_wedding: w, p_event: { name, kind: "other" } }),
    )) as string;
  return {
    w,
    ada: await guest("Ada Example"),
    bo: await guest("Bo Example"),
    ceremony: await event("Ceremony"),
    golf: await event("Golf outing"),
    brunch: await event("Brunch"),
  };
}

async function invite(w: string, event: string, guestIds: string[]) {
  const raw = randomBytes(32).toString("base64url");
  await ok(
    owner.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: event,
      p_groups: [{ guestIds, householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: future(30),
      p_token_hashes: [sha(raw)],
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
}

async function guestRow(id: string) {
  return (
    await q<{ full_name: string; version: number }>(
      "select full_name, version from public.guests where id = $1",
      [id],
    )
  )[0]!;
}
async function eventsOf(guest: string) {
  return (
    await q<{ name: string }>(
      `select e.name from public.event_guests eg join public.events e on e.id = eg.event_id
        where eg.guest_id = $1 order by e.name`,
      [guest],
    )
  ).map((r) => r.name);
}
async function link(guest: string, event: string) {
  const rows = await q<{ member: string; version: number }>(
    `select m.id as member, i.version from public.invitation_members m
       join public.invitations i on i.id = m.invitation_id
      where m.guest_id = $1 and m.event_id = $2 and m.active`,
    [guest, event],
  );
  return rows[0] ?? null;
}

type Changes = {
  add?: string[];
  remove?: string[];
  links?: { event: string; member: string; version: number }[];
};
function save(user: TestUser, w: string, guest: string, version: number, name: string, c: Changes) {
  return user.client.rpc("update_guest_and_events", {
    p_wedding: w,
    p_guest_id: guest,
    p_expected_version: version,
    p_guest: { name },
    p_add: c.add ?? [],
    p_remove: c.remove ?? [],
    p_remove_links: c.links ?? [],
  });
}

beforeAll(async () => {
  owner = await createUser("save-events-owner");
  viewer = await createUser("save-events-viewer");
  stranger = await createUser("save-events-stranger");
  const other = await createWedding(stranger);
  otherEvent = (await ok(
    stranger.client.rpc("create_event", {
      p_wedding: other,
      p_event: { name: "Elsewhere", kind: "other" },
    }),
  )) as string;
});

describe("update_guest_and_events", () => {
  it("saves the fields, adds, takes off and removes a link in one go", async () => {
    const s = await setup();
    await ok(
      owner.client.rpc("set_event_guests", {
        p_wedding: s.w,
        p_event: s.golf,
        p_add: [s.ada],
        p_remove: [],
      }),
    );
    await invite(s.w, s.ceremony, [s.ada]);
    const placed = (await link(s.ada, s.ceremony))!;
    const before = await guestRow(s.ada);
    const result = await ok(
      save(owner, s.w, s.ada, before.version, "Ada Renamed", {
        add: [s.brunch],
        remove: [s.golf],
        links: [{ event: s.ceremony, ...placed }],
      }),
    );
    expect(result).toEqual({ added: 1, removed: 2 });
    const after = await guestRow(s.ada);
    expect(after.full_name).toBe("Ada Renamed");
    expect(after.version).toBe(before.version + 1);
    expect(await eventsOf(s.ada)).toEqual(["Brunch"]);
    expect(await link(s.ada, s.ceremony)).toBeNull();
    // Each part wrote its own audit rows, as when done alone. Ada was the link's only named
    // guest, so removing her closed it (remove_event_guest revokes such a link).
    const actions = (
      await q<{ action: string }>(
        "select action from public.audit_events where wedding_id = $1 order by occurred_at, id",
        [s.w],
      )
    ).map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining(["guest.updated", "event_guests.changed", "invitation.revoked"]),
    );
  });

  it("saves nothing when the guest changed since the form opened", async () => {
    const s = await setup();
    const before = await guestRow(s.ada);
    expect(
      await code(save(owner, s.w, s.ada, before.version - 1, "Ada Stale", { add: [s.brunch] })),
    ).toBe("55000");
    expect((await guestRow(s.ada)).full_name).toBe("Ada Example");
    expect(await eventsOf(s.ada)).toEqual([]);
  });

  it("saves nothing when a guest to take off has a link by now, or a link's version moved", async () => {
    const s = await setup();
    await invite(s.w, s.golf, [s.ada]);
    let v = (await guestRow(s.ada)).version;
    // The form thought Golf had no link: set_event_guests refuses, and the rename is undone.
    expect(
      await code(save(owner, s.w, s.ada, v, "Ada Renamed", { add: [s.brunch], remove: [s.golf] })),
    ).toBe("55006");
    expect((await guestRow(s.ada)).full_name).toBe("Ada Example");
    expect(await eventsOf(s.ada)).toEqual(["Golf outing"]);

    const placed = (await link(s.ada, s.golf))!;
    v = (await guestRow(s.ada)).version;
    expect(
      await code(
        save(owner, s.w, s.ada, v, "Ada Renamed", {
          links: [{ event: s.golf, member: placed.member, version: placed.version + 1 }],
        }),
      ),
    ).toBe("55000");
    expect((await guestRow(s.ada)).full_name).toBe("Ada Example");
    expect(await link(s.ada, s.golf)).not.toBeNull();
  });

  it("refuses a link place that is not this guest's", async () => {
    const s = await setup();
    await invite(s.w, s.golf, [s.bo]);
    const bos = (await link(s.bo, s.golf))!;
    const v = (await guestRow(s.ada)).version;
    expect(
      await code(save(owner, s.w, s.ada, v, "Ada Example", { links: [{ event: s.golf, ...bos }] })),
    ).toBe("55000");
    expect(await link(s.bo, s.golf)).not.toBeNull();
  });

  it("refuses repeated events, another wedding's event, and people who can't manage guests", async () => {
    const s = await setup();
    const v = (await guestRow(s.ada)).version;
    expect(await code(save(owner, s.w, s.ada, v, "Ada", { add: [s.golf], remove: [s.golf] }))).toBe(
      "22023",
    );
    expect(await code(save(owner, s.w, s.ada, v, "Ada", { add: [s.golf, s.golf] }))).toBe("22023");
    expect(await code(save(owner, s.w, s.ada, v, "Ada", { add: [otherEvent] }))).toBe("42501");
    expect(await code(save(viewer, s.w, s.ada, v, "Ada", { add: [s.golf] }))).toBe("42501");
    expect(await code(save(stranger, s.w, s.ada, v, "Ada", { add: [s.golf] }))).toBe("42501");
    expect(
      await code(
        owner.client.rpc("update_guest_and_events", {
          p_wedding: s.w,
          p_guest_id: s.ada,
          p_expected_version: v,
          p_guest: { name: "Ada" },
          p_add: [],
          p_remove: [],
          p_remove_links: [{ event: s.golf }],
        }),
      ),
    ).toBe("22023");
    expect((await guestRow(s.ada)).version).toBe(v);
    expect(await eventsOf(s.ada)).toEqual([]);
  });
});
