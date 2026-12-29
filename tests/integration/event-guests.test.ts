import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// ADR-075 (EVT-1): each event keeps its own guest list, apart from invitation links. Being on the
// list creates, sends and counts nothing; everyone with an active invitation is on it, from every
// path; revoking keeps named guests and drops plus-ones; removing from the event takes the guest
// off; set_event_guests changes the list only for guests without a link. Every name is synthetic.

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const token = () => {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: sha(raw) };
};
const key = () => `key-${randomUUID()}`;
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const client = () => `c-${randomUUID().slice(0, 12)}`;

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
let helper: TestUser; // editor granted the guest list
let viewer: TestUser; // editor with no areas
let stranger: TestUser;
let other: string;

async function listed(event: string) {
  return (
    await q<{ full_name: string }>(
      `select g.full_name from public.event_guests e join public.guests g on g.id = e.guest_id
        where e.event_id = $1 order by g.full_name`,
      [event],
    )
  ).map((r) => r.full_name);
}

/** A wedding with the Examples (Ada, Bo), Cy alone, Dee alone, and a Ceremony and Golf outing. */
async function setup() {
  const w = await createWedding(owner, { name: "Event lists (example)" });
  await withSuperuser((db) =>
    db.query(
      `insert into public.memberships (wedding_id, user_id, role, permissions) values
         ($1, $2, 'editor', '{"guests":true}'), ($1, $3, 'editor', '{}')`,
      [w, helper.id, viewer.id],
    ),
  );
  const guest = async (name: string, extra: Record<string, unknown> = {}) =>
    (await ok(
      owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name, ...extra } }),
    )) as string;
  const ada = await guest("Ada Example", { household: "The Examples" });
  const bo = await guest("Bo Example", { household: "The Examples" });
  const cy = await guest("Cy Alone");
  const dee = await guest("Dee Alone");
  const [hh] = await q<{ id: string }>(
    "select household_id as id from public.guests where id = $1",
    [ada],
  );
  const event = async (name: string, kind = "other") =>
    (await ok(
      owner.client.rpc("create_event", { p_wedding: w, p_event: { name, kind } }),
    )) as string;
  const ceremony = await event("Ceremony", "ceremony");
  const golf = await event("Golf outing");
  return { w, ada, bo, cy, dee, household: hh!.id, ceremony, golf };
}

async function invite(
  w: string,
  event: string,
  guestIds: string[],
  householdId: string | null,
  quota = 0,
) {
  const t = token();
  const rows = (await ok(
    owner.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: event,
      p_groups: [{ guestIds, householdId }],
      p_plus_one_quota: quota,
      p_expires_at: future(30),
      p_token_hashes: [t.hash],
      p_idempotency_key: key(),
    }),
  )) as { o_invitation_id: string }[];
  return { id: rows[0]!.o_invitation_id, raw: t.raw };
}

function setList(user: TestUser, w: string, event: string, add: string[], remove: string[] = []) {
  return user.client.rpc("set_event_guests", {
    p_wedding: w,
    p_event: event,
    p_add: add,
    p_remove: remove,
  });
}

type Member = { id: string; name: string; isPlusOne: boolean };
async function rsvpView(raw: string) {
  const r = await adminClient().rpc("rsvp_view", { p_token_hash: sha(raw), p_client: client() });
  return r.data as { version: number; members: Member[] };
}
function rsvpSubmit(raw: string, version: number, responses: unknown[], plusOne?: unknown) {
  return adminClient().rpc("rsvp_submit", {
    p_token_hash: sha(raw),
    p_client: client(),
    p_expected_version: version,
    p_responses: responses,
    ...(plusOne ? { p_plus_one: plusOne } : {}),
  });
}
const invitationVersion = async (id: string) =>
  (await q<{ version: number }>("select version from public.invitations where id = $1", [id]))[0]!
    .version;

