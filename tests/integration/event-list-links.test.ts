import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// EVT-4 (ADR-075): "Create links for everyone" starts from the event guest lists. Each household or
// guest gets links for exactly the events they are on; a mixed household gets each person only the
// events that person is on; existing links are never replaced or topped up; the plan says who is
// left out and why. Lists are set the way the product sets them (`set_event_guests`). Every name is
// synthetic.

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const tokens = (n: number) =>
  Array.from({ length: n }, () => sha(randomBytes(32).toString("base64url")));
const key = () => `evt4-${randomUUID()}`;
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

let owner: TestUser;
beforeAll(async () => {
  owner = await createUser("evt4-owner");
});

const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  withSuperuser(async (db) => (await db.query(sql, params)).rows as T[]);
const n = async (sql: string, params: unknown[]) =>
  Number((await q<{ n: string }>(sql, params))[0]!.n);
async function ok<T>(
  p: PromiseLike<{ data: T; error: { message: string; code?: string } | null }>,
) {
  const r = await p;
  if (r.error) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}

const household = async (w: string, name: string) =>
  (
    await q<{ id: string }>(
      "insert into public.households (wedding_id, name) values ($1,$2) returning id",
      [w, name],
    )
  )[0]!.id;
const guest = async (w: string, name: string, hh?: string) =>
  (await ok(
    owner.client.rpc("create_guest", {
      p_wedding: w,
      p_guest: { name },
      ...(hh && { p_household: hh }),
    }),
  )) as string;
const event = async (w: string, name: string) =>
  (await ok(
    owner.client.rpc("create_event", { p_wedding: w, p_event: { name, kind: "other" } }),
  )) as string;
const onList = (w: string, ev: string, add: string[], remove: string[] = []) =>
  ok(
    owner.client.rpc("set_event_guests", {
      p_wedding: w,
      p_event: ev,
      p_add: add,
      p_remove: remove,
    }),
  );

type Plan = {
  o_key: string;
  o_label: string;
  o_status: string;
  o_guests: number;
  o_plus_one: boolean;
  o_events: string[];
  o_people: { name: string; events: string[] }[];
  o_skipped: { event: string; reason: string; guests: number }[];
};
const preview = async (w: string, events: string[]) =>
  (await ok(
    owner.client.rpc("preview_bulk_links", { p_wedding: w, p_event_ids: events }),
  )) as Plan[];
const planOf = (rows: Plan[], label: string) => rows.find((r) => r.o_label === label);

type Made = {
  o_kind: string;
  o_key: string;
  o_label: string;
  o_guests: { name: string; events: string[] }[];
  o_event_ids: string[];
  o_hash_position: number | null;
  o_replayed: boolean;
};
function create(
  w: string,
  events: string[],
  keys: string[],
  hashes = tokens(60),
  idem = key(),
  expires = future(30),
) {
  return owner.client.rpc("create_bulk_links", {
    p_wedding: w,
    p_event_ids: events,
    p_keys: keys,
    p_plus_one_quota: 0,
    p_expires_at: expires,
    p_token_hashes: hashes,
    p_idempotency_key: idem,
  });
}
const made = (r: { data: unknown }) => (r.data ?? []) as Made[];
const keysOf = (rows: Plan[], ...labels: string[]) => labels.map((l) => planOf(rows, l)!.o_key);

/** An invitation made by hand, as a couple would from the event page. */
async function inviteByHand(w: string, ev: string, guestIds: string[], householdId: string | null) {
  const rows = (await ok(
    owner.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: ev,
      p_groups: [{ guestIds, householdId }],
      p_plus_one_quota: 0,
      p_expires_at: future(30),
      p_token_hashes: tokens(1),
      p_idempotency_key: key(),
    }),
  )) as { o_invitation_id: string }[];
  return rows[0]!.o_invitation_id;
}

