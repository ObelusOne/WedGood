// INTAKE-9 (ADR-082): sharing from the installed Android app, against the real local stack. The
// endpoint's receive step runs as the route runs it; the claim runs with the person's own client,
// as the share page's action does. Checked: the origin, sign-in and size, a hold only its owner
// can see, files only the server can read, a wedding the person manages documents in, one
// wedding per hold, replays, expiry, the open-hold cap, and photos kept as one document in order.
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/server/db/database.types";
import { addIntakeFiles } from "@/server/intake/add";
import { claimShare, discardShare } from "@/server/share/claim";
import { receiveShare, type ShareResponse } from "@/server/share/receive";
import { tinyPdf } from "../fixtures/mail/build-eml";
import { createUser, createWedding, localStack, withSuperuser, type TestUser } from "./helpers";

const APP = "http://localhost:3000";
let admin: SupabaseClient<Database>;
let owner: TestUser;
let stranger: TestUser;
let wedding: string;
let otherWedding: string;

beforeAll(async () => {
  const s = localStack();
  admin = createClient<Database>(s.apiUrl, s.secretKey, { auth: { persistSession: false } });
  owner = await createUser("share-owner");
  stranger = await createUser("share-stranger");
  wedding = await createWedding(owner, { name: "Share Wedding" });
  otherWedding = await createWedding(owner, { name: "Second Share Wedding" });
});

async function jpeg(width: number, height: number, shade: number): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp({
      create: { width, height, channels: 3, background: { r: shade, g: shade, b: shade } },
    })
      .jpeg()
      .toBuffer(),
  );
}

type Part = { name: string; bytes: Uint8Array; type: string };
/** The body is encoded first, as a phone's request arrives, so it can be cut off part way. */
async function shareRequest(
  parts: { files?: Part[]; title?: string; text?: string; url?: string },
  headers: Record<string, string> = { "sec-fetch-site": "none" },
): Promise<Request> {
  const form = new FormData();
  if (parts.title !== undefined) form.set("title", parts.title);
  if (parts.text !== undefined) form.set("text", parts.text);
  if (parts.url !== undefined) form.set("url", parts.url);
  for (const f of parts.files ?? []) {
    form.append("files", new File([Buffer.from(f.bytes)], f.name, { type: f.type }));
  }
  const encoded = new Response(form);
  const body = new Uint8Array(await encoded.arrayBuffer());
  const type = encoded.headers.get("content-type") ?? "";
  return new Request(`${APP}/share`, {
    method: "POST",
    body,
    headers: { "content-type": type, ...headers },
  });
}

async function receive(request: Promise<Request>, user: TestUser | null): Promise<ShareResponse> {
  return receiveShare(await request, {
    appOrigins: [APP],
    userId: async () => user?.id ?? null,
    admin,
  });
}

async function holdsOf(user: TestUser) {
  const { data } = await admin.from("share_holds").select("*").eq("user_id", user.id);
  return data ?? [];
}

const holdIdOf = (r: ShareResponse) => {
  if (r.status !== 303 || !r.location.startsWith("/share/")) throw new Error(JSON.stringify(r));
  return r.location.slice("/share/".length);
};

describe("the share endpoint", () => {
  it("refuses a form from another site before reading anything", async () => {
    const before = (await holdsOf(owner)).length;
    const cross = await receive(
      shareRequest(
        { text: "hello" },
        { "sec-fetch-site": "cross-site", origin: "https://evil.example.test" },
      ),
      owner,
    );
    expect(cross.status).toBe(403);
    const noHeaders = await receive(shareRequest({ text: "hello" }, {}), owner);
    expect(noHeaders.status).toBe(403);
    const sameSite = await receive(
      shareRequest({ text: "hello" }, { "sec-fetch-site": "same-site" }),
      owner,
    );
    expect(sameSite.status).toBe(403);
    expect((await holdsOf(owner)).length).toBe(before);
  });

  it("accepts this app's own Origin when the browser sends no Sec-Fetch-Site", async () => {
    const r = await receive(shareRequest({ text: "From our own page" }, { origin: APP }), owner);
    expect(r.status).toBe(303);
    await discardShare(owner.client as SupabaseClient<Database>, admin, holdIdOf(r));
  });

  it("sends a signed-out phone to sign in, keeping nothing", async () => {
    const r = await receive(shareRequest({ text: "Our menu" }), null);
    expect(r).toEqual({ status: 303, location: "/share/signed-out" });
  });

  it("refuses too much: the declared size, more than ten files, nothing at all", async () => {
    const big = shareRequest(
      { text: "x" },
      { "sec-fetch-site": "none", "content-length": String(40 * 1024 * 1024) },
    );
    expect(await receive(big, owner)).toEqual({
      status: 303,
      location: "/share/problem?reason=too-large",
    });
    const pdf = tinyPdf("A");
    const eleven = Array.from({ length: 11 }, (_, i) => ({
      name: `f${i}.pdf`,
      bytes: tinyPdf(`P${i}`),
      type: "application/pdf",
    }));
    expect(await receive(shareRequest({ files: eleven }), owner)).toEqual({
      status: 303,
      location: "/share/problem?reason=too-many",
    });
    expect(await receive(shareRequest({ title: "just a title" }), owner)).toEqual({
      status: 303,
      location: "/share/problem?reason=empty",
    });
    const overTotal = Array.from({ length: 4 }, (_, i) => ({
      name: `big${i}.pdf`,
      bytes: new Uint8Array(8 * 1024 * 1024).fill(32 + i),
      type: "application/pdf",
    }));
    expect(await receive(shareRequest({ files: overTotal }), owner)).toEqual({
      status: 303,
      location: "/share/problem?reason=too-large",
    });
    expect(pdf.byteLength).toBeGreaterThan(0);
  });
});

