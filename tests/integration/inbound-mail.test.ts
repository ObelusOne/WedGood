// INTAKE-8 (ADR-082): forwarding by email against the real local stack. The server's receive step
// runs as the route runs it (service role), with a signed relay request. Mail is kept only when
// the signature is good, the sender is authenticated and is a member who manages documents, and
// the address is this wedding's current one. Everything else is refused and counted, never stored.
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/server/db/database.types";
import type { InboundMailConfig } from "@/server/mail/config";
import { receiveInboundMail, type InboundResponse } from "@/server/mail/receive";
import { relayHeaders } from "@/server/mail/relay";
import { buildEml, gmailForward, tinyPdf } from "../fixtures/mail/build-eml";
import { createUser, createWedding, localStack, withSuperuser, type TestUser } from "./helpers";

const DOMAIN = "in.wedding.test";
const SECRET = "integration-only-inbound-value-0123456789";
const config: InboundMailConfig = {
  state: "ready",
  provider: "relay",
  domain: DOMAIN,
  secret: SECRET,
};
let admin: SupabaseClient<Database>;

let owner: TestUser;
let stranger: TestUser;
beforeAll(async () => {
  const s = localStack();
  admin = createClient<Database>(s.apiUrl, s.secretKey, { auth: { persistSession: false } });
  owner = await createUser("mail-owner");
  stranger = await createUser("mail-stranger");
});

async function addMember(
  w: string,
  role: "partner" | "editor" | "viewer",
  label: string,
  permissions = {},
) {
  const user = await createUser(label);
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role, permissions) values ($1,$2,$3,$4)",
      [w, user.id, role, JSON.stringify(permissions)],
    ),
  );
  return user;
}

async function address(user: TestUser, w: string, current?: string) {
  const { data, error } = await user.client.rpc("replace_inbound_address", {
    p_wedding: w,
    ...(current && { p_current: current }),
  });
  if (error) throw new Error(error.message);
  const row = await admin
    .from("inbound_mail_addresses")
    .select("id, local_part")
    .eq("id", data)
    .single();
  if (row.error) throw new Error(row.error.message);
  return { id: row.data.id, to: `${row.data.local_part}@${DOMAIN}` };
}

type Post = {
  to: string;
  auth?: string;
  secret?: string;
  at?: number;
  headers?: Record<string, string>;
};
function post(eml: Uint8Array, p: Post): Promise<InboundResponse> {
  const at = p.at ?? Date.now() / 1000;
  const headers = {
    ...relayHeaders(
      p.secret ?? SECRET,
      { recipient: p.to, sender: "bounce@example.test", auth: p.auth ?? "dmarc=pass" },
      eml,
      at,
    ),
    ...p.headers,
  };
  const request = new Request("http://localhost/api/inbound-mail", {
    method: "POST",
    headers,
    body: Buffer.from(eml),
  });
  return receiveInboundMail(request, { config, admin, nowSeconds: () => Date.now() / 1000 });
}

const venueMail = (from: string, extra: Partial<Parameters<typeof buildEml>[0]> = {}) =>
  buildEml({
    from,
    to: "forwarding",
    subject: "Fwd: Harbour Hall brochure",
    text: gmailForward({
      from: "Harbour Hall Example <events@harbourhall.example>",
      subject: "Harbour Hall brochure",
      body: "Dinner is $95 per guest, minimum 80 guests.",
    }),
    attachments: [
      { filename: "brochure.pdf", type: "application/pdf", bytes: tinyPdf("Harbour Hall") },
    ],
    ...extra,
  });

async function counts(w: string | null) {
  return withSuperuser(async (db) => {
    const r = await db.query<{ reason: string; count: number }>(
      // Today's counts only (the counter keeps a row per UTC day), so a run across midnight UTC
      // doesn't mix yesterday's row in.
      "select reason, count from public.inbound_mail_refusals where wedding_id is not distinct from $1 and day = (now() at time zone 'utc')::date",
      [w],
    );
    return Object.fromEntries(r.rows.map((row) => [row.reason, row.count]));
  });
}
async function stored(w: string) {
  return withSuperuser(async (db) => {
    const items = await db.query("select * from public.intake_items where wedding_id = $1", [w]);
    const docs = await db.query("select id from public.documents where wedding_id = $1", [w]);
    const messages = await db.query(
      "select * from public.inbound_mail_messages where wedding_id = $1",
      [w],
    );
    return { items: items.rows, docs: docs.rows, messages: messages.rows };
  });
}

