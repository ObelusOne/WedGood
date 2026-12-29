import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { replyStateText } from "@/domain/guests/guest-mail";
import { adminClient, createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// GC-5 (ADR-076 option A): a reply reminder carries its own link. Real local Postgres, PostgREST
// and RLS. Names and addresses are synthetic (example.test); nothing is sent anywhere.

let owner: TestUser;
let partner: TestUser;
let stranger: TestUser;
let otherOwner: TestUser;
let wedding: string;
let otherWedding: string;

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const newToken = () => {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: sha(raw) };
};
const client = () => `c-${randomUUID().slice(0, 12)}`;
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return withSuperuser(async (db) => (await db.query(sql, params)).rows as T[]);
}
async function ok<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}
async function code(p: PromiseLike<{ error: { code?: string } | null }>): Promise<string | null> {
  return (await p).error?.code ?? null;
}

const mkGuest = async (as: TestUser, w: string, name: string, email: string | null) =>
  (await ok(
    as.client.rpc("create_guest", {
      p_wedding: w,
      p_guest: email ? { name, email } : { name },
    }),
  )) as string;
const mkEvent = async (as: TestUser, w: string, name: string) =>
  (await ok(
    as.client.rpc("create_event", { p_wedding: w, p_event: { name, kind: "other" } }),
  )) as string;
