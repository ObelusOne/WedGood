import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// INV-3 (ADR-078): send prepared invitations by email. begin_invitation_sends takes the reviewed
// list (owner or partner only), begins each invitation whole or skips it with a reason, stamps it
// sent without a token of its own, and gives each email a link of its own (a digest in
// reminder_links). finish_guest_message_send records the outcome; an invitation none of whose
// emails went out is Not sent yet again. Every name and address is synthetic.

const PLACEHOLDER = "[Your reply link]";
const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const token = () => {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: sha(raw) };
};
const key = () => `inv3-${randomUUID()}`;
const ends = new Date(Date.now() + 60 * 86_400_000).toISOString();

let owner: TestUser;
let partner: TestUser;
let planner: TestUser;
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

type Msg = {
  guest: string;
  invitation: string;
  email: string;
  subject: string;
  body: string;
  state: string;
  hash: string;
};
type Item = { kind: "event" | "party"; id: string; version: number; messages: Msg[] };
type Begun = {
  replayed: boolean;
  items: {
    kind: string;
    id: string;
    status: "begun" | "skipped";
    reason?: string;
    messages?: {
      id: string;
      version: number;
      guest: string;
      to: string;
      link: string;
      opens: string;
    }[];
  }[];
};

const body = (who: string) =>
  ["Hello,", "", `We'd love for ${who} to join us.`, "", PLACEHOLDER, "", "With love"].join("\n");

/**
 * The Parkers (Ann, Ben; both with addresses) on Ceremony and Golf, prepared as one all-events
 * invitation; Cy alone on the Ceremony with an address; Di alone with none. A partner, a planner
 * with the guests grant and a stranger.
 */
async function setup() {
  const w = await createWedding(owner, { name: "Send (example)" });
  await withSuperuser(async (db) => {
    await db.query(
      `insert into public.memberships (wedding_id, user_id, role, permissions)
       values ($1, $2, 'partner', '{}'), ($1, $3, 'editor', '{"guests": true}')`,
      [w, partner.id, planner.id],
    );
  });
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
  const di = await guest("Di Moss");
  await q(
    `update public.guests set email = case full_name
        when 'Ann Parker' then 'ann@example.test' when 'Ben Parker' then 'ben@example.test'
        when 'Cy Solo' then 'cy@example.test' end
      where wedding_id = $1 and full_name <> 'Di Moss'`,
    [w],
  );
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
  await list(ceremony, [ann, ben, cy, di]);
  await list(golf, [ann, ben]);
  // Cy and Di on the Ceremony only; the Parkers on both, so one invitation for all.
  for (const events of [[ceremony], [ceremony, golf]]) {
    const plan = (await ok(
      owner.client.rpc("preview_bulk_links", { p_wedding: w, p_event_ids: events }),
    )) as { o_key: string; o_status: string }[];
    const keys = plan.filter((r) => r.o_status === "new").map((r) => r.o_key);
    if (events.length === 1) keys.splice(keys.indexOf(`h:${hh!.id}`), 1);
    await ok(
      owner.client.rpc("prepare_invitations", {
        p_wedding: w,
        p_event_ids: events,
        p_keys: keys,
        p_plus_one_quota: 0,
        p_expires_at: ends,
        p_idempotency_key: key(),
      }),
    );
  }
  return { w, ann, ben, cy, di, ceremony, golf };
}

/** The invitation one guest is on for one event, with its fingerprint as the app would hash it. */
async function invitationOf(w: string, guestId: string, eventId: string) {
  const [row] = await q<{ id: string; version: number; party_id: string | null; state: string }>(
    `select i.id, i.version, i.party_id,
            encode(sha256(convert_to(coalesce((select string_agg(m2.guest_id::text || ':' ||
              m2.rsvp_status || ':' || coalesce(m2.meal_option_id::text, ''), ',' order by m2.guest_id)
              from public.invitation_members m2 where m2.invitation_id = i.id and m2.active), ''),
              'UTF8')), 'hex') as state
       from public.invitations i
       join public.invitation_members m on m.invitation_id = i.id and m.guest_id = $2
      where i.wedding_id = $1 and i.event_id = $3`,
    [w, guestId, eventId],
  );
  return row!;
}
const partyVersion = async (id: string) =>
  (
    await q<{ version: number }>("select version from public.invitation_parties where id = $1", [
      id,
    ])
  )[0]!.version;

