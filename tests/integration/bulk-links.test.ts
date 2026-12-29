import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  adminClient,
  anonClient,
  createUser,
  createWedding,
  withSuperuser,
  type TestUser,
} from "./helpers";

// RF-03D, EVT-4: links for the people on the events' guest lists who have none yet. Each household
// or guest gets links for exactly the events they are on. Real local Postgres, PostgREST and RLS.

let owner: TestUser;

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const newToken = () => {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: sha(raw) };
};
const pool = (n: number) => Array.from({ length: n }, newToken);
const key = () => `bulk-${randomUUID()}`;
const client = () => `c-${randomUUID().slice(0, 12)}`;
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

beforeAll(async () => {
  owner = await createUser("bulk-owner");
});

async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return withSuperuser(async (db) => (await db.query(sql, params)).rows as T[]);
}
async function n(sql: string, params: unknown[]) {
  return Number((await q<{ n: string }>(sql, params))[0]!.n);
}
async function ok<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}

async function household(w: string, name: string) {
  return (
    await q<{ id: string }>(
      "insert into public.households (wedding_id, name) values ($1,$2) returning id",
      [w, name],
    )
  )[0]!.id;
}
async function guest(w: string, name: string, hh?: string) {
  return (await ok(
    owner.client.rpc("create_guest", {
      p_wedding: w,
      p_guest: { name },
      ...(hh && { p_household: hh }),
    }),
  )) as string;
}
async function event(w: string, name: string) {
  return (await ok(
    owner.client.rpc("create_event", { p_wedding: w, p_event: { name, kind: "other" } }),
  )) as string;
}

/** Puts each guest on each event's guest list (planned, no link). Fixture data, written directly. */
async function putOnLists(w: string, eventIds: string[], guestIds: string[]) {
  await q(
    `insert into public.event_guests (wedding_id, event_id, guest_id)
       select $1, e, g from unnest($2::uuid[]) e cross join unnest($3::uuid[]) g
     on conflict do nothing`,
    [w, eventIds, guestIds],
  );
}

type Row = {
  o_kind: "party" | "event";
  o_key: string;
  o_household_id: string | null;
  o_label: string;
  o_guests: { name: string; events: string[] }[];
  o_event_ids: string[];
  o_hash_position: number | null;
  o_replayed: boolean;
};

/**
 * One call. `keys` are the households ticked; left out, everyone the preview says can get a link is
 * ticked (a caller who may not preview gets a made-up key: the permission check comes first).
 */
async function bulk(
  u: TestUser,
  w: string,
  events: string[],
  opts: {
    hashes?: { hash: string }[];
    key?: string;
    quota?: number;
    expires?: string;
    deadline?: string;
    keys?: string[];
  } = {},
) {
  let keys = opts.keys;
  if (!keys) {
    const seen = await u.client.rpc("preview_bulk_links", { p_wedding: w, p_event_ids: events });
    const eligible = ((seen.data ?? []) as { o_key: string; o_status: string }[])
      .filter((r) => r.o_status === "new")
      .map((r) => r.o_key)
      .slice(0, 200);
    keys = eligible.length > 0 ? eligible : [`h:${randomUUID()}`];
  }
  return u.client.rpc("create_bulk_links", {
    p_wedding: w,
    p_event_ids: events,
    p_keys: keys,
    p_plus_one_quota: opts.quota ?? 0,
    p_expires_at: opts.expires ?? future(30),
    p_token_hashes: (opts.hashes ?? pool(40)).map((t) => t.hash),
    p_idempotency_key: opts.key ?? key(),
    ...(opts.deadline && { p_deadline: opts.deadline }),
  });
}
const rowsOf = (r: { data: unknown }) => (r.data ?? []) as Row[];

type Preview = {
  o_key: string;
  o_label: string;
  o_status: string;
  o_guests: number;
  o_plus_one: boolean;
  o_events: string[];
  o_people: { name: string; events: string[] }[];
  o_skipped: { event: string; reason: string; guests: number }[];
};
async function preview(u: TestUser, w: string, events: string[]) {
  const r = await u.client.rpc("preview_bulk_links", { p_wedding: w, p_event_ids: events });
  return { ...r, rows: (r.data ?? []) as Preview[] };
}
const statusOf = (rows: Preview[], label: string) =>
  rows.find((r) => r.o_label === label)?.o_status;