/**
 * The Examples (Ada, Bo), the Samples (Cy), Dee alone and Eve alone; Ceremony, Reception and a Golf
 * outing. Nobody is on any list yet, so each test says who is on which.
 */
async function setup() {
  const w = await createWedding(owner, { name: "Event lists links (example)" });
  const hhA = await household(w, "The Examples");
  const hhB = await household(w, "The Samples");
  const ada = await guest(w, "Ada Example", hhA);
  const bo = await guest(w, "Bo Example", hhA);
  const cy = await guest(w, "Cy Sample", hhB);
  const dee = await guest(w, "Dee Alone");
  const eve = await guest(w, "Eve Alone");
  const ceremony = await event(w, "Ceremony");
  const reception = await event(w, "Reception");
  const golf = await event(w, "Golf outing");
  return { w, hhA, hhB, ada, bo, cy, dee, eve, ceremony, reception, golf };
}

describe("the plan starts from the event lists", () => {
  it("includes only people who are on a chosen event's list, and never plans a link for anyone else", async () => {
    const s = await setup();
    await onList(s.w, s.ceremony, [s.ada, s.dee]);
    await onList(s.w, s.reception, [s.dee]);

    const rows = await preview(s.w, [s.ceremony, s.reception]);
    // Bo, Cy and Eve are on no list, so they are not in the plan at all, and Ada's household row
    // holds only Ada.
    expect(rows.map((r) => r.o_label)).toEqual(["Dee Alone", "The Examples"]);
    expect(planOf(rows, "The Examples")).toMatchObject({
      o_status: "new",
      o_guests: 1,
      o_events: [s.ceremony],
      o_people: [{ name: "Ada Example", events: [s.ceremony] }],
    });
    expect(planOf(rows, "Dee Alone")).toMatchObject({
      o_events: [s.ceremony, s.reception],
      o_people: [{ name: "Dee Alone", events: [s.ceremony, s.reception] }],
    });
  });

  it("plans nothing when nobody is on a chosen list, even if guests exist who were never invited", async () => {
    const s = await setup();
    await onList(s.w, s.golf, [s.eve]);
    expect(await preview(s.w, [s.ceremony, s.reception])).toEqual([]);
    expect(await preview(s.w, [s.golf])).toHaveLength(1);
  });

  it("follows a change to a list, and leaves out archived guests and archived households", async () => {
    const s = await setup();
    await onList(s.w, s.ceremony, [s.dee, s.eve, s.cy]);
    await onList(s.w, s.ceremony, [], [s.eve]);
    await q("update public.guests set archived_at = now() where id = $1", [s.dee]);
    await q("update public.households set archived_at = now() where id = $1", [s.hhB]);
    expect(await preview(s.w, [s.ceremony])).toEqual([]);
  });

  it("orders each row's events as the call named them", async () => {
    const s = await setup();
    await onList(s.w, s.ceremony, [s.dee]);
    await onList(s.w, s.reception, [s.dee]);
    const rows = await preview(s.w, [s.reception, s.ceremony]);
    expect(rows[0]!.o_events).toEqual([s.reception, s.ceremony]);
  });
});