function msg(inv: { id: string; state: string }, guest: string, email: string, t = token()): Msg {
  return {
    guest,
    invitation: inv.id,
    email,
    subject: "You're invited",
    body: body("you"),
    state: inv.state,
    hash: t.hash,
  };
}
function begin(user: TestUser, w: string, items: Item[], idem = key()) {
  return user.client.rpc("begin_invitation_sends", {
    p_wedding: w,
    p_items: items,
    p_idempotency_key: idem,
  });
}
const finish = (user: TestUser, w: string, m: { id: string; version: number }, outcome: string) =>
  user.client.rpc("finish_guest_message_send", {
    p_wedding: w,
    p_message: m.id,
    p_version: m.version,
    p_outcome: outcome,
    p_provider: "dev-sink",
    ...(outcome === "succeeded" ? { p_receipt: `dev-sink:${m.id}` } : { p_error: "Refused" }),
  });
const view = (fn: "rsvp_view" | "rsvp_party_view", hash: string) =>
  adminClient().rpc(fn, { p_token_hash: hash, p_client: `c-${randomUUID().slice(0, 12)}` });
const issued = async (w: string) =>
  q<{ label: string; issued: boolean; token: boolean }>(
    `select label, issued_at is not null as issued, token_hash is not null as token
       from public.invitations where wedding_id = $1 order by label, event_id`,
    [w],
  );

beforeAll(async () => {
  owner = await createUser("inv3-owner");
  partner = await createUser("inv3-partner");
  planner = await createUser("inv3-planner");
  stranger = await createUser("inv3-stranger");
});