beforeAll(async () => {
  owner = await createUser("event-guests-owner");
  helper = await createUser("event-guests-helper");
  viewer = await createUser("event-guests-viewer");
  stranger = await createUser("event-guests-stranger");
  other = await createWedding(stranger);
});

describe("everyone with a link is on the event's guest list", () => {
  it("adds invited guests, and a plus-one named through the RSVP", async () => {
    const s = await setup();
    const inv = await invite(s.w, s.ceremony, [s.ada, s.bo], s.household, 1);
    expect(await listed(s.ceremony)).toEqual(["Ada Example", "Bo Example"]);
    expect(await listed(s.golf)).toEqual([]);
    const view = await rsvpView(inv.raw);
    const ada = view.members.find((m) => m.name === "Ada Example")!;
    const sent = await rsvpSubmit(
      inv.raw,
      view.version,
      [{ memberId: ada.id, status: "accepted", mealOptionId: null }],
      { name: "Cy Plusone", mealOptionId: null },
    );
    expect(sent.error).toBeNull();
    expect(await listed(s.ceremony)).toEqual(["Ada Example", "Bo Example", "Cy Plusone"]);
  });

  it("links in bulk only the people already on an event's list, and adds nobody to a list (EVT-4)", async () => {
    const s = await setup();
    // Ada and Bo are planned for both events, Cy for the ceremony only, Dee for neither.
    await ok(setList(owner, s.w, s.ceremony, [s.ada, s.bo, s.cy]));
    await ok(setList(owner, s.w, s.golf, [s.ada, s.bo]));
    const preview = await ok(
      owner.client.rpc("preview_bulk_links", {
        p_wedding: s.w,
        p_event_ids: [s.ceremony, s.golf],
      }),
    );
    const keys = (preview as { o_key: string; o_status: string }[])
      .filter((r) => r.o_status === "new")
      .map((r) => r.o_key);
    await ok(
      owner.client.rpc("create_bulk_links", {
        p_wedding: s.w,
        p_event_ids: [s.ceremony, s.golf],
        p_keys: keys,
        p_plus_one_quota: 0,
        p_expires_at: future(30),
        // One link per event, plus the shared link when there are two or more events.
        p_token_hashes: Array.from({ length: keys.length * 3 }, () => token().hash),
        p_idempotency_key: key(),
      }),
    );
    // The lists are exactly as planned: creating links adds no one, and Dee was never linked.
    expect(await listed(s.ceremony)).toEqual(["Ada Example", "Bo Example", "Cy Alone"]);
    expect(await listed(s.golf)).toEqual(["Ada Example", "Bo Example"]);
    const linked = async (event: string) =>
      (
        await q<{ full_name: string }>(
          `select g.full_name from public.invitation_members m join public.guests g on g.id = m.guest_id
            where m.event_id = $1 and m.active order by g.full_name`,
          [event],
        )
      ).map((r) => r.full_name);
    expect(await linked(s.ceremony)).toEqual(["Ada Example", "Bo Example", "Cy Alone"]);
    expect(await linked(s.golf)).toEqual(["Ada Example", "Bo Example"]);
  });
});