describe("a mixed household across events", () => {
  async function mixed() {
    const s = await setup();
    // Ada comes to both, Bo only to the ceremony, Cy (another household) only to the reception.
    await onList(s.w, s.ceremony, [s.ada, s.bo]);
    await onList(s.w, s.reception, [s.ada, s.cy]);
    return s;
  }

  it("shows each person only the events they are on", async () => {
    const s = await mixed();
    const rows = await preview(s.w, [s.ceremony, s.reception]);
    expect(planOf(rows, "The Examples")).toMatchObject({
      o_status: "new",
      o_guests: 2,
      o_events: [s.ceremony, s.reception],
      o_people: [
        { name: "Ada Example", events: [s.ceremony, s.reception] },
        { name: "Bo Example", events: [s.ceremony] },
      ],
      o_skipped: [],
    });
    expect(planOf(rows, "The Samples")).toMatchObject({
      o_events: [s.reception],
      o_people: [{ name: "Cy Sample", events: [s.reception] }],
    });
  });

  it("makes one invitation per event holding exactly the people on that event, and one link for the household", async () => {
    const s = await mixed();
    const rows = await preview(s.w, [s.ceremony, s.reception]);
    const res = await create(
      s.w,
      [s.ceremony, s.reception],
      keysOf(rows, "The Examples", "The Samples"),
    );
    expect(res.error).toBeNull();
    const out = made(res);
    const ex = out.find((r) => r.o_label === "The Examples")!;
    expect(ex.o_kind).toBe("party");
    expect(ex.o_event_ids).toEqual([s.ceremony, s.reception]);
    expect(ex.o_guests).toEqual([
      { name: "Ada Example", events: [s.ceremony, s.reception] },
      { name: "Bo Example", events: [s.ceremony] },
    ]);
    // The Samples are on one event, so they get that event's own link, not a party.
    const sm = out.find((r) => r.o_label === "The Samples")!;
    expect(sm.o_kind).toBe("event");
    expect(sm.o_event_ids).toEqual([s.reception]);

    const members = async (hh: string, ev: string) =>
      (
        await q<{ full_name: string }>(
          `select g.full_name from public.invitation_members m
             join public.invitations i on i.id = m.invitation_id
             join public.guests g on g.id = m.guest_id
            where i.household_id = $1 and m.event_id = $2 and m.active order by g.full_name`,
          [hh, ev],
        )
      ).map((r) => r.full_name);
    expect(await members(s.hhA, s.ceremony)).toEqual(["Ada Example", "Bo Example"]);
    expect(await members(s.hhA, s.reception)).toEqual(["Ada Example"]);
    expect(await members(s.hhB, s.ceremony)).toEqual([]);
    expect(await members(s.hhB, s.reception)).toEqual(["Cy Sample"]);
    expect(
      await n(
        `select count(distinct party_id) n from public.invitations where household_id = $1 and party_id is not null`,
        [s.hhA],
      ),
    ).toBe(1);
    expect(
      await n("select count(*) n from public.invitation_parties where wedding_id = $1", [s.w]),
    ).toBe(1);
    // Three invitations in all: the Examples' two and the Samples' one.
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      3,
    );
  });

  it("returns the same per-person events on a retry, without any link to show", async () => {
    const s = await mixed();
    const rows = await preview(s.w, [s.ceremony, s.reception]);
    const keys = keysOf(rows, "The Examples");
    const idem = key();
    const hashes = tokens(60);
    const expires = future(30);
    const events = [s.ceremony, s.reception];
    const first = made(await create(s.w, events, keys, hashes, idem, expires));
    const again = made(await create(s.w, events, keys, hashes, idem, expires));
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ o_replayed: true, o_hash_position: null });
    expect(again[0]!.o_guests.map((g) => g.name)).toEqual(["Ada Example", "Bo Example"]);
    const byName = Object.fromEntries(
      again[0]!.o_guests.map((g) => [g.name, [...g.events].sort()]),
    );
    expect(byName["Ada Example"]).toEqual([s.ceremony, s.reception].sort());
    expect(byName["Bo Example"]).toEqual([s.ceremony]);
    expect(first[0]!.o_replayed).toBe(false);
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      2,
    );
  });

  it("sizes the token pool from each ticked row's own events", async () => {
    const s = await mixed();
    const rows = await preview(s.w, [s.ceremony, s.reception]);
    const both = keysOf(rows, "The Examples", "The Samples");
    // The Examples need 2 invitations + 1 party link, the Samples 1: four hashes in all.
    const short = await create(s.w, [s.ceremony, s.reception], both, tokens(3));
    expect(short.error?.code).toBe("40001");
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      0,
    );
    const exact = await create(s.w, [s.ceremony, s.reception], both, tokens(4));
    expect(exact.error).toBeNull();
    // The Samples alone, being on one event, need just one.
    const s2 = await mixed();
    const r2 = await preview(s2.w, [s2.ceremony, s2.reception]);
    expect(
      (await create(s2.w, [s2.ceremony, s2.reception], keysOf(r2, "The Samples"), tokens(1))).error,
    ).toBeNull();
  });

  it("writes an audit row that counts what was made, and names no one", async () => {
    const s = await mixed();
    const rows = await preview(s.w, [s.ceremony, s.reception]);
    await create(s.w, [s.ceremony, s.reception], keysOf(rows, "The Examples", "The Samples"));
    const [audit] = await q<{ safe_changes: Record<string, number>; text: string }>(
      `select safe_changes, safe_changes::text as text from public.audit_events
        where wedding_id = $1 and action = 'invitation.bulk_created'`,
      [s.w],
    );
    expect(audit!.safe_changes).toEqual({
      households: 2,
      events: 2,
      invitations: 3,
      allEventLinks: 1,
    });
    expect(audit!.text).not.toMatch(/Example|Sample|Ada|Cy/);
  });

  it("creates no list membership of its own: everyone it links was already on the list", async () => {
    const s = await mixed();
    const before = await n("select count(*) n from public.event_guests where wedding_id = $1", [
      s.w,
    ]);
    const rows = await preview(s.w, [s.ceremony, s.reception]);
    await create(s.w, [s.ceremony, s.reception], keysOf(rows, "The Examples", "The Samples"));
    expect(await n("select count(*) n from public.event_guests where wedding_id = $1", [s.w])).toBe(
      before,
    );
    // Bo is not on the reception list, so he has no reception place and was never planned for one.
    expect(
      await n(
        "select count(*) n from public.invitation_members where guest_id = $1 and event_id = $2",
        [s.bo, s.reception],
      ),
    ).toBe(0);
  });
});