describe("forwarding to a wedding address", () => {
  it("keeps the message text and attachments as To check items, filed under the matching venue", async () => {
    const w = await createWedding(owner, { name: "Mail Wedding" });
    const venue = await owner.client.rpc("create_candidate", {
      p_wedding: w,
      p_kind: "venue",
      p_category: "venue",
      p_name: "Harbour Hall Example",
    });
    if (venue.error) throw new Error(venue.error.message);
    await withSuperuser((db) =>
      db.query("update public.candidates set contact_website = $2 where id = $1", [
        venue.data,
        "https://www.harbourhall.example",
      ]),
    );
    const a = await address(owner, w);
    const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03]);
    const res = await post(
      venueMail(owner.email, {
        attachments: [
          { filename: "brochure.pdf", type: "application/pdf", bytes: tinyPdf("Harbour Hall") },
          { filename: "setup.exe", type: "application/octet-stream", bytes: exe },
        ],
      }),
      { to: a.to },
    );
    expect(res).toEqual({ status: 200, body: { outcome: "accepted", items: 2 } });

    const { items, messages } = await stored(w);
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item).toMatchObject({
        source: "email",
        status: "to_check",
        candidate_id: venue.data,
        sender: "Harbour Hall Example <events@harbourhall.example>",
        subject: "Harbour Hall brochure",
        created_by: owner.id,
      });
    }
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      status: "done",
      items: 2,
      actor_id: owner.id,
      skipped: [{ name: "setup.exe", reason: "type" }],
    });

    // The owner sees them through RLS, with their text and links to the venue.
    const mine = await owner.client
      .from("intake_items")
      .select("id, document_id")
      .eq("wedding_id", w);
    expect(mine.data).toHaveLength(2);
    const texts = await owner.client
      .from("document_texts")
      .select("document_id, kind, label, body")
      .eq("wedding_id", w)
      .order("position");
    expect(
      texts.data?.some((t) => t.label === "From" && t.body.includes("events@harbourhall.example")),
    ).toBe(true);
    expect(texts.data?.some((t) => t.body.includes("$95 per guest"))).toBe(true);
    const links = await owner.client
      .from("document_links")
      .select("candidate_id")
      .eq("wedding_id", w);
    expect(links.data?.filter((l) => l.candidate_id === venue.data)).toHaveLength(2);

    // The audit names counts only: no addresses, subject or text.
    const audit = await withSuperuser((db) =>
      db.query(
        "select safe_changes from public.audit_events where wedding_id = $1 and action = 'inbound_mail.received'",
        [w],
      ),
    );
    expect(audit.rows[0]?.safe_changes).toEqual({ items: 2, skipped: 1, record: "saved" });
  });

  it("refuses a bad signature before reading anything, and doesn't count it", async () => {
    const w = await createWedding(owner);
    const a = await address(owner, w);
    const eml = venueMail(owner.email);
    expect(await post(eml, { to: a.to, secret: `${SECRET}-wrong` })).toEqual({
      status: 401,
      body: { outcome: "refused", reason: "signature" },
    });
    expect(
      await post(eml, {
        to: a.to,
        headers: { "x-inbound-auth": "dmarc=pass header.from=example.test" },
      }),
    ).toMatchObject({ status: 401 });
    expect(await post(eml, { to: a.to, at: Date.now() / 1000 - 3600 })).toEqual({
      status: 401,
      body: { outcome: "refused", reason: "stale" },
    });
    expect(await stored(w)).toEqual({ items: [], docs: [], messages: [] });
    expect(await counts(w)).toEqual({});
  });

  it("refuses and counts a spoofed sender, a non-member and a member without documents access", async () => {
    const w = await createWedding(owner);
    const viewer = await addMember(w, "viewer", "mail-viewer");
    const editor = await addMember(w, "editor", "mail-editor", { vendors: true });
    const a = await address(owner, w);

    // The owner's address, but the sender's service says it isn't really them.
    expect(
      await post(venueMail(owner.email), { to: a.to, auth: "dmarc=fail header.from=example.test" }),
    ).toEqual({
      status: 403,
      body: { outcome: "refused", reason: "sender_not_authenticated" },
    });
    // A DKIM pass for someone else's domain doesn't vouch for this From.
    expect(
      await post(venueMail(owner.email), { to: a.to, auth: "dkim=pass header.d=attacker.test" }),
    ).toMatchObject({
      status: 403,
    });
    // Two From headers: refused, never guessed.
    expect(
      await post(venueMail(owner.email, { extraHeaders: [`From: ${stranger.email}`] }), {
        to: a.to,
      }),
    ).toMatchObject({ status: 403, body: { reason: "sender_not_authenticated" } });
    for (const who of [stranger, viewer, editor]) {
      expect(await post(venueMail(who.email), { to: a.to })).toEqual({
        status: 403,
        body: { outcome: "refused", reason: "sender_not_member" },
      });
    }
    expect(await stored(w)).toEqual({ items: [], docs: [], messages: [] });
    expect(await counts(w)).toEqual({ sender_not_authenticated: 3, sender_not_member: 3 });

    // An editor trusted with the budget may forward, like they may add files.
    const trusted = await addMember(w, "editor", "mail-trusted", { budget: true });
    expect(await post(venueMail(trusted.email), { to: a.to })).toMatchObject({ status: 200 });
  });

  it("keeps another wedding's address apart", async () => {
    const mine = await createWedding(owner, { name: "Mine" });
    const theirs = await createWedding(stranger, { name: "Theirs" });
    const myAddress = await address(owner, mine);
    const theirAddress = await address(stranger, theirs);

    // I'm not a member of theirs: refused, counted for theirs, nothing kept anywhere.
    expect(await post(venueMail(owner.email), { to: theirAddress.to })).toMatchObject({
      status: 403,
      body: { reason: "sender_not_member" },
    });
    expect((await stored(theirs)).items).toHaveLength(0);
    expect((await stored(mine)).items).toHaveLength(0);
    expect(await counts(theirs)).toEqual({ sender_not_member: 1 });

    // My mail to my address lands only in mine, and they can't see my address or counts.
    expect(await post(venueMail(owner.email), { to: myAddress.to })).toMatchObject({ status: 200 });
    expect((await stored(mine)).items).toHaveLength(2);
    expect((await stored(theirs)).items).toHaveLength(0);
    const peek = await stranger.client
      .from("inbound_mail_addresses")
      .select("id")
      .eq("wedding_id", mine);
    expect(peek.data).toEqual([]);
    const peekMessages = await stranger.client
      .from("inbound_mail_messages")
      .select("id")
      .eq("wedding_id", mine);
    expect(peekMessages.data).toEqual([]);
    const replace = await stranger.client.rpc("replace_inbound_address", { p_wedding: mine });
    expect(replace.error?.code).toBe("42501");
  });

  it("makes one set of items for a replayed message", async () => {
    const w = await createWedding(owner);
    const a = await address(owner, w);
    const eml = venueMail(owner.email, { messageId: `replay-${randomUUID()}@mail.example.test` });
    expect(await post(eml, { to: a.to })).toEqual({
      status: 200,
      body: { outcome: "accepted", items: 2 },
    });
    // The same request again, and a fresh signature on the same message.
    expect(await post(eml, { to: a.to })).toEqual({
      status: 200,
      body: { outcome: "duplicate", items: 2 },
    });
    expect(await post(eml, { to: a.to, at: Date.now() / 1000 + 1 })).toMatchObject({
      body: { outcome: "duplicate" },
    });
    // Two at once.
    const again = venueMail(owner.email, { messageId: `race-${randomUUID()}@mail.example.test` });
    const results = await Promise.all([post(again, { to: a.to }), post(again, { to: a.to })]);
    expect(results.every((r) => r.status === 200)).toBe(true);
    const { items, messages, docs } = await stored(w);
    expect(messages).toHaveLength(2);
    expect(items).toHaveLength(4);
    expect(docs).toHaveLength(4);
  });

  it("stops a replaced address at once, and the new one works", async () => {
    const w = await createWedding(owner);
    const first = await address(owner, w);
    // Asking again without naming one returns the same address (no second one).
    expect((await address(owner, w)).id).toBe(first.id);
    const second = await address(owner, w, first.id);
    expect(second.to).not.toBe(first.to);
    // Replacing the old one again is refused: it's already replaced.
    const stale = await owner.client.rpc("replace_inbound_address", {
      p_wedding: w,
      p_current: first.id,
    });
    expect(stale.error?.code).toBe("55000");

    expect(await post(venueMail(owner.email), { to: first.to })).toEqual({
      status: 404,
      body: { outcome: "refused", reason: "replaced_address" },
    });
    expect((await stored(w)).items).toHaveLength(0);
    expect(await post(venueMail(owner.email), { to: second.to })).toMatchObject({ status: 200 });
    expect(await counts(w)).toEqual({ replaced_address: 1 });
  });

  it("refuses an unknown address, unreadable mail and the day's limit, and counts each", async () => {
    const w = await createWedding(owner);
    const a = await address(owner, w);
    const before = (await counts(null)).unknown_address ?? 0;
    expect(
      await post(venueMail(owner.email), { to: `w${"0".repeat(32)}@${DOMAIN}` }),
    ).toMatchObject({ status: 404, body: { reason: "unknown_address" } });
    expect(
      await post(venueMail(owner.email), { to: `${a.to.split("@")[0]}@elsewhere.test` }),
    ).toMatchObject({
      status: 404,
    });
    expect((await counts(null)).unknown_address).toBe(before + 2);

    expect(await post(new TextEncoder().encode("not a message"), { to: a.to })).toEqual({
      status: 422,
      body: { outcome: "refused", reason: "unreadable" },
    });

    await withSuperuser((db) =>
      db.query(
        `insert into public.inbound_mail_messages (wedding_id, address_id, message_key, actor_id, status, finished_at)
         select $1, $2, md5(g::text || $3) || md5(g::text), $4, 'done', now() from generate_series(1, 50) g`,
        [w, a.id, randomUUID(), owner.id],
      ),
    );
    expect(await post(venueMail(owner.email), { to: a.to })).toEqual({
      status: 429,
      body: { outcome: "refused", reason: "over_limit" },
    });
    expect(await counts(w)).toEqual({ unreadable: 1, over_limit: 1 });
  });

  it("counts a message with nothing to keep, and refuses one over the size cap uncounted", async () => {
    const w = await createWedding(owner);
    const a = await address(owner, w);
    const empty = buildEml({
      from: owner.email,
      to: a.to,
      subject: "Only a program",
      attachments: [
        {
          filename: "run.exe",
          type: "application/octet-stream",
          bytes: new Uint8Array([0x4d, 0x5a, 1]),
        },
      ],
    });
    expect(await post(empty, { to: a.to })).toEqual({
      status: 422,
      body: { outcome: "refused", reason: "nothing_kept" },
    });
    const huge = new Uint8Array(15 * 1024 * 1024 + 1);
    expect(await post(huge, { to: a.to })).toEqual({
      status: 413,
      body: { outcome: "refused", reason: "too_large" },
    });
    expect(await counts(w)).toEqual({ nothing_kept: 1 });
    expect((await stored(w)).items).toHaveLength(0);
  });

  it("is closed to everyone but the server", async () => {
    const w = await createWedding(owner);
    for (const call of [
      owner.client.rpc("begin_inbound_mail", {
        p_local_part: "x",
        p_sender_email: owner.email,
        p_message_key: "0".repeat(64),
      }),
      owner.client.rpc("count_inbound_refusal", { p_local_part: "x", p_reason: "unreadable" }),
      owner.client.rpc("finish_inbound_mail", { p_message: randomUUID(), p_documents: [] }),
      owner.client.rpc("inbound_document_intent", {
        p_message: randomUUID(),
        p_title: "x",
        p_mime: "text/plain",
        p_bytes: 1,
        p_idempotency_key: randomUUID(),
      }),
    ]) {
      expect((await call).error?.code).toBe("42501");
    }
    // A member can't make an item look forwarded.
    const intent = await owner.client.rpc("create_intake_text_intent", {
      p_wedding: w,
      p_title: "Fake",
      p_bytes: 4,
      p_idempotency_key: randomUUID(),
    });
    const fake = await owner.client.rpc("create_intake_item", {
      p_wedding: w,
      p_document: intent.data as string,
      p_source: "email",
      p_idempotency_key: randomUUID(),
    });
    expect(fake.error?.code).toBe("22023");
    // Nor write the tables directly.
    const direct = await owner.client
      .from("inbound_mail_refusals")
      .insert({ day: "2027-01-01", wedding_id: w, reason: "unreadable", count: 0 });
    expect(direct.error).not.toBeNull();
  });
});