/** Two households, one guest alone, and two events, all four guests on both lists. Example names. */
async function setup() {
  const w = await createWedding(owner, { name: "Links (example)" });
  const hhA = await household(w, "The Examples");
  const hhB = await household(w, "The Samples");
  const ada = await guest(w, "Ada Example", hhA);
  const bo = await guest(w, "Bo Example", hhA);
  const cy = await guest(w, "Cy Sample", hhB);
  const dee = await guest(w, "Dee Alone");
  const ceremony = await event(w, "Ceremony");
  const reception = await event(w, "Reception");
  await putOnLists(w, [ceremony, reception], [ada, bo, cy, dee]);
  return { w, hhA, hhB, ada, bo, cy, dee, ceremony, reception };
}

describe("create_bulk_links", () => {
  it("makes one link for all events per household and per guest on their own", async () => {
    const s = await setup();
    const tokens = pool(40);
    const res = await bulk(owner, s.w, [s.ceremony, s.reception], { hashes: tokens });
    expect(res.error).toBeNull();
    const rows = rowsOf(res);
    expect(rows.map((r) => r.o_label)).toEqual(["Dee Alone", "The Examples", "The Samples"]);
    expect(rows.every((r) => r.o_kind === "party" && !r.o_replayed)).toBe(true);
    const ex = rows.find((r) => r.o_label === "The Examples")!;
    expect(ex.o_guests.map((g) => g.name)).toEqual(["Ada Example", "Bo Example"]);
    expect(ex.o_event_ids).toEqual([s.ceremony, s.reception]);
    expect(ex.o_household_id).toBe(s.hhA);

    // Six invitations (three groups, two events), three parties.
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      6,
    );
    expect(
      await n("select count(*) n from public.invitation_parties where wedding_id = $1", [s.w]),
    ).toBe(3);
    expect(
      await n("select count(*) n from public.invitation_members where wedding_id = $1 and active", [
        s.w,
      ]),
    ).toBe(8);
    // Each party covers one invitation per event, and the index names the party's own hash.
    for (const r of rows) {
      const p = await q<{ id: string }>(
        "select id from public.invitation_parties where wedding_id = $1 and token_hash = $2",
        [s.w, tokens[r.o_hash_position! - 1]!.hash],
      );
      expect(p).toHaveLength(1);
      expect(
        await n("select count(*) n from public.invitations where party_id = $1", [p[0]!.id]),
      ).toBe(2);
    }
    // The link works: the guest page for the party opens with the household's name.
    const ada = rows.find((r) => r.o_label === "The Examples")!;
    const v = await adminClient().rpc("rsvp_party_view", {
      p_token_hash: tokens[ada.o_hash_position! - 1]!.hash,
      p_client: client(),
    });
    expect(v.error).toBeNull();
    expect((v.data as { events: unknown[] }).events).toHaveLength(2);
  });

  it("keeps no raw token and nothing the guests could be named by in the audit row", async () => {
    const s = await setup();
    const tokens = pool(40);
    const res = await bulk(owner, s.w, [s.ceremony, s.reception], { hashes: tokens });
    const raws = tokens.slice(0, 12).map((t) => t.raw);
    for (const raw of raws) {
      const hits = await q(
        `select 1 from public.invitations where token_hash = $1 or label = $1
         union all select 1 from public.invitation_parties where token_hash = $1 or label = $1`,
        [raw],
      );
      expect(hits).toEqual([]);
    }
    const stored = await q<{ token_hash: string }>(
      "select token_hash from public.invitations where wedding_id = $1",
      [s.w],
    );
    expect(stored.every((r) => /^[0-9a-f]{64}$/.test(r.token_hash))).toBe(true);
    const audit = await q<{ safe_changes: Record<string, unknown> }>(
      `select safe_changes from public.audit_events
        where wedding_id = $1 and action = 'invitation.bulk_created'`,
      [s.w],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.safe_changes).toEqual({
      households: 3,
      events: 2,
      invitations: 6,
      allEventLinks: 3,
    });
    expect(JSON.stringify(audit)).not.toMatch(/Example|Sample|Alone/);
    expect(rowsOf(res)).toHaveLength(3);
  });

  it("makes only per-event links when one event is chosen", async () => {
    const s = await setup();
    const tokens = pool(10);
    const rows = rowsOf(await bulk(owner, s.w, [s.ceremony], { hashes: tokens }));
    expect(rows.map((r) => r.o_kind)).toEqual(["event", "event", "event"]);
    expect(
      await n("select count(*) n from public.invitation_parties where wedding_id = $1", [s.w]),
    ).toBe(0);
    const hashes = new Set(
      (
        await q<{ token_hash: string }>(
          "select token_hash from public.invitations where wedding_id = $1",
          [s.w],
        )
      ).map((r) => r.token_hash),
    );
    expect(rows.every((r) => hashes.has(tokens[r.o_hash_position! - 1]!.hash))).toBe(true);
  });

  it("applies the plus-one allowance, reply-by date and end date to every link", async () => {
    const s = await setup();
    const expires = future(40);
    const deadline = future(20);
    expect(
      (await bulk(owner, s.w, [s.ceremony, s.reception], { quota: 2, expires, deadline })).error,
    ).toBeNull();
    const inv = await q<{ plus_one_quota: number; same: boolean; dl: boolean }>(
      `select plus_one_quota, expires_at = $2::timestamptz as same, deadline = $3::timestamptz as dl
         from public.invitations where wedding_id = $1`,
      [s.w, expires, deadline],
    );
    expect(inv).toHaveLength(6);
    expect(inv.every((r) => r.plus_one_quota === 2 && r.same && r.dl)).toBe(true);
    expect(
      await n(
        "select count(*) n from public.invitation_parties where wedding_id = $1 and expires_at = $2::timestamptz",
        [s.w, expires],
      ),
    ).toBe(3);
  });

  it("a retry with the same key creates nothing more and cannot show the links again", async () => {
    const s = await setup();
    const k = key();
    const expires = future(30);
    const first = rowsOf(await bulk(owner, s.w, [s.ceremony, s.reception], { key: k, expires }));
    // The same ticks again. Those households now have links, yet the retry is answered from the
    // saved result, not refused as ineligible.
    const again = await bulk(owner, s.w, [s.ceremony, s.reception], {
      key: k,
      expires,
      hashes: pool(40),
      keys: first.map((r) => r.o_key),
    });
    expect(again.error).toBeNull();
    const rows = rowsOf(again);
    expect(rows.map((r) => r.o_label)).toEqual(first.map((r) => r.o_label));
    expect(rows.every((r) => r.o_replayed && r.o_hash_position === null)).toBe(true);
    expect(rows.find((r) => r.o_label === "The Examples")!.o_guests.map((g) => g.name)).toEqual([
      "Ada Example",
      "Bo Example",
    ]);
    expect(rows.every((r) => r.o_kind === "party" && r.o_event_ids.length === 2)).toBe(true);
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      6,
    );
    expect(
      await n("select count(*) n from public.invitation_parties where wedding_id = $1", [s.w]),
    ).toBe(3);
    expect(
      await n(
        "select count(*) n from public.audit_events where wedding_id = $1 and action = 'invitation.bulk_created'",
        [s.w],
      ),
    ).toBe(1);
  });

  it("refuses a key reused for a different request", async () => {
    const s = await setup();
    const k = key();
    expect((await bulk(owner, s.w, [s.ceremony, s.reception], { key: k })).error).toBeNull();
    const other = await bulk(owner, s.w, [s.ceremony], { key: k });
    expect(other.error?.code).toBe("23505");
  });

  it("two calls at once with one key make one batch", async () => {
    const s = await setup();
    const k = key();
    const expires = future(30);
    const [a, b] = await Promise.all([
      bulk(owner, s.w, [s.ceremony, s.reception], { key: k, expires }),
      bulk(owner, s.w, [s.ceremony, s.reception], { key: k, expires }),
    ]);
    expect(a.error).toBeNull();
    expect(b.error).toBeNull();
    expect([a, b].filter((r) => rowsOf(r).every((x) => !x.o_replayed))).toHaveLength(1);
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      6,
    );
  });

  it("never replaces or tops up an existing link, whether made here or by hand", async () => {
    const s = await setup();
    const first = await bulk(owner, s.w, [s.ceremony, s.reception]);
    expect(first.error).toBeNull();
    const firstKeys = rowsOf(first).map((r) => r.o_key);
    const before = await q<{ token_hash: string }>(
      "select token_hash from public.invitations where wedding_id = $1 order by token_hash",
      [s.w],
    );
    const p = await preview(owner, s.w, [s.ceremony, s.reception]);
    expect(p.rows.map((r) => r.o_status)).toEqual(["has_link", "has_link", "has_link"]);
    // Ticking the same households again, under a new key, is refused: they have links now.
    const second = await bulk(owner, s.w, [s.ceremony, s.reception], { keys: firstKeys });
    expect(second.error?.code).toBe("40001");
    const after = await q<{ token_hash: string }>(
      "select token_hash from public.invitations where wedding_id = $1 order by token_hash",
      [s.w],
    );
    expect(after).toEqual(before);
    expect(
      await n("select count(*) n from public.invitation_parties where wedding_id = $1", [s.w]),
    ).toBe(3);
  });

  it("leaves a household alone for an event it already has a link to, or had one revoked, and links the rest", async () => {
    const s = await setup();
    // The Examples already have the ceremony link by hand.
    const made = await owner.client.rpc("create_invitations", {
      p_wedding: s.w,
      p_event_id: s.ceremony,
      p_groups: [{ guestIds: [s.ada, s.bo], householdId: s.hhA }],
      p_plus_one_quota: 0,
      p_expires_at: future(30),
      p_token_hashes: [newToken().hash],
      p_idempotency_key: key(),
    });
    expect(made.error).toBeNull();
    // The Samples had one and it was revoked.
    const sm = await owner.client.rpc("create_invitations", {
      p_wedding: s.w,
      p_event_id: s.reception,
      p_groups: [{ guestIds: [s.cy], householdId: s.hhB }],
      p_plus_one_quota: 0,
      p_expires_at: future(30),
      p_token_hashes: [newToken().hash],
      p_idempotency_key: key(),
    });
    expect(sm.error).toBeNull();
    const smId = (sm.data as { o_invitation_id: string }[])[0]!.o_invitation_id;
    const rv = await owner.client.rpc("revoke_invitation", {
      p_wedding: s.w,
      p_invitation_id: smId,
      p_expected_version: 1,
    });
    expect(rv.error).toBeNull();

    // Event by event: with only the ceremony chosen the Examples have nothing to do, and with only
    // the reception chosen the Samples' revoked link is named.
    const onlyCeremony = await preview(owner, s.w, [s.ceremony]);
    expect(statusOf(onlyCeremony.rows, "The Examples")).toBe("has_link");
    expect(statusOf(onlyCeremony.rows, "The Samples")).toBe("new");
    const onlyReception = await preview(owner, s.w, [s.reception]);
    expect(statusOf(onlyReception.rows, "The Examples")).toBe("new");
    expect(statusOf(onlyReception.rows, "The Samples")).toBe("revoked_before");

    // With both chosen, each gets a link for the event it has none for, and says what it left out.
    const p = await preview(owner, s.w, [s.ceremony, s.reception]);
    const row = (label: string) => p.rows.find((r) => r.o_label === label)!;
    expect(row("The Examples")).toMatchObject({
      o_status: "new",
      o_events: [s.reception],
      o_skipped: [{ event: s.ceremony, reason: "has_link", guests: 2 }],
    });
    expect(row("The Samples")).toMatchObject({
      o_status: "new",
      o_events: [s.ceremony],
      o_skipped: [{ event: s.reception, reason: "revoked_before", guests: 1 }],
    });
    expect(row("Dee Alone")).toMatchObject({
      o_status: "new",
      o_events: [s.ceremony, s.reception],
    });

    const rows = rowsOf(await bulk(owner, s.w, [s.ceremony, s.reception]));
    expect(rows.map((r) => [r.o_label, r.o_kind])).toEqual([
      ["Dee Alone", "party"],
      ["The Examples", "event"],
      ["The Samples", "event"],
    ]);
    // The Examples keep their own ceremony link and gain one for the reception, never topped up.
    expect(
      await n(
        `select count(*) n from public.invitations
          where wedding_id = $1 and household_id = $2 and revoked_at is null`,
        [s.w, s.hhA],
      ),
    ).toBe(2);
    expect(
      await n(
        `select count(*) n from public.invitations
          where wedding_id = $1 and household_id = $2 and event_id = $3`,
        [s.w, s.hhA, s.ceremony],
      ),
    ).toBe(1);
    // The Samples' revoked reception link stays revoked and gets no replacement.
    expect(
      await n(
        `select count(*) n from public.invitations
          where wedding_id = $1 and household_id = $2 and event_id = $3`,
        [s.w, s.hhB, s.reception],
      ),
    ).toBe(1);
    expect(
      await n(
        `select count(*) n from public.invitations
          where wedding_id = $1 and household_id = $2 and event_id = $3 and revoked_at is null`,
        [s.w, s.hhB, s.reception],
      ),
    ).toBe(0);
  });

  it("invites each person to exactly the events they are on, across a mixed household, and skips archived guests", async () => {
    const s = await setup();
    const hh = await household(s.w, "The Mixed");
    const a = await guest(s.w, "Eli Mixed", hh);
    const b = await guest(s.w, "Fay Mixed", hh);
    const gone = await guest(s.w, "Gus Mixed", hh);
    await putOnLists(s.w, [s.ceremony, s.reception], [a, b, gone]);
    await q("update public.guests set archived_at = now() where id = $1", [gone]);
    const solo = await owner.client.rpc("create_invitations", {
      p_wedding: s.w,
      p_event_id: s.ceremony,
      p_groups: [{ guestIds: [a], householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: future(30),
      p_token_hashes: [newToken().hash],
      p_idempotency_key: key(),
    });
    expect(solo.error).toBeNull();
    const rows = rowsOf(await bulk(owner, s.w, [s.ceremony, s.reception]));
    const mixed = rows.find((r) => r.o_label === "The Mixed")!;
    // Eli already has the ceremony (by hand), so only the reception is new for him; Fay gets both.
    expect(mixed.o_guests).toEqual([
      { name: "Eli Mixed", events: [s.reception] },
      { name: "Fay Mixed", events: [s.ceremony, s.reception] },
    ]);
    expect(mixed.o_event_ids).toEqual([s.ceremony, s.reception]);
    expect(mixed.o_kind).toBe("party");
    const members = async (event: string) =>
      (
        await q<{ full_name: string }>(
          `select g.full_name from public.invitation_members m
             join public.invitations i on i.id = m.invitation_id
             join public.guests g on g.id = m.guest_id
            where m.wedding_id = $1 and i.household_id = $2 and m.event_id = $3 and m.active
            order by g.full_name`,
          [s.w, hh, event],
        )
      ).map((r) => r.full_name);
    // The ceremony link made here holds Fay alone; the reception link holds both. One link covers both.
    expect(await members(s.ceremony)).toEqual(["Fay Mixed"]);
    expect(await members(s.reception)).toEqual(["Eli Mixed", "Fay Mixed"]);
    expect(
      await n(
        `select count(distinct party_id) n from public.invitations
          where wedding_id = $1 and household_id = $2 and party_id is not null`,
        [s.w, hh],
      ),
    ).toBe(1);
    // Archived Gus is in nothing.
    expect(
      await n("select count(*) n from public.invitation_members where guest_id = $1", [gone]),
    ).toBe(0);
    expect(
      await n("select count(*) n from public.invitation_members where guest_id = $1 and active", [
        a,
      ]),
    ).toBe(2);
  });

  it("leaves out a household with more than 12 people to invite", async () => {
    const s = await setup();
    const big = await household(s.w, "The Many");
    const crowd: string[] = [];
    for (let i = 0; i < 13; i++) {
      crowd.push(await guest(s.w, `Many ${String(i).padStart(2, "0")}`, big));
    }
    await putOnLists(s.w, [s.ceremony], crowd);
    const p = await preview(owner, s.w, [s.ceremony]);
    expect(statusOf(p.rows, "The Many")).toBe("too_large");
    const rows = rowsOf(await bulk(owner, s.w, [s.ceremony]));
    expect(rows.map((r) => r.o_label)).not.toContain("The Many");
    expect(
      await n(
        "select count(*) n from public.invitations where wedding_id = $1 and household_id = $2",
        [s.w, big],
      ),
    ).toBe(0);
  });

  it("does nothing when the token pool is too small, then works with a full one", async () => {
    const s = await setup();
    // Three groups and two events need nine hashes.
    const short = await bulk(owner, s.w, [s.ceremony, s.reception], { hashes: pool(8) });
    expect(short.error?.code).toBe("40001");
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      0,
    );
    expect(
      await n("select count(*) n from public.invitation_parties where wedding_id = $1", [s.w]),
    ).toBe(0);
    expect(
      (await bulk(owner, s.w, [s.ceremony, s.reception], { hashes: pool(9) })).error,
    ).toBeNull();
  });

  it("does nothing at all when one thing in the call is wrong", async () => {
    const s = await setup();
    const dup = newToken();
    const cases: Record<string, Parameters<typeof bulk>[3]> = {
      "a repeated hash": { hashes: [dup, dup, ...pool(10)] },
      "a malformed hash": { hashes: [{ hash: "not-a-hash" }, ...pool(10)] },
      "an end date in the past": { expires: future(-1) },
      "an end date over two years away": { expires: future(800) },
      "a reply-by date after the end date": { expires: future(10), deadline: future(20) },
      "a plus-one allowance over five": { quota: 6 },
      "a short key": { key: "short" },
    };
    for (const [name, opts] of Object.entries(cases)) {
      const r = await bulk(owner, s.w, [s.ceremony, s.reception], opts);
      expect(r.error?.code, name).toBe("22023");
    }
    expect((await bulk(owner, s.w, [])).error?.code).toBe("22023");
    expect((await bulk(owner, s.w, [s.ceremony, s.ceremony])).error?.code).toBe("22023");
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      0,
    );
  });

  it("refuses events of another wedding, and never reaches another wedding's guests", async () => {
    const s = await setup();
    const o = await setup();
    const r = await bulk(owner, s.w, [s.ceremony, o.reception]);
    expect(r.error?.code).toBe("42501");
    const mine = rowsOf(await bulk(owner, s.w, [s.ceremony]));
    expect(mine).toHaveLength(3);
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [o.w])).toBe(
      0,
    );
  });

  it("creates at most 200 households a call, and the next call takes the rest", async () => {
    const w = await createWedding(owner, { name: "Many (example)" });
    const e = await event(w, "Dinner");
    await q(
      `insert into public.guests (wedding_id, full_name)
       select $1, 'Solo ' || lpad(g::text, 3, '0') from generate_series(1, 203) g`,
      [w],
    );
    await q(
      `insert into public.event_guests (wedding_id, event_id, guest_id)
       select $1, $2, id from public.guests where wedding_id = $1`,
      [w, e],
    );
    const first = await bulk(owner, w, [e], { hashes: pool(300) });
    expect(first.error).toBeNull();
    expect(rowsOf(first)).toHaveLength(200);
    const second = await bulk(owner, w, [e], { hashes: pool(300) });
    expect(rowsOf(second)).toHaveLength(3);
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [w])).toBe(
      203,
    );
  });

  it("is allowed only to the owner and partner, and to no one signed out", async () => {
    const s = await setup();
    const mk = async (role: string) => {
      const u = await createUser(`bulk-${role}`);
      await q("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,$3)", [
        s.w,
        u.id,
        role,
      ]);
      return u;
    };
    const viewer = await mk("viewer");
    const editor = await mk("editor");
    const stranger = await createUser("bulk-stranger");
    for (const u of [viewer, editor, stranger]) {
      expect((await bulk(u, s.w, [s.ceremony, s.reception])).error?.code).toBe("42501");
      expect((await preview(u, s.w, [s.ceremony])).error?.code).toBe("42501");
    }
    const anon = anonClient();
    expect(
      (
        await anon.rpc("create_bulk_links", {
          p_wedding: s.w,
          p_event_ids: [s.ceremony],
          p_keys: [`h:${randomUUID()}`],
          p_plus_one_quota: 0,
          p_expires_at: future(5),
          p_token_hashes: pool(5).map((t) => t.hash),
          p_idempotency_key: key(),
        })
      ).error,
    ).not.toBeNull();
    expect(
      (await anon.rpc("preview_bulk_links", { p_wedding: s.w, p_event_ids: [s.ceremony] })).error,
    ).not.toBeNull();
    // The partner can.
    const partner = await mk("partner");
    expect((await bulk(partner, s.w, [s.ceremony, s.reception])).error).toBeNull();
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      6,
    );
  });

  it("does not expose the planning helpers to signed-in clients", async () => {
    const s = await setup();
    const r = await owner.client.rpc("event_link_plan", {
      p_wedding: s.w,
      p_event_ids: [s.ceremony],
    });
    expect(r.error).not.toBeNull();
    // Not reachable by the API roles even by name, and the old planner is gone.
    const [priv] = await q<{ authed: boolean; anon: boolean; old: boolean }>(
      `select has_function_privilege('authenticated', 'app_private.event_link_plan(uuid, uuid[])', 'execute') authed,
              has_function_privilege('anon', 'app_private.event_link_plan(uuid, uuid[])', 'execute') anon,
              to_regprocedure('app_private.bulk_link_plan(uuid, uuid[])') is not null old`,
    );
    expect(priv).toEqual({ authed: false, anon: false, old: false });
  });
});