describe("guests who already hold a link", () => {
  it("leaves them alone for that event and links them for the others", async () => {
    const s = await setup();
    await onList(s.w, s.ceremony, [s.ada, s.bo]);
    await onList(s.w, s.reception, [s.ada, s.bo]);
    // The Examples already have the ceremony, made by hand as a household link.
    await inviteByHand(s.w, s.ceremony, [s.ada, s.bo], s.hhA);

    const only = await preview(s.w, [s.ceremony]);
    expect(planOf(only, "The Examples")).toMatchObject({
      o_status: "has_link",
      o_events: [],
      o_skipped: [{ event: s.ceremony, reason: "has_link", guests: 2 }],
    });
    const both = await preview(s.w, [s.ceremony, s.reception]);
    expect(planOf(both, "The Examples")).toMatchObject({
      o_status: "new",
      o_events: [s.reception],
      o_skipped: [{ event: s.ceremony, reason: "has_link", guests: 2 }],
    });

    const res = await create(s.w, [s.ceremony, s.reception], keysOf(both, "The Examples"));
    expect(res.error).toBeNull();
    // One new link, for the reception alone; the ceremony link is untouched.
    expect(made(res)[0]).toMatchObject({ o_kind: "event", o_event_ids: [s.reception] });
    expect(
      await n(
        "select count(*) n from public.invitations where household_id = $1 and event_id = $2",
        [s.hhA, s.ceremony],
      ),
    ).toBe(1);
  });

  it("never tops up a household's link: someone added to the list later is named, not added to it", async () => {
    const s = await setup();
    await onList(s.w, s.ceremony, [s.ada]);
    await inviteByHand(s.w, s.ceremony, [s.ada], s.hhA);
    // Bo is put on the ceremony list after Ada's household link was made.
    await onList(s.w, s.ceremony, [s.bo]);

    const rows = await preview(s.w, [s.ceremony]);
    expect(planOf(rows, "The Examples")).toMatchObject({
      o_status: "has_link",
      o_guests: 0,
      // Ordered by event, then reason: Ada has a link, Bo isn't on the household's.
      o_skipped: [
        { event: s.ceremony, reason: "has_link", guests: 1 },
        { event: s.ceremony, reason: "household_link", guests: 1 },
      ],
    });
    // With another event Bo is on, the household still gets that link and the ceremony is named.
    await onList(s.w, s.reception, [s.bo]);
    const both = await preview(s.w, [s.ceremony, s.reception]);
    expect(planOf(both, "The Examples")).toMatchObject({
      o_status: "new",
      o_events: [s.reception],
      o_people: [{ name: "Bo Example", events: [s.reception] }],
    });
    expect(planOf(both, "The Examples")!.o_skipped).toContainEqual({
      event: s.ceremony,
      reason: "household_link",
      guests: 1,
    });
    const res = await create(s.w, [s.ceremony, s.reception], keysOf(both, "The Examples"));
    expect(res.error).toBeNull();
    // Bo still has no ceremony place: nothing was added to Ada's link.
    expect(
      await n(
        "select count(*) n from public.invitation_members where guest_id = $1 and event_id = $2",
        [s.bo, s.ceremony],
      ),
    ).toBe(0);
  });

  it("names a link that ended and leaves it alone, so its replies are never dropped", async () => {
    const s = await setup();
    await onList(s.w, s.ceremony, [s.dee, s.ada]);
    const solo = await inviteByHand(s.w, s.ceremony, [s.dee], null);
    const home = await inviteByHand(s.w, s.ceremony, [s.ada], s.hhA);
    await q(
      "update public.invitations set expires_at = now() - interval '1 day' where id = any ($1)",
      [[solo, home]],
    );
    await onList(s.w, s.ceremony, [s.bo]);

    const rows = await preview(s.w, [s.ceremony]);
    expect(planOf(rows, "Dee Alone")).toMatchObject({
      o_status: "expired",
      o_skipped: [{ event: s.ceremony, reason: "expired", guests: 1 }],
    });
    // Ada's household link ended too, so Bo is not given a second link beside it.
    expect(planOf(rows, "The Examples")).toMatchObject({ o_status: "expired", o_guests: 0 });
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      2,
    );
  });

  it("leaves out someone whose link was revoked, who stays on the list, and still links the rest", async () => {
    const s = await setup();
    await onList(s.w, s.ceremony, [s.cy, s.dee]);
    await onList(s.w, s.reception, [s.cy]);
    const inv = await inviteByHand(s.w, s.ceremony, [s.cy], s.hhB);
    await ok(
      owner.client.rpc("revoke_invitation", {
        p_wedding: s.w,
        p_invitation_id: inv,
        p_expected_version: 1,
      }),
    );
    // Revoking keeps a named guest on the list, now with no live link.
    expect(
      await n("select count(*) n from public.event_guests where event_id = $1 and guest_id = $2", [
        s.ceremony,
        s.cy,
      ]),
    ).toBe(1);

    const rows = await preview(s.w, [s.ceremony, s.reception]);
    expect(planOf(rows, "The Samples")).toMatchObject({
      o_status: "new",
      o_events: [s.reception],
      o_skipped: [{ event: s.ceremony, reason: "revoked_before", guests: 1 }],
    });
    expect(planOf(await preview(s.w, [s.ceremony]), "The Samples")).toMatchObject({
      o_status: "revoked_before",
    });
  });

  it("treats a guest who already has a place on an event by hand as linked for that event only", async () => {
    const s = await setup();
    await onList(s.w, s.ceremony, [s.dee]);
    await onList(s.w, s.reception, [s.dee]);
    await inviteByHand(s.w, s.ceremony, [s.dee], null);
    const rows = await preview(s.w, [s.ceremony, s.reception]);
    expect(planOf(rows, "Dee Alone")).toMatchObject({
      o_status: "new",
      o_events: [s.reception],
      o_skipped: [{ event: s.ceremony, reason: "has_link", guests: 1 }],
    });
  });
});

