import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// INV-4 (ADR-078): share prepared invitations by hand. A prepared invitation has no link; the
// couple ticks some and share_invitations_by_hand sets each one's token digest (a party's for an
// all-events invitation), which stamps it sent, and marks it shared by hand. Before that no token
// opens it; after, the raw token does. All or nothing, re-checked under the guests lock, and only
// for people who manage this wedding's guests. Every name is synthetic.

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const token = () => {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: sha(raw) };
};
const key = () => `inv4-${randomUUID()}`;
const ends = new Date(Date.now() + 60 * 86_400_000).toISOString();

let owner: TestUser;
let viewer: TestUser;
let stranger: TestUser;

const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  withSuperuser(async (db) => (await db.query(sql, params)).rows as T[]);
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

type Item = { kind: "event" | "party"; id: string; version: number; hash: string };
type Inv = {
  id: string;
  label: string;
  token_hash: string | null;
  issued_at: string | null;
  party_id: string | null;
  delivery_status: string;
  version: number;
};

/** The Parkers (Ann, Ben) on Ceremony and Golf, and Cy alone on the Ceremony, all prepared. */
async function setup() {
  const w = await createWedding(owner, { name: "Share by hand (example)" });
  await withSuperuser((db) =>
    db.query(
      `insert into public.memberships (wedding_id, user_id, role, permissions)
       values ($1, $2, 'editor', '{}')`,
      [w, viewer.id],
    ),
  );
  const [hh] = await q<{ id: string }>(
    "insert into public.households (wedding_id, name) values ($1, 'The Parkers') returning id",
    [w],
  );
  const guest = async (name: string, household?: string) =>
    (await ok(
      owner.client.rpc("create_guest", {
        p_wedding: w,
        p_guest: { name },
        ...(household && { p_household: household }),
      }),
    )) as string;
  const ann = await guest("Ann Parker", hh!.id);
  const ben = await guest("Ben Parker", hh!.id);
  const cy = await guest("Cy Solo");
  const event = async (name: string) =>
    (await ok(
      owner.client.rpc("create_event", { p_wedding: w, p_event: { name, kind: "other" } }),
    )) as string;
  const ceremony = await event("Ceremony");
  const golf = await event("Golf outing");
  const list = (ev: string, ids: string[]) =>
    ok(
      owner.client.rpc("set_event_guests", { p_wedding: w, p_event: ev, p_add: ids, p_remove: [] }),
    );
  await list(ceremony, [ann, ben, cy]);
  await list(golf, [ann, ben]);
  const plan = (await ok(
    owner.client.rpc("preview_bulk_links", { p_wedding: w, p_event_ids: [ceremony, golf] }),
  )) as { o_key: string }[];
  await ok(
    owner.client.rpc("prepare_invitations", {
      p_wedding: w,
      p_event_ids: [ceremony, golf],
      p_keys: plan.map((r) => r.o_key),
      p_plus_one_quota: 0,
      p_expires_at: ends,
      p_idempotency_key: key(),
    }),
  );
  const [party] = await q<{ id: string; version: number }>(
    "select id, version from public.invitation_parties where wedding_id = $1",
    [w],
  );
  const invs = await invitationsOf(w);
  const cyInv = invs.find((i) => i.party_id === null)!;
  return { w, ceremony, golf, party: party!, cyInv, invs };
}

const invitationsOf = (w: string) =>
  q<Inv>(
    `select id, label, token_hash, issued_at, party_id, delivery_status, version
       from public.invitations where wedding_id = $1 order by label, created_at, id`,
    [w],
  );
const partyOf = async (w: string) =>
  (
    await q<{ token_hash: string | null; issued_at: string | null; version: number }>(
      "select token_hash, issued_at, version from public.invitation_parties where wedding_id = $1",
      [w],
    )
  )[0]!;