async function invite(as: TestUser, w: string, event: string, guestIds: string[]) {
  const t = newToken();
  const rows = (await ok(
    as.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: event,
      p_groups: [{ guestIds, householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: future(30),
      p_token_hashes: [t.hash],
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  )) as { o_invitation_id: string }[];
  return { id: rows[0]!.o_invitation_id, raw: t.raw };
}

type View = {
  version: number;
  members: { id: string; name: string; status: string }[];
};
const view = async (hash: string) =>
  (await adminClient().rpc("rsvp_view", { p_token_hash: hash, p_client: client() }))
    .data as View | null;
const partyView = async (hash: string) =>
  (await adminClient().rpc("rsvp_party_view", { p_token_hash: hash, p_client: client() })).data as {
    events: { invitationId: string; version: number }[];
  } | null;

async function appStateHash(invitation: string): Promise<string> {
  const rows = await q<{ guest_id: string; rsvp_status: string; meal_option_id: string | null }>(
    "select guest_id, rsvp_status, meal_option_id from public.invitation_members where invitation_id = $1 and active",
    [invitation],
  );
  return sha(
    replyStateText(
      rows.map((r) => ({
        invitationId: invitation,
        guestId: r.guest_id,
        active: true,
        isPlusOne: false,
        status: r.rsvp_status as "pending",
        mealOptionId: r.meal_option_id,
      })),
      invitation,
    ),
  );
}

type Msg = { id: string; version: number; status: string };
async function draft(
  invitation: string,
  guest: string,
  kind: "reply_reminder" | "rsvp_confirmation" = "reply_reminder",
): Promise<Msg> {
  const key = `k-${randomUUID()}`;
  await ok(
    owner.client.rpc("prepare_guest_messages", {
      p_wedding: wedding,
      p_items: [
        {
          kind,
          invitationId: invitation,
          guestId: guest,
          dedupeKey: key,
          stateHash: await appStateHash(invitation),
          subject: "Please reply",
          body: "Synthetic body.\n[Your reply link]\nEnd.",
        },
      ],
    }),
  );
  return (
    await q<Msg>("select id, version, status from public.guest_messages where dedupe_key = $1", [
      key,
    ])
  )[0]!;
}
const msgNow = async (id: string) =>
  (await q<Msg>("select id, version, status from public.guest_messages where id = $1", [id]))[0]!;

type Begun = { version: number; body: string; link: { id: string; opens: string } | null };
const begin = (id: string, version: number, linkHash: string | null, as = owner) =>
  as.client.rpc("begin_guest_message_send", {
    p_wedding: wedding,
    p_message: id,
    p_expected_version: version,
    ...(linkHash ? { p_link_hash: linkHash } : {}),
  });
const finish = (id: string, version: number, outcome: string) =>
  owner.client.rpc("finish_guest_message_send", {
    p_wedding: wedding,
    p_message: id,
    p_version: version,
    p_outcome: outcome,
    ...(outcome === "succeeded" ? { p_provider: "dev-sink", p_receipt: `dev-sink:${id}` } : {}),
  });

/** A reminder approved and recorded as sent, with its raw link. */
async function sentReminder(invitation: string, guest: string) {
  const m = await draft(invitation, guest);
  const link = newToken();
  const b = (await ok(begin(m.id, m.version, link.hash))) as Begun;
  await ok(finish(m.id, b.version, "succeeded"));
  return { message: m.id, link, begun: b };
}
const linkRows = async (message: string) =>
  q<{ revoked_reason: string | null; party_id: string | null; expires_at: Date }>(
    "select revoked_reason, party_id, expires_at from public.reminder_links where message_id = $1 order by created_at",
    [message],
  );

// A wedding holds a limited number of events, so the tests share these.
let shared: string;
let ceremony: string;
let dinner: string;

/** One guest on one event with an email, the usual reminder setup. */
async function oneGuest(label: string) {
  const e = shared;
  const g = await mkGuest(
    owner,
    wedding,
    `${label} Example`,
    `${label.toLowerCase()}@example.test`,
  );
  const inv = await invite(owner, wedding, e, [g]);
  return { event: e, guest: g, inv };
}

beforeAll(async () => {
  owner = await createUser("rl-owner");
  partner = await createUser("rl-partner");
  stranger = await createUser("rl-stranger");
  otherOwner = await createUser("rl-other");
  wedding = await createWedding(owner, { name: "Reminder Link Wedding" });
  otherWedding = await createWedding(otherOwner, { name: "Other Wedding" });
  await q("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'partner')", [
    wedding,
    partner.id,
  ]);
  shared = await mkEvent(owner, wedding, "Reception");
  ceremony = await mkEvent(owner, wedding, "Ceremony");
  dinner = await mkEvent(owner, wedding, "Dinner");
});

describe("making the link at approval", () => {
  it("opens the same answers as the original link, and both keep working", async () => {
    const { inv, guest } = await oneGuest("Ana");
    const { link, begun } = await sentReminder(inv.id, guest);
    expect(begun.link?.opens).toBe("invitation");
    // The stored text and the returned text keep the placeholder; the link is never in them.
    expect(begun.body).toContain("[Your reply link]");
    const original = await view(sha(inv.raw));
    const viaReminder = await view(link.hash);
    expect(viaReminder).toEqual(original);

    const v = viaReminder!;
    const answered = await ok(
      adminClient().rpc("rsvp_submit", {
        p_token_hash: link.hash,
        p_client: client(),
        p_expected_version: v.version,
        p_responses: v.members.map((m) => ({
          memberId: m.id,
          status: "accepted",
          mealOptionId: null,
        })),
      }),
    );
    expect((answered as View).members[0]!.status).toBe("accepted");
    expect((await view(sha(inv.raw)))!.members[0]!.status).toBe("accepted");
    // A reminder link never opens through the party route.
    expect(await partyView(link.hash)).toBeNull();
  });

  it("stores only the hash, never the raw link, and clients can't read the hash", async () => {
    const { inv, guest } = await oneGuest("Ben");
    const { message, link } = await sentReminder(inv.id, guest);
    const [row] = await q<{ token_hash: string }>(
      "select token_hash from public.reminder_links where message_id = $1",
      [message],
    );
    expect(row!.token_hash).toBe(link.hash);
    const everywhere = await q<{ n: number }>(
      `select (select count(*) from public.guest_messages where body like '%' || $1 || '%' or subject like '%' || $1 || '%')
            + (select count(*) from public.audit_events where safe_changes::text like '%' || $1 || '%'
                                                         or safe_changes::text like '%' || $2 || '%') as n`,
      [link.raw, link.hash],
    );
    expect(Number(everywhere[0]!.n)).toBe(0);
    const hashRead = await owner.client
      .from("reminder_links")
      .select("token_hash")
      .eq("message_id", message);
    expect(hashRead.error?.code).toBe("42501");
    const fine = await owner.client
      .from("reminder_links")
      .select("id, revoked_at")
      .eq("message_id", message);
    expect(fine.data).toHaveLength(1);
    const write = await owner.client
      .from("reminder_links")
      .update({ revoked_at: null })
      .eq("message_id", message)
      .select("id");
    expect(write.error?.code).toBe("42501");
  });

  it("refuses a reminder without a link, a confirmation with one, and a malformed hash", async () => {
    const { inv, guest } = await oneGuest("Cal");
    const m = await draft(inv.id, guest);
    expect(await code(begin(m.id, m.version, null))).toBe("22023");
    expect(await code(begin(m.id, m.version, "abc"))).toBe("22023");
    expect((await msgNow(m.id)).status).toBe("draft");

    const ok2 = await oneGuest("Cy");
    const v = (await view(sha(ok2.inv.raw)))!;
    await ok(
      adminClient().rpc("rsvp_submit", {
        p_token_hash: sha(ok2.inv.raw),
        p_client: client(),
        p_expected_version: v.version,
        p_responses: v.members.map((x) => ({
          memberId: x.id,
          status: "accepted",
          mealOptionId: null,
        })),
      }),
    );
    const c = await draft(ok2.inv.id, ok2.guest, "rsvp_confirmation");
    expect(await code(begin(c.id, c.version, newToken().hash))).toBe("22023");
    const started = (await ok(begin(c.id, c.version, null))) as Begun;
    expect(started.link).toBeNull();
    expect(await q("select 1 from public.reminder_links where message_id = $1", [c.id])).toEqual(
      [],
    );
  });
});

describe("expiry", () => {
  it("stops at its own expiry", async () => {
    const { inv, guest } = await oneGuest("Dee");
    const { message, link } = await sentReminder(inv.id, guest);
    const [row] = await linkRows(message);
    const [invRow] = await q<{ expires_at: Date }>(
      "select expires_at from public.invitations where id = $1",
      [inv.id],
    );
    expect(row!.expires_at.getTime()).toBe(invRow!.expires_at.getTime());
    await q(
      "update public.reminder_links set expires_at = now() - interval '1 minute' where message_id = $1",
      [message],
    );
    expect(await view(link.hash)).toBeNull();
    expect(await view(sha(inv.raw))).not.toBeNull();
  });

  it("stops when the invitation expires, even before its own expiry", async () => {
    const { inv, guest } = await oneGuest("Eve");
    const { link } = await sentReminder(inv.id, guest);
    await q(
      "update public.invitations set expires_at = now() - interval '1 minute' where id = $1",
      [inv.id],
    );
    expect(await view(link.hash)).toBeNull();
  });
});

describe("revocation", () => {
  const version = async (id: string) =>
    (await q<{ version: number }>("select version from public.invitations where id = $1", [id]))[0]!
      .version;

  it("goes with the invitation when it is revoked", async () => {
    const { inv, guest } = await oneGuest("Fay");
    const { message, link } = await sentReminder(inv.id, guest);
    await ok(
      owner.client.rpc("revoke_invitation", {
        p_wedding: wedding,
        p_invitation_id: inv.id,
        p_expected_version: await version(inv.id),
      }),
    );
    expect(await view(link.hash)).toBeNull();
    expect((await linkRows(message))[0]!.revoked_reason).toBe("invitation_revoked");
  });

  it("goes when New link rotates the original", async () => {
    const { inv, guest } = await oneGuest("Gil");
    const { message, link } = await sentReminder(inv.id, guest);
    const fresh = newToken();
    await ok(
      owner.client.rpc("reissue_invitation", {
        p_wedding: wedding,
        p_invitation_id: inv.id,
        p_expected_version: await version(inv.id),
        p_token_hash: fresh.hash,
      }),
    );
    expect(await view(link.hash)).toBeNull();
    expect(await view(fresh.hash)).not.toBeNull();
    expect((await linkRows(message))[0]!.revoked_reason).toBe("new_link");
  });

  it("can be stopped on its own by a guest manager; the original keeps working", async () => {
    const { inv, guest } = await oneGuest("Hal");
    const { message, link } = await sentReminder(inv.id, guest);
    expect(
      await code(
        stranger.client.rpc("revoke_reminder_link", { p_wedding: wedding, p_message: message }),
      ),
    ).toBe("42501");
    expect(await view(link.hash)).not.toBeNull();
    await ok(
      partner.client.rpc("revoke_reminder_link", { p_wedding: wedding, p_message: message }),
    );
    expect(await view(link.hash)).toBeNull();
    expect(await view(sha(inv.raw))).not.toBeNull();
    expect((await linkRows(message))[0]!.revoked_reason).toBe("stopped");
    expect(
      await code(
        owner.client.rpc("revoke_reminder_link", { p_wedding: wedding, p_message: message }),
      ),
    ).toBe("55000");
    const audit = await q<{ safe_changes: unknown }>(
      "select safe_changes from public.audit_events where entity_id = $1 and action = 'reminder_link.revoked'",
      [message],
    );
    expect(audit).toEqual([{ safe_changes: {} }]);
  });

  it("refuses a reply through a link stopped after it was opened", async () => {
    const { inv, guest } = await oneGuest("Ida");
    const { message, link } = await sentReminder(inv.id, guest);
    const v = (await view(link.hash))!;
    await ok(owner.client.rpc("revoke_reminder_link", { p_wedding: wedding, p_message: message }));
    const res = await adminClient().rpc("rsvp_submit", {
      p_token_hash: link.hash,
      p_client: client(),
      p_expected_version: v.version,
      p_responses: v.members.map((m) => ({
        memberId: m.id,
        status: "declined",
        mealOptionId: null,
      })),
    });
    expect(res.error).toBeNull();
    expect(res.data).toBeNull();
    expect((await view(sha(inv.raw)))!.members[0]!.status).toBe("pending");
  });

  it("counts a stopped link as a failed attempt for the throttle", async () => {
    const { inv, guest } = await oneGuest("Jay");
    const { message, link } = await sentReminder(inv.id, guest);
    await ok(owner.client.rpc("revoke_reminder_link", { p_wedding: wedding, p_message: message }));
    const c = client();
    await adminClient().rpc("rsvp_view", { p_token_hash: link.hash, p_client: c });
    const [n] = await q<{ n: number }>(
      "select count(*)::int as n from public.rsvp_failures where client_hash = $1",
      [c],
    );
    expect(n!.n).toBe(1);
  });
});

describe("a household's party link", () => {
  async function partySetup(label: string) {
    const g = await mkGuest(
      owner,
      wedding,
      `${label} Example`,
      `${label.toLowerCase()}@example.test`,
    );
    const i1 = await invite(owner, wedding, ceremony, [g]);
    const i2 = await invite(owner, wedding, dinner, [g]);
    const party = newToken();
    const rows = (await ok(
      owner.client.rpc("create_party_link", {
        p_wedding: wedding,
        p_invitation_ids: [i1.id, i2.id],
        p_expires_at: future(20),
        p_token_hash: party.hash,
        p_idempotency_key: `party-${randomUUID()}`,
      }),
    )) as { o_party_id: string }[];
    return { guest: g, i1, i2, party, partyId: rows[0]!.o_party_id };
  }
  const partyVersion = async (id: string) =>
    (
      await q<{ version: number }>("select version from public.invitation_parties where id = $1", [
        id,
      ])
    )[0]!.version;

  it("opens the party's answers for all events, until the party's expiry", async () => {
    const s = await partySetup("Kim");
    const { message, link, begun } = await sentReminder(s.i1.id, s.guest);
    expect(begun.link?.opens).toBe("party");
    expect(await partyView(link.hash)).toEqual(await partyView(s.party.hash));
    expect(await view(link.hash)).toBeNull();
    const [row] = await linkRows(message);
    expect(row!.party_id).toBe(s.partyId);
    const [p] = await q<{ expires_at: Date }>(
      "select expires_at from public.invitation_parties where id = $1",
      [s.partyId],
    );
    expect(row!.expires_at.getTime()).toBe(p!.expires_at.getTime());
  });

  it("goes when the party link is replaced or revoked, and with the invitation", async () => {
    const a = await partySetup("Lou");
    const ra = await sentReminder(a.i1.id, a.guest);
    await ok(
      owner.client.rpc("reissue_party_link", {
        p_wedding: wedding,
        p_party_id: a.partyId,
        p_expected_version: await partyVersion(a.partyId),
        p_token_hash: newToken().hash,
      }),
    );
    expect(await partyView(ra.link.hash)).toBeNull();
    expect((await linkRows(ra.message))[0]!.revoked_reason).toBe("party_new_link");

    const b = await partySetup("Max");
    const rb = await sentReminder(b.i1.id, b.guest);
    await ok(
      owner.client.rpc("revoke_party_link", {
        p_wedding: wedding,
        p_party_id: b.partyId,
        p_expected_version: await partyVersion(b.partyId),
      }),
    );
    expect(await partyView(rb.link.hash)).toBeNull();
    expect((await linkRows(rb.message))[0]!.revoked_reason).toBe("party_revoked");

    const c = await partySetup("Ned");
    const rc = await sentReminder(c.i1.id, c.guest);
    const [iv] = await q<{ version: number }>(
      "select version from public.invitations where id = $1",
      [c.i1.id],
    );
    await ok(
      owner.client.rpc("revoke_invitation", {
        p_wedding: wedding,
        p_invitation_id: c.i1.id,
        p_expected_version: iv!.version,
      }),
    );
    expect((await linkRows(rc.message))[0]!.revoked_reason).toBe("invitation_revoked");
    expect(await partyView(rc.link.hash)).toBeNull();
    expect(await partyView(c.party.hash)).not.toBeNull(); // the party's own link is untouched
  });
});

describe("approving again", () => {
  it("revokes the earlier link before making a new one after a stale send", async () => {
    const { inv, guest } = await oneGuest("Oli");
    const m = await draft(inv.id, guest);
    const first = newToken();
    const b1 = (await ok(begin(m.id, m.version, first.hash))) as Begun;
    expect(await view(first.hash)).not.toBeNull(); // in flight: the email may be on its way
    await q(
      "update public.guest_messages set sending_since = now() - interval '11 minutes' where id = $1",
      [m.id],
    );
    const stuck = await msgNow(m.id);
    const second = newToken();
    const b2 = (await ok(begin(m.id, stuck.version, second.hash))) as Begun;
    expect(b2.link!.id).not.toBe(b1.link!.id);
    expect(await view(first.hash)).toBeNull();
    expect(await view(second.hash)).not.toBeNull();
    expect((await linkRows(m.id)).map((r) => r.revoked_reason)).toEqual(["resent", null]);
  });

  it("revokes the link when nothing was sent, and the retry gets a new one", async () => {
    const { inv, guest } = await oneGuest("Pat");
    const m = await draft(inv.id, guest);
    const first = newToken();
    const b1 = (await ok(begin(m.id, m.version, first.hash))) as Begun;
    await ok(finish(m.id, b1.version, "failed"));
    expect(await view(first.hash)).toBeNull();
    const failed = await msgNow(m.id);
    const second = newToken();
    const b2 = (await ok(begin(m.id, failed.version, second.hash))) as Begun;
    await ok(finish(m.id, b2.version, "unconfigured"));
    expect(await view(second.hash)).toBeNull();
    expect((await linkRows(m.id)).map((r) => r.revoked_reason)).toEqual(["not_sent", "not_sent"]);
  });

  it("never leaves two working links for one email", async () => {
    const { inv, guest } = await oneGuest("Quin");
    const m = await draft(inv.id, guest);
    await ok(begin(m.id, m.version, newToken().hash));
    const insert = await withSuperuser((db) =>
      db
        .query(
          `insert into public.reminder_links (wedding_id, message_id, invitation_id, token_hash, expires_at)
           values ($1, $2, $3, $4, now() + interval '1 day')`,
          [wedding, m.id, inv.id, newToken().hash],
        )
        .then(
          () => "inserted",
          (e: { code?: string }) => e.code,
        ),
    );
    expect(insert).toBe("23505");
  });
});

describe("another wedding's ids", () => {
  it("can't stop, approve or read this wedding's reminder links", async () => {
    const { inv, guest } = await oneGuest("Ros");
    const { message, link } = await sentReminder(inv.id, guest);
    // Their own wedding id with this wedding's message: nothing of theirs matches.
    expect(
      await code(
        otherOwner.client.rpc("revoke_reminder_link", {
          p_wedding: otherWedding,
          p_message: message,
        }),
      ),
    ).toBe("55000");
    // This wedding's id: not a member.
    expect(
      await code(
        otherOwner.client.rpc("revoke_reminder_link", { p_wedding: wedding, p_message: message }),
      ),
    ).toBe("42501");
    const m = await draft(inv.id, guest);
    expect(
      await code(
        otherOwner.client.rpc("begin_guest_message_send", {
          p_wedding: otherWedding,
          p_message: m.id,
          p_expected_version: m.version,
          p_link_hash: newToken().hash,
        }),
      ),
    ).toBe("42501");
    const rows = await otherOwner.client
      .from("reminder_links")
      .select("id")
      .eq("message_id", message);
    expect(rows.data).toEqual([]);
    expect(await view(link.hash)).not.toBeNull();
  });

  it("refuses a link for another wedding's invitation through a crafted row", async () => {
    // The composite foreign keys keep a link's message and invitation in one wedding.
    const { inv, guest } = await oneGuest("Sal");
    const m = await draft(inv.id, guest);
    const theirEvent = await mkEvent(otherOwner, otherWedding, "Theirs");
    const theirGuest = await mkGuest(otherOwner, otherWedding, "Tom Example", null);
    const theirs = await invite(otherOwner, otherWedding, theirEvent, [theirGuest]);
    const res = await withSuperuser((db) =>
      db
        .query(
          `insert into public.reminder_links (wedding_id, message_id, invitation_id, token_hash, expires_at)
           values ($1, $2, $3, $4, now() + interval '1 day')`,
          [wedding, m.id, theirs.id, newToken().hash],
        )
        .then(
          () => "inserted",
          (e: { code?: string }) => e.code,
        ),
    );
    expect(res).toBe("23503");
  });
});