describe("set_event_guests", () => {
  it("plans a guest list that creates, counts and shows nothing to guests", async () => {
    const s = await setup();
    const inv = await invite(s.w, s.ceremony, [s.ada], s.household);
    const demand = async () =>
      (
        (await ok(owner.client.rpc("event_demand", { p_wedding: s.w }))) as {
          event_id: string;
          invited: number;
          waiting_open: number;
        }[]
      ).find((d) => d.event_id === s.ceremony);
    const before = await demand();
    const r = (await ok(setList(owner, s.w, s.ceremony, [s.bo, s.cy]))) as {
      added: number;
      removed: number;
    };
    expect(r).toEqual({ added: 2, removed: 0 });
    expect(await listed(s.ceremony)).toEqual(["Ada Example", "Bo Example", "Cy Alone"]);
    // No invitation, no reply count, no place on Ada's RSVP link.
    const members = await q<{ n: number }>(
      "select count(*)::int as n from public.invitation_members where event_id = $1",
      [s.ceremony],
    );
    expect(members[0]!.n).toBe(1);
    expect(await demand()).toEqual(before);
    expect((await rsvpView(inv.raw)).members.map((m) => m.name)).toEqual(["Ada Example"]);
    // Seating still needs an invitation (ADR-070 unchanged).
    const layout = (await ok(
      owner.client.rpc("ensure_seating_layout", { p_wedding: s.w, p_event_id: s.ceremony }),
    )) as string;
    const table = (await ok(
      owner.client.rpc("add_seating_table", {
        p_wedding: s.w,
        p_layout: layout,
        p_label: "Table 1",
        p_capacity: 8,
      }),
    )) as string;
    expect(
      await code(
        owner.client.rpc("assign_guest_seat", {
          p_wedding: s.w,
          p_layout: layout,
          p_guest: s.bo,
          p_table: table,
        }),
      ),
    ).toBe("SE422");
  });

  it("takes planned guests off; a retry changes nothing; changes are audited by count", async () => {
    const s = await setup();
    await ok(setList(owner, s.w, s.golf, [s.ada, s.bo, s.cy]));
    expect(await ok(setList(owner, s.w, s.golf, [s.ada], [s.cy]))).toEqual({
      added: 0,
      removed: 1,
    });
    expect(await ok(setList(owner, s.w, s.golf, [s.ada], [s.cy]))).toEqual({
      added: 0,
      removed: 0,
    });
    expect(await listed(s.golf)).toEqual(["Ada Example", "Bo Example"]);
    const audits = await q<{ safe_changes: { added: number; removed: number } }>(
      `select safe_changes from public.audit_events
        where entity_id = $1 and action = 'event_guests.changed' order by occurred_at, id`,
      [s.golf],
    );
    expect(audits.map((a) => a.safe_changes)).toEqual([
      { added: 3, removed: 0 },
      { added: 0, removed: 1 },
    ]);
  });

  it("refuses taking off a guest who has a link: that is a removal from the event", async () => {
    const s = await setup();
    await invite(s.w, s.ceremony, [s.ada], s.household);
    expect(await code(setList(owner, s.w, s.ceremony, [], [s.ada]))).toBe("55006");
    expect(await listed(s.ceremony)).toEqual(["Ada Example"]);
  });

  it("refuses another wedding's guest or event, an archived guest and an id both ways", async () => {
    const s = await setup();
    const theirGuest = (await ok(
      stranger.client.rpc("create_guest", { p_wedding: other, p_guest: { name: "Elsewhere" } }),
    )) as string;
    const theirEvent = (await ok(
      stranger.client.rpc("create_event", {
        p_wedding: other,
        p_event: { name: "Theirs", kind: "other" },
      }),
    )) as string;
    expect(await code(setList(owner, s.w, s.golf, [theirGuest]))).toBe("42501");
    expect(await code(setList(owner, s.w, theirEvent, [s.ada]))).toBe("42501");
    expect(await code(setList(owner, other, theirEvent, [theirGuest]))).toBe("42501");
    expect(await code(setList(owner, s.w, s.golf, [s.ada], [s.ada]))).toBe("22023");
    const [dee] = await q<{ version: number }>("select version from public.guests where id = $1", [
      s.dee,
    ]);
    await ok(
      owner.client.rpc("set_guest_archived", {
        p_wedding: s.w,
        p_guest_id: s.dee,
        p_expected_version: dee!.version,
        p_archived: true,
      }),
    );
    expect(await code(setList(owner, s.w, s.golf, [s.dee]))).toBe("55000");
    expect(await listed(s.golf)).toEqual([]);
  });

  it("is for people who manage guests only", async () => {
    const s = await setup();
    expect(await code(setList(viewer, s.w, s.golf, [s.ada]))).toBe("42501");
    expect(await code(setList(stranger, s.w, s.golf, [s.ada]))).toBe("42501");
    expect(await code(setList(helper, s.w, s.golf, [s.ada]))).toBeNull();
  });
});