describe("a hold and its claim", () => {
  it("holds readable files for their owner only, and lists what wasn't kept", async () => {
    const r = await receive(
      shareRequest({
        title: "Willow Barn brochure",
        text: "Here are our packages",
        url: "https://willow.example.test/packages",
        files: [
          { name: "quote.pdf", bytes: tinyPdf("Quote total 4200"), type: "application/pdf" },
          { name: "page-1.jpg", bytes: await jpeg(600, 800, 200), type: "image/jpeg" },
          {
            name: "notes.exe",
            bytes: new Uint8Array([77, 90, 1, 2, 3]),
            type: "application/octet-stream",
          },
        ],
      }),
      owner,
    );
    const holdId = holdIdOf(r);
    const mine = await owner.client
      .from("share_holds")
      .select("files, skipped, body, title")
      .eq("id", holdId)
      .single();
    expect(mine.error).toBeNull();
    expect((mine.data?.files as unknown[]).length).toBe(2);
    expect(mine.data?.skipped).toEqual([expect.objectContaining({ name: "notes.exe" })]);
    expect(mine.data?.body).toBe("Here are our packages\n\nhttps://willow.example.test/packages");
    expect(mine.data?.title).toBe("Willow Barn brochure");

    const theirs = await stranger.client.from("share_holds").select("id").eq("id", holdId);
    expect(theirs.data).toEqual([]);
    const file = await owner.client.storage.from("share-holds").download(`${owner.id}/${holdId}/0`);
    expect(file.error).not.toBeNull();
    const listed = await owner.client.storage.from("share-holds").list(owner.id);
    expect(listed.data ?? []).toEqual([]);
    const direct = await owner.client.rpc("hold_share", {
      p_id: randomUUID(),
      p_user: owner.id,
      p_title: "",
      p_body: "forged",
      p_files: [],
      p_skipped: [],
    });
    expect(direct.error).not.toBeNull();
    await discardShare(owner.client as SupabaseClient<Database>, admin, holdId);
    expect((await admin.from("share_holds").select("id").eq("id", holdId)).data).toEqual([]);
  });

  it("goes into one wedding the person manages documents in, photos as one document in order", async () => {
    const light = await jpeg(600, 900, 230);
    const dark = await jpeg(900, 600, 30);
    const r = await receive(
      shareRequest({
        text: "Menu photos",
        files: [
          { name: "menu.pdf", bytes: tinyPdf("Menu"), type: "application/pdf" },
          { name: "p1.jpg", bytes: light, type: "image/jpeg" },
          { name: "p2.jpg", bytes: dark, type: "image/jpeg" },
        ],
      }),
      owner,
    );
    const holdId = holdIdOf(r);
    const ownerClient = owner.client as SupabaseClient<Database>;
    const strangerClient = stranger.client as SupabaseClient<Database>;

    // Someone else can't see or claim it; nor can the owner put it into a wedding they're not in.
    const theirs = await claimShare(strangerClient, admin, {
      holdId,
      workspaceId: wedding,
      combinePhotos: true,
      photoOrder: "0,1",
    });
    expect(theirs.ok).toBe(false);
    const strangersWedding = await createWedding(stranger, { name: "Stranger Wedding" });
    const notMine = await claimShare(ownerClient, admin, {
      holdId,
      workspaceId: strangersWedding,
      combinePhotos: true,
      photoOrder: "0,1",
    });
    expect(notMine).toMatchObject({ ok: false, field: "workspaceId" });
    const badOrder = await claimShare(ownerClient, admin, {
      holdId,
      workspaceId: wedding,
      combinePhotos: true,
      photoOrder: "0,0",
    });
    expect(badOrder.ok).toBe(false);

    const done = await claimShare(ownerClient, admin, {
      holdId,
      workspaceId: wedding,
      combinePhotos: true,
      photoOrder: "1,0",
    });
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true, pages: 2 });
    if (!done.ok) return;
    expect(done.itemIds).toHaveLength(3);
    const items = await ownerClient
      .from("intake_items")
      .select("source, subject, documents(title, mime)")
      .in("id", done.itemIds);
    const rows = (items.data ?? []).map((i) => {
      const d = Array.isArray(i.documents) ? i.documents[0] : i.documents;
      return { source: i.source, title: d?.title, mime: d?.mime };
    });
    expect(rows).toEqual(
      expect.arrayContaining([
        { source: "file", title: "menu", mime: "application/pdf" },
        { source: "file", title: "Photos, 2 pages", mime: "application/pdf" },
        { source: "paste", title: "Menu photos", mime: "text/plain" },
      ]),
    );

    // The first page is the dark, wide photo: it was moved up.
    const combined = await admin
      .from("documents")
      .select("storage_key")
      .eq("wedding_id", wedding)
      .eq("title", "Photos, 2 pages")
      .single();
    const pdf = await admin.storage
      .from("wedding-documents")
      .download(combined.data?.storage_key ?? "");
    const { PDFDocument } = await import("pdf-lib");
    const loaded = await PDFDocument.load(new Uint8Array(await pdf.data!.arrayBuffer()));
    const first = loaded.getPage(0).getSize();
    expect(first.width).toBeGreaterThan(first.height);

    // Finished: the files are gone, a replay adds nothing, and it can't go to another wedding.
    const held = await admin
      .from("share_holds")
      .select("finished_at, files_removed_at, items")
      .eq("id", holdId)
      .single();
    expect(held.data?.finished_at).not.toBeNull();
    expect(held.data?.files_removed_at).not.toBeNull();
    expect(held.data?.items).toBe(3);
    const gone = await admin.storage.from("share-holds").download(`${owner.id}/${holdId}/0`);
    expect(gone.error).not.toBeNull();
    const replay = await claimShare(ownerClient, admin, {
      holdId,
      workspaceId: wedding,
      combinePhotos: true,
      photoOrder: "1,0",
    });
    expect(replay.ok).toBe(false);
    const count = await ownerClient
      .from("intake_items")
      .select("id", { count: "exact", head: true })
      .eq("wedding_id", wedding);
    expect(count.count).toBe(3);
  });

  it("pins a hold to the first wedding it was claimed for; a retry there is allowed", async () => {
    const r = await receive(shareRequest({ text: "Pinned" }), owner);
    const holdId = holdIdOf(r);
    const first = await owner.client.rpc("claim_share_hold", {
      p_hold: holdId,
      p_wedding: wedding,
    });
    expect(first.error).toBeNull();
    const again = await owner.client.rpc("claim_share_hold", {
      p_hold: holdId,
      p_wedding: wedding,
    });
    expect(again.error).toBeNull();
    const elsewhere = await owner.client.rpc("claim_share_hold", {
      p_hold: holdId,
      p_wedding: otherWedding,
    });
    expect(elsewhere.error?.code).toBe("55000");
    await discardShare(owner.client as SupabaseClient<Database>, admin, holdId);
  });

  it("refuses an expired hold, and a viewer's claim", async () => {
    const r = await receive(shareRequest({ text: "Late" }), owner);
    const holdId = holdIdOf(r);
    await withSuperuser((db) =>
      db.query(
        "update public.share_holds set expires_at = now() - interval '1 minute' where id = $1",
        [holdId],
      ),
    );
    const late = await owner.client.rpc("claim_share_hold", { p_hold: holdId, p_wedding: wedding });
    expect(late.error?.code).toBe("22023");

    const viewer = await createUser("share-viewer");
    await withSuperuser((db) =>
      db.query(
        "insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')",
        [wedding, viewer.id],
      ),
    );
    const v = await receive(shareRequest({ text: "Viewer" }), viewer);
    const viewerHold = holdIdOf(v);
    const denied = await viewer.client.rpc("claim_share_hold", {
      p_hold: viewerHold,
      p_wedding: wedding,
    });
    expect(denied.error?.code).toBe("42501");
  });

  it("keeps at most five open holds per person", async () => {
    const busy = await createUser("share-busy");
    for (let i = 0; i < 5; i += 1) {
      expect((await receive(shareRequest({ text: `Share ${i}` }), busy)).status).toBe(303);
    }
    expect(await receive(shareRequest({ text: "One more" }), busy)).toEqual({
      status: 303,
      location: "/share/problem?reason=too-many-holds",
    });
  });

  it("a retried upload of the same photos finds the one combined document", async () => {
    const photos = [await jpeg(500, 700, 120), await jpeg(700, 500, 60)];
    const args = {
      workspaceId: otherWedding,
      key: `retry-${randomUUID()}`,
      record: { kind: "later" } as const,
      entries: photos.map((bytes, i) => ({
        name: `page-${i}.jpg`,
        bytes,
        declaredMime: "image/jpeg",
        source: "photo" as const,
      })),
      combinePhotos: true,
    };
    const ownerClient = owner.client as SupabaseClient<Database>;
    const first = await addIntakeFiles(ownerClient, admin, args);
    const second = await addIntakeFiles(ownerClient, admin, args);
    expect(first).toMatchObject({ ok: true, pages: 2 });
    expect(second).toEqual(first);
    const docs = await ownerClient
      .from("documents")
      .select("id", { count: "exact", head: true })
      .eq("wedding_id", otherWedding)
      .eq("title", "Photos, 2 pages");
    expect(docs.count).toBe(1);
  });
});
