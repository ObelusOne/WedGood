import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// INV-2 (ADR-078): Prepare invitations makes the invitations with no link. Nobody holds a working
// link until one is made later (New link today, the send of INV-3), which stamps issued_at. The
// planner names people on a prepared invitation, so they are not prepared twice; event_demand
// counts them as not sent yet, apart from waiting, while planning numbers keep them; reminders and
// "shared by hand" are refused until there is a link. Every name is synthetic.

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const token = () => {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: sha(raw) };
};
const key = () => `inv2-${randomUUID()}`;
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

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

type Plan = { o_key: string; o_label: string; o_status: string };
type Prepared = {
  o_kind: string;
  o_key: string;
  o_label: string;
  o_guests: { name: string; events: string[] }[];
  o_event_ids: string[];
  o_replayed: boolean;
};
type Demand = {
  event_id: string;
  invited: number;
  waiting_open: number;
  waiting_closed: number;
  not_sent_open: number;
  not_sent_closed: number;
};

/** The Parkers (Ann, Ben) and Cy alone, all on the Ceremony's list; Ann and Ben on Golf too. */
async function setup() {
  const w = await createWedding(owner, { name: "Prepare (example)" });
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
      owner.client.rpc("set_event_guests", {
        p_wedding: w,
        p_event: ev,
        p_add: ids,
        p_remove: [],
      }),
    );
  await list(ceremony, [ann, ben, cy]);
  await list(golf, [ann, ben]);
  return { w, ann, ben, cy, ceremony, golf, household: hh!.id };
}

const preview = async (w: string, events: string[]) =>
  (await ok(
    owner.client.rpc("preview_bulk_links", { p_wedding: w, p_event_ids: events }),
  )) as Plan[];
// One end date for every call, so a retry is the same request.
const ends = future(60);
function prepare(user: TestUser, w: string, events: string[], keys: string[], idem = key()) {
  return user.client.rpc("prepare_invitations", {
    p_wedding: w,
    p_event_ids: events,
    p_keys: keys,
    p_plus_one_quota: 0,
    p_expires_at: ends,
    p_idempotency_key: idem,
  });
}
const demand = async (w: string, ev: string) =>
  ((await ok(owner.client.rpc("event_demand", { p_wedding: w }))) as Demand[]).find(
    (d) => d.event_id === ev,
  )!;
const invitationsOf = (w: string) =>
  q<{
    id: string;
    event_id: string;
    token_hash: string | null;
    issued_at: string | null;
    party_id: string | null;
    version: number;
  }>(
    `select id, event_id, token_hash, issued_at, party_id, version from public.invitations
      where wedding_id = $1 order by created_at, id`,
    [w],
  );

beforeAll(async () => {
  owner = await createUser("inv2-owner");
  viewer = await createUser("inv2-viewer");
  stranger = await createUser("inv2-stranger");
});

describe("prepare_invitations", () => {
  it("makes the invitations with no link, a link for all events with none either, and audits counts", async () => {
    const s = await setup();
    const plan = await preview(s.w, [s.ceremony, s.golf]);
    const keys = plan.filter((r) => r.o_status === "new").map((r) => r.o_key);
    expect(keys).toHaveLength(2);
    const rows = (await ok(prepare(owner, s.w, [s.ceremony, s.golf], keys))) as Prepared[];
    expect(rows.map((r) => [r.o_label, r.o_kind, r.o_replayed])).toEqual([
      ["Cy Solo", "event", false],
      ["The Parkers", "party", false],
    ]);
    const invs = await invitationsOf(s.w);
    expect(invs).toHaveLength(3); // Cy: Ceremony; the Parkers: Ceremony and Golf
    expect(invs.every((i) => i.token_hash === null && i.issued_at === null)).toBe(true);
    const parties = await q<{ token_hash: string | null; issued_at: string | null }>(
      "select token_hash, issued_at from public.invitation_parties where wedding_id = $1",
      [s.w],
    );
    expect(parties).toEqual([{ token_hash: null, issued_at: null }]);
    const [audit] = await q<{ safe_changes: Record<string, number> }>(
      `select safe_changes from public.audit_events
        where wedding_id = $1 and action = 'invitation.bulk_prepared'`,
      [s.w],
    );
    expect(audit!.safe_changes).toEqual({
      households: 2,
      events: 2,
      invitations: 3,
      allEventLinks: 1,
    });

    // The planner now names them prepared, so they can't be prepared again.
    const again = await preview(s.w, [s.ceremony, s.golf]);
    expect(again.map((r) => [r.o_label, r.o_status])).toEqual([
      ["Cy Solo", "prepared"],
      ["The Parkers", "prepared"],
    ]);
    expect(await code(prepare(owner, s.w, [s.ceremony, s.golf], keys))).toBe("40001");
  });

  it("answers a retry from its first result, and refuses the same key for other ticks", async () => {
    const s = await setup();
    const plan = await preview(s.w, [s.ceremony]);
    const idem = key();
    const keys = plan.map((r) => r.o_key);
    await ok(prepare(owner, s.w, [s.ceremony], keys, idem));
    const replay = (await ok(prepare(owner, s.w, [s.ceremony], keys, idem))) as Prepared[];
    expect(replay.every((r) => r.o_replayed)).toBe(true);
    expect(replay.map((r) => r.o_label)).toEqual(["Cy Solo", "The Parkers"]);
    expect(await invitationsOf(s.w)).toHaveLength(2);
    expect(await code(prepare(owner, s.w, [s.ceremony], [keys[0]!], idem))).toBe("23505");
  });

  it("is all or nothing, and only for people who manage this wedding's guests", async () => {
    const s = await setup();
    const plan = await preview(s.w, [s.ceremony]);
    const keys = plan.map((r) => r.o_key);
    // A key that is not on the plan (Cy taken off the list) refuses the whole call.
    await ok(
      owner.client.rpc("set_event_guests", {
        p_wedding: s.w,
        p_event: s.ceremony,
        p_add: [],
        p_remove: [s.cy],
      }),
    );
    expect(await code(prepare(owner, s.w, [s.ceremony], keys))).toBe("40001");
    expect(await invitationsOf(s.w)).toHaveLength(0);
    expect(await code(prepare(viewer, s.w, [s.ceremony], keys))).toBe("42501");
    expect(await code(prepare(stranger, s.w, [s.ceremony], keys))).toBe("42501");
    expect(await invitationsOf(s.w)).toHaveLength(0);
  });
});