describe("add_event_guests", () => {
  it("puts guests on several events in one call, creating nothing, with a no-op retry", async () => {
    const s = await setup();
    await invite(s.w, s.ceremony, [s.ada], s.household);
    const call = () =>
      owner.client.rpc("add_event_guests", {
        p_wedding: s.w,
        p_events: [s.ceremony, s.golf, s.ceremony],
        p_guests: [s.ada, s.bo],
      });
    const first = (await ok(call())) as { added: number; events: { added: number }[] };
    // Ada already on the Ceremony through her link: 1 there, 2 on the Golf outing.
    expect(first.added).toBe(3);
    expect(first.events).toHaveLength(2);
    expect(await listed(s.ceremony)).toEqual(["Ada Example", "Bo Example"]);
    expect(await listed(s.golf)).toEqual(["Ada Example", "Bo Example"]);
    expect(((await ok(call())) as { added: number }).added).toBe(0);
    const links = await q<{ n: number }>(
      "select count(*)::int as n from public.invitation_members where wedding_id = $1",
      [s.w],
    );
    expect(links[0]!.n).toBe(1);
  });

  it("is all or nothing: another wedding's event or guest, or an archived guest, saves nothing", async () => {
    const s = await setup();
    const theirEvent = (await ok(
      stranger.client.rpc("create_event", {
        p_wedding: other,
        p_event: { name: "Theirs too", kind: "other" },
      }),
    )) as string;
    const add = (events: string[], guests: string[]) =>
      owner.client.rpc("add_event_guests", { p_wedding: s.w, p_events: events, p_guests: guests });
    expect(await code(add([s.golf, theirEvent], [s.ada]))).toBe("42501");
    const [dee] = await q<{ version: number }>("select version from public.guests where id = $1", [
      s.dee,
    ]);
    await ok(
      owner.client.rpc("set_guest_archived", {
        p_wedding: s.w,
        p_guest_id: s.dee,
        p_expected_version: dee!.version,
        p_archived: true,
      }),
    );
    expect(await code(add([s.ceremony, s.golf], [s.ada, s.dee]))).toBe("55000");
    expect(await code(add([], [s.ada]))).toBe("22023");
    expect(await code(add([s.golf], []))).toBe("22023");
    expect(await listed(s.ceremony)).toEqual([]);
    expect(await listed(s.golf)).toEqual([]);
    expect(
      await code(
        viewer.client.rpc("add_event_guests", {
          p_wedding: s.w,
          p_events: [s.golf],
          p_guests: [s.ada],
        }),
      ),
    ).toBe("42501");
  });
});