function share(user: TestUser, w: string, items: Item[], idem = key()) {
  return user.client.rpc("share_invitations_by_hand", {
    p_wedding: w,
    p_items: items,
    p_idempotency_key: idem,
  });
}
const view = (fn: "rsvp_view" | "rsvp_party_view", hash: string) =>
  adminClient().rpc(fn, { p_token_hash: hash, p_client: `c-${randomUUID().slice(0, 12)}` });

beforeAll(async () => {
  owner = await createUser("inv4-owner");
  viewer = await createUser("inv4-viewer");
  stranger = await createUser("inv4-stranger");
});

describe("share_invitations_by_hand", () => {
  it("makes each link only when shared, marks it shared by hand, and moves its guests to waiting", async () => {
    const s = await setup();
    const cy = token();
    const parkers = token();
    // Before sharing, no token opens either invitation.
    expect(s.invs.every((i) => i.token_hash === null && i.issued_at === null)).toBe(true);
    expect(JSON.stringify((await view("rsvp_view", cy.hash)).data ?? null)).not.toContain(
      "Cy Solo",
    );

    const result = await ok(
      share(owner, s.w, [
        { kind: "event", id: s.cyInv.id, version: s.cyInv.version, hash: cy.hash },
        { kind: "party", id: s.party.id, version: s.party.version, hash: parkers.hash },
      ]),
    );
    expect(result).toEqual({ replayed: false, invitations: 3, allEventLinks: 1 });

    const invs = await invitationsOf(s.w);
    expect(invs.every((i) => i.issued_at !== null && i.delivery_status === "shared_manually")).toBe(
      true,
    );
    // Cy's own digest is stored; the Parkers answer through their party's link only.
    expect(invs.find((i) => i.id === s.cyInv.id)!.token_hash).toBe(cy.hash);
    expect(invs.filter((i) => i.party_id !== null).every((i) => i.token_hash === null)).toBe(true);
    const party = await partyOf(s.w);
    expect(party.token_hash).toBe(parkers.hash);
    expect(party.issued_at).not.toBeNull();

    const cyView = await view("rsvp_view", cy.hash);
    expect(cyView.error).toBeNull();
    expect(JSON.stringify(cyView.data)).toContain("Cy Solo");
    const partyView = await view("rsvp_party_view", parkers.hash);
    expect(partyView.error).toBeNull();
    expect(JSON.stringify(partyView.data)).toContain("Ann Parker");

    const demand = (await ok(owner.client.rpc("event_demand", { p_wedding: s.w }))) as {
      event_id: string;
      waiting_open: number;
      not_sent_open: number;
    }[];
    const ceremony = demand.find((d) => d.event_id === s.ceremony)!;
    expect([ceremony.waiting_open, ceremony.not_sent_open]).toEqual([3, 0]);

    // The audit names counts only, never a digest.
    const audits = await q<{ safe_changes: Record<string, number> }>(
      `select safe_changes from public.audit_events
        where wedding_id = $1 and action = 'invitation.shared_by_hand'`,
      [s.w],
    );
    expect(audits.map((a) => a.safe_changes)).toEqual([
      { links: 2, invitations: 3, allEventLinks: 1 },
    ]);
    expect(JSON.stringify(audits)).not.toContain(cy.hash);
  });

  it("is all or nothing when anything changed since the list was read", async () => {
    const s = await setup();
    // A stale version on the party refuses the call, and Cy, listed first, is not shared either.
    expect(
      await code(
        share(owner, s.w, [
          { kind: "event", id: s.cyInv.id, version: s.cyInv.version, hash: token().hash },
          { kind: "party", id: s.party.id, version: s.party.version + 1, hash: token().hash },
        ]),
      ),
    ).toBe("40001");
    expect((await invitationsOf(s.w)).every((i) => i.issued_at === null)).toBe(true);

    // Shared once, it can't be shared again (its link would be replaced without anyone knowing).
    await ok(
      share(owner, s.w, [
        { kind: "event", id: s.cyInv.id, version: s.cyInv.version, hash: token().hash },
      ]),
    );
    const cyNow = (await invitationsOf(s.w)).find((i) => i.id === s.cyInv.id)!;
    expect(
      await code(
        share(owner, s.w, [
          { kind: "event", id: s.cyInv.id, version: cyNow.version, hash: token().hash },
        ]),
      ),
    ).toBe("40001");

    // An ended or revoked invitation can't be shared.
    await q(
      "update public.invitation_parties set expires_at = now() - interval '1 day' where id = $1",
      [s.party.id],
    );
    const party = await partyOf(s.w);
    expect(
      await code(
        share(owner, s.w, [
          { kind: "party", id: s.party.id, version: party.version, hash: token().hash },
        ]),
      ),
    ).toBe("40001");
  });

  it("shares an all-events invitation only through its one link", async () => {
    const s = await setup();
    const member = s.invs.find((i) => i.party_id !== null)!;
    expect(
      await code(
        share(owner, s.w, [
          { kind: "event", id: member.id, version: member.version, hash: token().hash },
        ]),
      ),
    ).toBe("22023");
    expect((await partyOf(s.w)).token_hash).toBeNull();
  });

  it("refuses malformed requests", async () => {
    const s = await setup();
    const good = { kind: "event" as const, id: s.cyInv.id, version: s.cyInv.version };
    const t = token().hash;
    const bad: unknown[][] = [
      [],
      [{ ...good, hash: "nothex" }],
      [{ ...good, kind: "other", hash: t }],
      [{ ...good, version: "1", hash: t }],
      [{ ...good, id: "not-a-uuid", hash: t }],
      // The same invitation twice, or one digest for two links.
      [
        { ...good, hash: t },
        { ...good, hash: token().hash },
      ],
      [
        { ...good, hash: t },
        { kind: "party", id: s.party.id, version: s.party.version, hash: t },
      ],
    ];
    for (const items of bad) {
      expect(await code(share(owner, s.w, items as Item[]))).toBe("22023");
    }
    expect(await code(share(owner, s.w, [{ ...good, hash: t }], "short"))).toBe("22023");
    expect((await invitationsOf(s.w)).every((i) => i.issued_at === null)).toBe(true);
  });

  it("answers a retry from its first call without a second link, and refuses the key for others", async () => {
    const s = await setup();
    const idem = key();
    const first = token();
    const item = { kind: "event" as const, id: s.cyInv.id, version: s.cyInv.version };
    await ok(share(owner, s.w, [{ ...item, hash: first.hash }], idem));
    // A retry makes its tokens afresh; it is the same request, so nothing new is made.
    const again = await ok(share(owner, s.w, [{ ...item, hash: token().hash }], idem));
    expect(again).toEqual({ replayed: true, invitations: 0, allEventLinks: 0 });
    expect((await invitationsOf(s.w)).find((i) => i.id === s.cyInv.id)!.token_hash).toBe(
      first.hash,
    );
    expect(
      await code(
        share(
          owner,
          s.w,
          [{ kind: "party", id: s.party.id, version: s.party.version, hash: token().hash }],
          idem,
        ),
      ),
    ).toBe("23505");
  });

  it("is only for people who manage this wedding's guests", async () => {
    const s = await setup();
    const items: Item[] = [
      { kind: "event", id: s.cyInv.id, version: s.cyInv.version, hash: token().hash },
    ];
    expect(await code(share(viewer, s.w, items))).toBe("42501");
    expect(await code(share(stranger, s.w, items))).toBe("42501");
    // Another wedding's invitation is not found from this one.
    const other = await setup();
    expect(
      await code(
        share(owner, s.w, [
          { kind: "event", id: other.cyInv.id, version: other.cyInv.version, hash: token().hash },
        ]),
      ),
    ).toBe("42501");
    expect((await invitationsOf(s.w)).every((i) => i.issued_at === null)).toBe(true);
  });
});