describe("a household too large for one link", () => {
  it("is named too large when more than 12 of its people are on one event, and gets nothing", async () => {
    const s = await setup();
    const big = await household(s.w, "The Many");
    const crowd: string[] = [];
    for (let i = 0; i < 13; i++)
      crowd.push(await guest(s.w, `Many ${String(i).padStart(2, "0")}`, big));
    await onList(s.w, s.ceremony, crowd);
    // Twelve on the reception is fine, but the ceremony's thirteen make the whole row too large.
    await onList(s.w, s.reception, crowd.slice(0, 12));
    const rows = await preview(s.w, [s.ceremony, s.reception]);
    expect(planOf(rows, "The Many")).toMatchObject({
      o_status: "too_large",
      o_events: [],
      o_guests: 0,
    });
    expect(planOf(await preview(s.w, [s.reception]), "The Many")).toMatchObject({
      o_status: "new",
      o_guests: 12,
    });
  });
});

describe("a list that changes after the check", () => {
  it("refuses the call and writes nothing when a ticked person is taken off the list", async () => {
    const s = await setup();
    await onList(s.w, s.ceremony, [s.dee, s.eve]);
    const rows = await preview(s.w, [s.ceremony]);
    const ticked = keysOf(rows, "Dee Alone", "Eve Alone");
    await onList(s.w, s.ceremony, [], [s.eve]);
    const res = await create(s.w, [s.ceremony], ticked);
    expect(res.error?.code).toBe("40001");
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      0,
    );
    // Ticking only who is still on the list works.
    expect((await create(s.w, [s.ceremony], keysOf(rows, "Dee Alone"))).error).toBeNull();
  });

  it("does not link someone put on the list after the check, because nobody reviewed them", async () => {
    const s = await setup();
    await onList(s.w, s.ceremony, [s.dee]);
    const rows = await preview(s.w, [s.ceremony]);
    await onList(s.w, s.ceremony, [s.eve]);
    const res = await create(s.w, [s.ceremony], keysOf(rows, "Dee Alone"));
    expect(res.error).toBeNull();
    expect(made(res)).toHaveLength(1);
    expect(planOf(await preview(s.w, [s.ceremony]), "Eve Alone")?.o_status).toBe("new");
    expect(
      await n("select count(*) n from public.invitation_members where guest_id = $1", [s.eve]),
    ).toBe(0);
  });

  it("refuses when a ticked household is given a link meanwhile", async () => {
    const s = await setup();
    await onList(s.w, s.ceremony, [s.ada, s.bo]);
    const rows = await preview(s.w, [s.ceremony]);
    await inviteByHand(s.w, s.ceremony, [s.ada, s.bo], s.hhA);
    expect((await create(s.w, [s.ceremony], keysOf(rows, "The Examples"))).error?.code).toBe(
      "40001",
    );
  });
});

describe("who may use it", () => {
  it("is refused to anyone who cannot manage guests, and reads only their own wedding", async () => {
    const s = await setup();
    const other = await setup();
    await onList(s.w, s.ceremony, [s.dee]);
    await onList(other.w, other.ceremony, [other.dee]);
    const stranger = await createUser("evt4-stranger");
    const asStranger = await stranger.client.rpc("preview_bulk_links", {
      p_wedding: s.w,
      p_event_ids: [s.ceremony],
    });
    expect(asStranger.error?.code).toBe("42501");
    // Another wedding's event is refused, not quietly planned.
    const crossed = await owner.client.rpc("preview_bulk_links", {
      p_wedding: s.w,
      p_event_ids: [other.ceremony],
    });
    expect(crossed.error?.code).toBe("42501");
    expect(await preview(s.w, [s.ceremony])).toHaveLength(1);
  });
});