describe("links ending", () => {
  it("revoking a link keeps named guests on the list and drops plus-ones", async () => {
    const s = await setup();
    const inv = await invite(s.w, s.ceremony, [s.ada, s.bo], s.household, 1);
    const view = await rsvpView(inv.raw);
    const ada = view.members.find((m) => m.name === "Ada Example")!;
    await ok(
      rsvpSubmit(
        inv.raw,
        view.version,
        [{ memberId: ada.id, status: "accepted", mealOptionId: null }],
        {
          name: "Cy Plusone",
          mealOptionId: null,
        },
      ),
    );
    await ok(
      owner.client.rpc("revoke_invitation", {
        p_wedding: s.w,
        p_invitation_id: inv.id,
        p_expected_version: await invitationVersion(inv.id),
      }),
    );
    expect(await listed(s.ceremony)).toEqual(["Ada Example", "Bo Example"]);
    // With no link now, a named guest can be taken off the plan directly.
    expect(await ok(setList(owner, s.w, s.ceremony, [], [s.bo]))).toEqual({ added: 0, removed: 1 });
  });

  it("removing a guest from the event takes them off its list", async () => {
    const s = await setup();
    const inv = await invite(s.w, s.ceremony, [s.ada, s.bo], s.household);
    const [bo] = await q<{ id: string }>(
      "select id from public.invitation_members where guest_id = $1 and event_id = $2 and active",
      [s.bo, s.ceremony],
    );
    await ok(
      owner.client.rpc("remove_event_guest", {
        p_wedding: s.w,
        p_event: s.ceremony,
        p_member: bo!.id,
        p_invitation_version: await invitationVersion(inv.id),
      }),
    );
    expect(await listed(s.ceremony)).toEqual(["Ada Example"]);
  });

  it("removing the last named guest takes them and their plus-ones off", async () => {
    const s = await setup();
    const inv = await invite(s.w, s.ceremony, [s.cy], null, 1);
    const view = await rsvpView(inv.raw);
    const cy = view.members.find((m) => m.name === "Cy Alone")!;
    await ok(
      rsvpSubmit(
        inv.raw,
        view.version,
        [{ memberId: cy.id, status: "accepted", mealOptionId: null }],
        {
          name: "Di Plusone",
          mealOptionId: null,
        },
      ),
    );
    expect(await listed(s.ceremony)).toEqual(["Cy Alone", "Di Plusone"]);
    const [member] = await q<{ id: string }>(
      "select id from public.invitation_members where guest_id = $1 and event_id = $2 and active",
      [s.cy, s.ceremony],
    );
    await ok(
      owner.client.rpc("remove_event_guest", {
        p_wedding: s.w,
        p_event: s.ceremony,
        p_member: member!.id,
        p_invitation_version: await invitationVersion(inv.id),
      }),
    );
    expect(await listed(s.ceremony)).toEqual([]);
  });

  it("a plus-one the guest removes through the RSVP leaves the list", async () => {
    const s = await setup();
    const inv = await invite(s.w, s.ceremony, [s.ada], s.household, 1);
    let view = await rsvpView(inv.raw);
    const ada = view.members.find((m) => m.name === "Ada Example")!;
    await ok(
      rsvpSubmit(
        inv.raw,
        view.version,
        [{ memberId: ada.id, status: "accepted", mealOptionId: null }],
        {
          name: "Cy Plusone",
          mealOptionId: null,
        },
      ),
    );
    view = await rsvpView(inv.raw);
    const plusOne = view.members.find((m) => m.name === "Cy Plusone")!;
    await ok(
      rsvpSubmit(inv.raw, view.version, [
        { memberId: plusOne.id, status: "declined", mealOptionId: null, remove: true },
      ]),
    );
    expect(await listed(s.ceremony)).toEqual(["Ada Example"]);
  });
});

describe("reading event guest lists", () => {
  it("shows them only to people who manage guests, allows no direct writes, and goes with the event", async () => {
    const s = await setup();
    await ok(setList(owner, s.w, s.golf, [s.ada, s.cy]));
    const read = (u: TestUser) =>
      u.client.from("event_guests").select("guest_id").eq("wedding_id", s.w);
    expect((await read(owner)).data).toHaveLength(2);
    expect((await read(helper)).data).toHaveLength(2);
    expect((await read(viewer)).data ?? []).toEqual([]);
    expect((await read(stranger)).data ?? []).toEqual([]);
    const direct = await owner.client
      .from("event_guests")
      .insert({ wedding_id: s.w, event_id: s.golf, guest_id: s.dee });
    expect(direct.error).not.toBeNull();
    await q("delete from public.events where id = $1", [s.golf]);
    const left = await q<{ n: number }>(
      "select count(*)::int as n from public.event_guests where event_id = $1",
      [s.golf],
    );
    expect(left[0]!.n).toBe(0);
  });
});