describe("ticking the households to cover", () => {
  const keyOf = (rows: Preview[], label: string) => rows.find((r) => r.o_label === label)!.o_key;

  it("creates links only for the ticked households and leaves the rest alone", async () => {
    const s = await setup();
    const seen = await preview(owner, s.w, [s.ceremony, s.reception]);
    const r = await bulk(owner, s.w, [s.ceremony, s.reception], {
      keys: [keyOf(seen.rows, "The Examples"), keyOf(seen.rows, "Dee Alone")],
    });
    expect(r.error).toBeNull();
    expect(
      rowsOf(r)
        .map((x) => x.o_label)
        .sort(),
    ).toEqual(["Dee Alone", "The Examples"]);
    // The Samples were not ticked: no invitation, still eligible.
    const after = await preview(owner, s.w, [s.ceremony, s.reception]);
    expect(statusOf(after.rows, "The Samples")).toBe("new");
    expect(statusOf(after.rows, "The Examples")).toBe("has_link");
    expect(
      await n(
        "select count(*) n from public.invitations where wedding_id = $1 and household_id = $2",
        [s.w, s.hhB],
      ),
    ).toBe(0);
  });

  it("does not give a link to a household added after the list was checked", async () => {
    const s = await setup();
    const seen = await preview(owner, s.w, [s.ceremony]);
    const ticked = seen.rows.map((x) => x.o_key);
    const late = await household(s.w, "The Latecomers");
    const lee = await guest(s.w, "Lee Latecomer", late);
    await putOnLists(s.w, [s.ceremony], [lee]);
    const r = await bulk(owner, s.w, [s.ceremony], { keys: ticked });
    expect(r.error).toBeNull();
    expect(rowsOf(r)).toHaveLength(3);
    expect(statusOf((await preview(owner, s.w, [s.ceremony])).rows, "The Latecomers")).toBe("new");
    expect(
      await n(
        "select count(*) n from public.invitations where wedding_id = $1 and household_id = $2",
        [s.w, late],
      ),
    ).toBe(0);
  });

  it("refuses the whole call when any tick can no longer get a link, writing nothing", async () => {
    const s = await setup();
    const seen = await preview(owner, s.w, [s.ceremony]);
    // The Examples get a link by hand after the check.
    const made = await owner.client.rpc("create_invitations", {
      p_wedding: s.w,
      p_event_id: s.ceremony,
      p_groups: [{ guestIds: [s.ada, s.bo], householdId: s.hhA }],
      p_plus_one_quota: 0,
      p_expires_at: future(30),
      p_token_hashes: [newToken().hash],
      p_idempotency_key: key(),
    });
    expect(made.error).toBeNull();
    const before = await n("select count(*) n from public.invitations where wedding_id = $1", [
      s.w,
    ]);
    const r = await bulk(owner, s.w, [s.ceremony], {
      keys: [keyOf(seen.rows, "The Examples"), keyOf(seen.rows, "The Samples")],
    });
    expect(r.error?.code).toBe("40001");
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      before,
    );
    expect(
      await n(
        "select count(*) n from public.audit_events where wedding_id = $1 and action = 'invitation.bulk_created'",
        [s.w],
      ),
    ).toBe(0);
  });

  it("refuses a tick for a household that does not exist or belongs to another wedding", async () => {
    const s = await setup();
    const other = await setup();
    const theirs = await preview(owner, other.w, [other.ceremony]);
    for (const keys of [[`h:${randomUUID()}`], [keyOf(theirs.rows, "The Examples")]]) {
      const r = await bulk(owner, s.w, [s.ceremony], { keys });
      expect(r.error?.code).toBe("40001");
    }
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      0,
    );
  });

  it("refuses an empty, over-long, repeated or malformed list of ticks", async () => {
    const s = await setup();
    const seen = await preview(owner, s.w, [s.ceremony]);
    const one = keyOf(seen.rows, "The Examples");
    const cases: Record<string, string[]> = {
      empty: [],
      "201 ticks": Array.from({ length: 201 }, () => `h:${randomUUID()}`),
      repeated: [one, one],
      "not a key": ["everyone"],
      "wrong prefix": [`x:${randomUUID()}`],
    };
    for (const [name, keys] of Object.entries(cases)) {
      const r = await bulk(owner, s.w, [s.ceremony], { keys });
      expect(r.error?.code, name).toBe("22023");
    }
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      0,
    );
  });

  it("treats the same ticks, in any order, as one request, and different ticks under one key as another", async () => {
    const s = await setup();
    const seen = await preview(owner, s.w, [s.ceremony]);
    const k = key();
    const expires = future(30);
    const a = keyOf(seen.rows, "The Examples");
    const b = keyOf(seen.rows, "The Samples");
    const first = await bulk(owner, s.w, [s.ceremony], { key: k, expires, keys: [a, b] });
    expect(first.error).toBeNull();
    const fewer = await bulk(owner, s.w, [s.ceremony], { key: k, expires, keys: [b] });
    expect(fewer.error?.code).toBe("23505");
    // The order the ticks are sent in does not matter.
    const again = await bulk(owner, s.w, [s.ceremony], { key: k, expires, keys: [b, a] });
    expect(again.error).toBeNull();
    expect(rowsOf(again).every((x) => x.o_replayed)).toBe(true);
  });
});