describe("a prepared invitation before and after its link is made", () => {
  it("counts as not sent yet, apart from waiting, and is sent once New link makes its link", async () => {
    const s = await setup();
    const keys = (await preview(s.w, [s.ceremony])).map((r) => r.o_key);
    await ok(prepare(owner, s.w, [s.ceremony], keys));
    let d = await demand(s.w, s.ceremony);
    // Everyone is invited and has not answered: waiting keeps them (planning numbers use it);
    // not_sent says none of them has been asked.
    expect([d.invited, d.waiting_open, d.not_sent_open, d.not_sent_closed]).toEqual([3, 3, 3, 0]);

    const [cyInv] = await q<{ id: string; version: number }>(
      `select i.id, i.version from public.invitations i
         join public.invitation_members m on m.invitation_id = i.id
        where m.guest_id = $1 and i.event_id = $2`,
      [s.cy, s.ceremony],
    );
    // Nothing to share by hand yet.
    expect(
      await code(
        owner.client.rpc("set_invitation_delivery", {
          p_wedding: s.w,
          p_invitation_id: cyInv!.id,
          p_expected_version: cyInv!.version,
          p_shared: true,
        }),
      ),
    ).toBe("55000");
    // New link makes Cy's link: the invitation is sent, and the link opens it.
    const t = token();
    await ok(
      owner.client.rpc("reissue_invitation", {
        p_wedding: s.w,
        p_invitation_id: cyInv!.id,
        p_expected_version: cyInv!.version,
        p_token_hash: t.hash,
      }),
    );
    const [after] = await q<{ issued_at: string | null }>(
      "select issued_at from public.invitations where id = $1",
      [cyInv!.id],
    );
    expect(after!.issued_at).not.toBeNull();
    d = await demand(s.w, s.ceremony);
    expect([d.invited, d.waiting_open, d.not_sent_open]).toEqual([3, 3, 2]);
    const view = await adminClient().rpc("rsvp_view", {
      p_token_hash: t.hash,
      p_client: `c-${randomUUID().slice(0, 12)}`,
    });
    expect(view.error).toBeNull();
    expect(JSON.stringify(view.data)).toContain("Cy Solo");
  });

  it("sends every invitation of a link for all events when that link is made", async () => {
    const s = await setup();
    const plan = await preview(s.w, [s.ceremony, s.golf]);
    const parkers = plan.find((r) => r.o_label === "The Parkers")!.o_key;
    await ok(prepare(owner, s.w, [s.ceremony, s.golf], [parkers]));
    const [party] = await q<{ id: string; version: number }>(
      "select id, version from public.invitation_parties where wedding_id = $1",
      [s.w],
    );
    await ok(
      owner.client.rpc("reissue_party_link", {
        p_wedding: s.w,
        p_party_id: party!.id,
        p_expected_version: party!.version,
        p_token_hash: token().hash,
      }),
    );
    const invs = await invitationsOf(s.w);
    expect(invs).toHaveLength(2);
    expect(invs.every((i) => i.issued_at !== null && i.token_hash === null)).toBe(true);
    expect((await demand(s.w, s.golf)).not_sent_open).toBe(0);
  });

  it("refuses a reminder link for an invitation that is not sent", async () => {
    const s = await setup();
    const keys = (await preview(s.w, [s.ceremony])).map((r) => r.o_key);
    await ok(prepare(owner, s.w, [s.ceremony], keys));
    const [inv] = await invitationsOf(s.w);
    const err = await withSuperuser(async (db) => {
      await db.query("begin");
      try {
        const [msg] = (
          await db.query(
            `insert into public.guest_messages (wedding_id, event_id, invitation_id, guest_id, kind,
               dedupe_key, recipient_email, subject, body, state_hash)
             select $1, $2, $3, m.guest_id, 'reply_reminder', 'test-' || gen_random_uuid(),
                    'guest@example.test', 'Subject', 'Body', repeat('a', 64)
               from public.invitation_members m where m.invitation_id = $3 limit 1
             returning id`,
            [s.w, s.ceremony, inv!.id],
          )
        ).rows as { id: string }[];
        await db.query(
          `insert into public.reminder_links (wedding_id, message_id, invitation_id, token_hash, expires_at)
           values ($1, $2, $3, $4, now() + interval '1 day')`,
          [s.w, msg!.id, inv!.id, token().hash],
        );
        return null;
      } catch (e) {
        return (e as { code?: string }).code ?? "error";
      } finally {
        await db.query("rollback");
      }
    });
    expect(err).toBe("55000");
  });
});