describe("begin_invitation_sends", () => {
  it("sends the reviewed invitations, each email with a link of its own that opens the reply", async () => {
    const s = await setup();
    const cyInv = await invitationOf(s.w, s.cy, s.ceremony);
    const annInv = await invitationOf(s.w, s.ann, s.ceremony);
    const benInv = await invitationOf(s.w, s.ben, s.golf);
    const party = annInv.party_id!;
    const tCy = token();
    const tAnn = token();
    const tBen = token();
    const result = (await ok(
      begin(owner, s.w, [
        {
          kind: "event",
          id: cyInv.id,
          version: cyInv.version,
          messages: [msg(cyInv, s.cy, "cy@example.test", tCy)],
        },
        {
          kind: "party",
          id: party,
          version: await partyVersion(party),
          messages: [
            msg(annInv, s.ann, "ann@example.test", tAnn),
            msg(benInv, s.ben, "ben@example.test", tBen),
          ],
        },
      ]),
    )) as Begun;
    expect(result.replayed).toBe(false);
    expect(result.items.map((i) => [i.kind, i.status, i.messages?.length])).toEqual([
      ["event", "begun", 1],
      ["party", "begun", 2],
    ]);
    expect(result.items[1]!.messages!.every((m) => m.opens === "party")).toBe(true);

    // Sent now, with no token of its own; Di, not on the list, is untouched.
    expect(await issued(s.w)).toEqual([
      { label: "Cy Solo", issued: true, token: false },
      { label: "Di Moss", issued: false, token: false },
      { label: "The Parkers", issued: true, token: false },
      { label: "The Parkers", issued: true, token: false },
    ]);
    // The stored text keeps its placeholder; no link is stored anywhere but as a digest.
    const rows = await q<{ body: string; status: string; kind: string; approved_by: string }>(
      "select body, status, kind, approved_by from public.guest_messages where wedding_id = $1",
      [s.w],
    );
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.kind === "invitation" && r.status === "sending")).toBe(true);
    expect(rows.every((r) => r.body.includes(PLACEHOLDER) && r.approved_by === owner.id)).toBe(
      true,
    );

    // Each email's own link opens the reply: Cy's single event, the Parkers' every event.
    expect(JSON.stringify((await view("rsvp_view", tCy.hash)).data)).toContain("Cy Solo");
    expect(JSON.stringify((await view("rsvp_party_view", tAnn.hash)).data)).toContain("Ben Parker");
    expect(JSON.stringify((await view("rsvp_party_view", tBen.hash)).data)).toContain("Ann Parker");

    for (const item of result.items) {
      for (const m of item.messages!) await ok(finish(owner, s.w, m, "succeeded"));
    }
    const sent = await q<{ status: string }>(
      "select status from public.guest_messages where wedding_id = $1",
      [s.w],
    );
    expect(sent.every((r) => r.status === "sent")).toBe(true);
    const demand = (await ok(owner.client.rpc("event_demand", { p_wedding: s.w }))) as {
      event_id: string;
      waiting_open: number;
      not_sent_open: number;
    }[];
    const ceremony = demand.find((d) => d.event_id === s.ceremony)!;
    // Ann, Ben and Cy waiting; Di (no address) still not sent yet.
    expect([ceremony.waiting_open, ceremony.not_sent_open]).toEqual([4, 1]);
    const [audit] = await q<{ safe_changes: Record<string, number> }>(
      `select safe_changes from public.audit_events
        where wedding_id = $1 and action = 'invitation.send_approved'`,
      [s.w],
    );
    expect(audit!.safe_changes).toEqual({ invitations: 2, emails: 3, skipped: 0 });
    expect(JSON.stringify(audit)).not.toContain(tCy.hash);
  });

  it("skips anything changed since the review with its reason, and sends the rest", async () => {
    const s = await setup();
    const cyInv = await invitationOf(s.w, s.cy, s.ceremony);
    const annInv = await invitationOf(s.w, s.ann, s.ceremony);
    const benInv = await invitationOf(s.w, s.ben, s.golf);
    const party = annInv.party_id!;
    // Ben's address changed after the review.
    await q("update public.guests set email = 'ben.new@example.test' where id = $1", [s.ben]);
    const result = (await ok(
      begin(owner, s.w, [
        {
          kind: "event",
          id: cyInv.id,
          version: cyInv.version + 1,
          messages: [msg(cyInv, s.cy, "cy@example.test")],
        },
        {
          kind: "party",
          id: party,
          version: await partyVersion(party),
          messages: [
            msg(annInv, s.ann, "ann@example.test"),
            msg(benInv, s.ben, "ben@example.test"),
          ],
        },
      ]),
    )) as Begun;
    expect(result.items.map((i) => [i.kind, i.status, i.reason])).toEqual([
      ["event", "skipped", "changed"],
      ["party", "skipped", "email"],
    ]);
    // Nothing begun, nothing sent, no links.
    expect((await issued(s.w)).every((r) => !r.issued)).toBe(true);
    expect(await q("select 1 from public.guest_messages where wedding_id = $1", [s.w])).toEqual([]);

    // A reply recorded since the review (the fingerprint moved) skips it too.
    await q(
      "update public.invitation_members set rsvp_status = 'declined' where invitation_id = $1",
      [cyInv.id],
    );
    const again = (await ok(
      begin(owner, s.w, [
        {
          kind: "event",
          id: cyInv.id,
          version: cyInv.version,
          messages: [msg(cyInv, s.cy, "cy@example.test")],
        },
      ]),
    )) as Begun;
    expect(again.items[0]!.reason).toBe("changed");
  });

  it("puts an invitation none of whose emails went out back to Not sent yet, and tries again with a new link", async () => {
    const s = await setup();
    const cyInv = await invitationOf(s.w, s.cy, s.ceremony);
    const first = token();
    const begun = (await ok(
      begin(owner, s.w, [
        {
          kind: "event",
          id: cyInv.id,
          version: cyInv.version,
          messages: [msg(cyInv, s.cy, "cy@example.test", first)],
        },
      ]),
    )) as Begun;
    const m = begun.items[0]!.messages![0]!;
    await ok(finish(owner, s.w, m, "failed"));
    const [row] = await q<{ status: string; last_error: string }>(
      "select status, last_error from public.guest_messages where id = $1",
      [m.id],
    );
    expect(row).toEqual({ status: "failed", last_error: "Refused" });
    expect((await issued(s.w)).find((r) => r.label === "Cy Solo")!.issued).toBe(false);
    expect((await view("rsvp_view", first.hash)).data).toBeNull();

    // Another try reuses the email (attempt 2) with a new link; the first link stays stopped.
    const now = await invitationOf(s.w, s.cy, s.ceremony);
    const second = token();
    const retry = (await ok(
      begin(owner, s.w, [
        {
          kind: "event",
          id: now.id,
          version: now.version,
          messages: [msg(now, s.cy, "cy@example.test", second)],
        },
      ]),
    )) as Begun;
    expect(retry.items[0]!.messages![0]!.id).toBe(m.id);
    await ok(finish(owner, s.w, retry.items[0]!.messages![0]!, "succeeded"));
    const [after] = await q<{ attempts: number; status: string }>(
      "select attempts, status from public.guest_messages where id = $1",
      [m.id],
    );
    expect(after).toEqual({ attempts: 2, status: "sent" });
    expect((await view("rsvp_view", first.hash)).data).toBeNull();
    expect(JSON.stringify((await view("rsvp_view", second.hash)).data)).toContain("Cy Solo");
  });

  it("keeps a partly sent invitation sent, and tries only the email that didn't go out", async () => {
    const s = await setup();
    const annInv = await invitationOf(s.w, s.ann, s.ceremony);
    const benInv = await invitationOf(s.w, s.ben, s.golf);
    const party = annInv.party_id!;
    const begun = (await ok(
      begin(owner, s.w, [
        {
          kind: "party",
          id: party,
          version: await partyVersion(party),
          messages: [
            msg(annInv, s.ann, "ann@example.test"),
            msg(benInv, s.ben, "ben@example.test"),
          ],
        },
      ]),
    )) as Begun;
    const [ann, ben] = begun.items[0]!.messages!;
    await ok(finish(owner, s.w, ann!, "succeeded"));
    await ok(finish(owner, s.w, ben!, "failed"));
    expect(
      (await issued(s.w)).filter((r) => r.label === "The Parkers").every((r) => r.issued),
    ).toBe(true);
    const v = await partyVersion(party);
    // Including Ann again is refused: her email went out.
    const both = (await ok(
      begin(owner, s.w, [
        {
          kind: "party",
          id: party,
          version: v,
          messages: [
            msg(annInv, s.ann, "ann@example.test"),
            msg(benInv, s.ben, "ben@example.test"),
          ],
        },
      ]),
    )) as Begun;
    expect(both.items[0]!.reason).toBe("changed");
    const onlyBen = (await ok(
      begin(owner, s.w, [
        {
          kind: "party",
          id: party,
          version: v,
          messages: [msg(benInv, s.ben, "ben@example.test")],
        },
      ]),
    )) as Begun;
    expect(onlyBen.items[0]!.status).toBe("begun");
    expect(onlyBen.items[0]!.messages![0]!.id).toBe(ben!.id);
  });

  it("answers a retry of the same approval without sending again, and refuses the key for another list", async () => {
    const s = await setup();
    const cyInv = await invitationOf(s.w, s.cy, s.ceremony);
    const idem = key();
    const item = (t = token()): Item => ({
      kind: "event",
      id: cyInv.id,
      version: cyInv.version,
      messages: [msg(cyInv, s.cy, "cy@example.test", t)],
    });
    await ok(begin(owner, s.w, [item()], idem));
    // A retry makes its digests afresh; it is the same approval.
    expect(await ok(begin(owner, s.w, [item()], idem))).toEqual({ replayed: true, items: [] });
    expect(
      await q("select id from public.guest_messages where wedding_id = $1", [s.w]),
    ).toHaveLength(1);
    const other = { ...item(), version: cyInv.version + 5 };
    expect(await code(begin(owner, s.w, [other], idem))).toBe("23505");
  });

  it("refuses malformed lists, and an invitation inside an all-events invitation on its own", async () => {
    const s = await setup();
    const cyInv = await invitationOf(s.w, s.cy, s.ceremony);
    const annInv = await invitationOf(s.w, s.ann, s.ceremony);
    const good = msg(cyInv, s.cy, "cy@example.test");
    const unit = (messages: unknown[]): Item =>
      ({ kind: "event", id: cyInv.id, version: cyInv.version, messages }) as Item;
    const bad: Item[][] = [
      [],
      [unit([])],
      [unit([{ ...good, body: "No link line" }])],
      [unit([{ ...good, body: `${PLACEHOLDER}\n${PLACEHOLDER}` }])],
      [unit([{ ...good, subject: "Two\nlines" }])],
      [unit([{ ...good, hash: "nothex" }])],
      [unit([{ ...good, email: "" }])],
      [unit([good, { ...good, hash: token().hash }])],
      [
        unit([good]),
        {
          kind: "party",
          id: annInv.party_id!,
          version: 1,
          messages: [msg(annInv, s.ann, "ann@example.test", { raw: "", hash: good.hash })],
        },
      ],
      // A guest's email sent on another invitation's behalf.
      [unit([{ ...good, invitation: annInv.id }])],
      [
        {
          kind: "event",
          id: annInv.id,
          version: annInv.version,
          messages: [msg(annInv, s.ann, "ann@example.test")],
        },
      ],
    ];
    for (const items of bad) expect(await code(begin(owner, s.w, items))).toBe("22023");
    expect((await issued(s.w)).every((r) => !r.issued)).toBe(true);
  });

  it("is for the owner and partner only, and never another wedding's invitations", async () => {
    const s = await setup();
    const cyInv = await invitationOf(s.w, s.cy, s.ceremony);
    const items: Item[] = [
      {
        kind: "event",
        id: cyInv.id,
        version: cyInv.version,
        messages: [msg(cyInv, s.cy, "cy@example.test")],
      },
    ];
    expect(await code(begin(planner, s.w, items))).toBe("42501");
    expect(await code(begin(stranger, s.w, items))).toBe("42501");
    const other = await setup();
    const otherInv = await invitationOf(other.w, other.cy, other.ceremony);
    expect(
      await code(
        begin(owner, s.w, [
          {
            kind: "event",
            id: otherInv.id,
            version: otherInv.version,
            messages: [msg(otherInv, other.cy, "cy@example.test")],
          },
        ]),
      ),
    ).toBe("42501");

    // The partner can send and finish an invitation email.
    const begun = (await ok(begin(partner, s.w, items))) as Begun;
    const m = begun.items[0]!.messages![0]!;
    await ok(finish(partner, s.w, m, "succeeded"));
    // But not a confirmation or reminder, which stay the owner's.
    const [confirm] = await q<{ id: string; version: number }>(
      `insert into public.guest_messages (wedding_id, event_id, invitation_id, guest_id, kind,
          dedupe_key, recipient_email, subject, body, state_hash, status, sending_since)
       values ($1, $2, $3, $4, 'rsvp_confirmation', 'confirm:test', 'cy@example.test', 'Saved',
               'Saved', repeat('a', 64), 'sending', now())
       returning id, version`,
      [s.w, s.ceremony, cyInv.id, s.cy],
    );
    expect(await code(finish(partner, s.w, confirm!, "succeeded"))).toBe("42501");
    // And the owner's one-at-a-time approval never takes an invitation email.
    const [failed] = await q<{ id: string; version: number }>(
      "update public.guest_messages set status = 'failed', sending_since = null, sent_at = null, provider_receipt = null where id = $1 returning id, version",
      [m.id],
    );
    expect(
      await code(
        owner.client.rpc("begin_guest_message_send", {
          p_wedding: s.w,
          p_message: failed!.id,
          p_expected_version: failed!.version,
        }),
      ),
    ).toBe("GM409");
  });

  it("never sends an invitation already shared by hand", async () => {
    const s = await setup();
    const cyInv = await invitationOf(s.w, s.cy, s.ceremony);
    await ok(
      owner.client.rpc("share_invitations_by_hand", {
        p_wedding: s.w,
        p_items: [{ kind: "event", id: cyInv.id, version: cyInv.version, hash: token().hash }],
        p_idempotency_key: key(),
      }),
    );
    const now = await invitationOf(s.w, s.cy, s.ceremony);
    const result = (await ok(
      begin(owner, s.w, [
        {
          kind: "event",
          id: now.id,
          version: now.version,
          messages: [msg(now, s.cy, "cy@example.test")],
        },
      ]),
    )) as Begun;
    expect(result.items[0]!.reason).toBe("changed");
  });
});