describe("a person a guest named as their plus-one", () => {
  it("is flagged on the household or guest it would join, and only there", async () => {
    const s = await setup();
    // Pat is a plus-one by tag, in a household of their own with a regular guest.
    const hh = await household(s.w, "The Plusses");
    const quinn = await guest(s.w, "Quinn Plusses", hh);
    const pat = await guest(s.w, "Pat Plusses", hh);
    await q("update public.guests set tags = array['plus-one'] where id = $1", [pat]);
    // Sam is a plus-one by an earlier invitation: named on the ceremony, not yet invited to dinner.
    const sam = await guest(s.w, "Sam Alone");
    await putOnLists(s.w, [s.ceremony, s.reception], [quinn, pat, sam]);
    const solo = await owner.client.rpc("create_invitations", {
      p_wedding: s.w,
      p_event_id: s.ceremony,
      p_groups: [{ guestIds: [sam], householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: future(30),
      p_token_hashes: [newToken().hash],
      p_idempotency_key: key(),
    });
    expect(solo.error).toBeNull();
    await q("update public.invitation_members set is_plus_one = true where guest_id = $1", [sam]);

    const seen = await preview(owner, s.w, [s.reception]);
    const flag = (label: string) => seen.rows.find((r) => r.o_label === label)?.o_plus_one;
    expect(flag("The Plusses")).toBe(true);
    expect(flag("Sam Alone")).toBe(true);
    expect(flag("The Examples")).toBe(false);
    expect(flag("Dee Alone")).toBe(false);
    // Flagged households can still be ticked on purpose; the database does not refuse them.
    const r = await bulk(owner, s.w, [s.reception], {
      keys: [seen.rows.find((x) => x.o_label === "The Plusses")!.o_key],
    });
    expect(r.error).toBeNull();
    expect(rowsOf(r)[0]!.o_guests.map((g) => g.name)).toEqual(["Pat Plusses", "Quinn Plusses"]);
  });

  it("is not flagged once that person is already invited to the chosen events", async () => {
    const s = await setup();
    const hh = await household(s.w, "The Plusses");
    const pat = await guest(s.w, "Pat Plusses", hh);
    const quinn = await guest(s.w, "Quinn Plusses", hh);
    await putOnLists(s.w, [s.ceremony], [pat, quinn]);
    await q("update public.guests set tags = array['plus-one'] where id = $1", [pat]);
    // Pat already has a place on the ceremony by an earlier link of the household's.
    const made = await owner.client.rpc("create_invitations", {
      p_wedding: s.w,
      p_event_id: s.ceremony,
      p_groups: [{ guestIds: [pat], householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: future(30),
      p_token_hashes: [newToken().hash],
      p_idempotency_key: key(),
    });
    expect(made.error).toBeNull();
    const seen = await preview(owner, s.w, [s.ceremony]);
    const row = seen.rows.find((r) => r.o_label === "The Plusses")!;
    // Only Quinn is left to invite, and Quinn was not named as anyone's plus-one.
    expect(row.o_guests).toBe(1);
    expect(row.o_plus_one).toBe(false);
    expect(quinn).toBeTruthy();
  });
});

describe("a link that has passed its end date", () => {
  it("is named expired, for a household and for a guest on their own, and is never re-linked", async () => {
    const s = await setup();
    const made = await owner.client.rpc("create_invitations", {
      p_wedding: s.w,
      p_event_id: s.ceremony,
      p_groups: [
        { guestIds: [s.ada, s.bo], householdId: s.hhA },
        { guestIds: [s.dee], householdId: null },
        { guestIds: [s.cy], householdId: s.hhB },
      ],
      p_plus_one_quota: 0,
      p_expires_at: future(30),
      p_token_hashes: [newToken().hash, newToken().hash, newToken().hash],
      p_idempotency_key: key(),
    });
    expect(made.error).toBeNull();
    // The Examples' and Dee's links end; the Samples' still works.
    await q(
      `update public.invitations set expires_at = now() - interval '1 day'
        where wedding_id = $1 and (household_id = $2 or (household_id is null))`,
      [s.w, s.hhA],
    );
    const seen = await preview(owner, s.w, [s.ceremony]);
    expect(statusOf(seen.rows, "The Examples")).toBe("expired");
    expect(statusOf(seen.rows, "Dee Alone")).toBe("expired");
    expect(statusOf(seen.rows, "The Samples")).toBe("has_link");
    // An expired row cannot be ticked into a call.
    const r = await bulk(owner, s.w, [s.ceremony], {
      keys: [seen.rows.find((x) => x.o_label === "The Examples")!.o_key],
    });
    expect(r.error?.code).toBe("40001");
    expect(await n("select count(*) n from public.invitations where wedding_id = $1", [s.w])).toBe(
      3,
    );
  });
});
