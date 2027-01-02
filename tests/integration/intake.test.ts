// INTAKE-1 (ADR-082): "Add from a file or message" and To check. Against the real local stack:
// RLS, tenant-scoped keys, idempotent create, versioned status changes and the documents they keep.
import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

const BUCKET = "wedding-documents";
const PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF");
const TEXT = new TextEncoder().encode("Hi! Our Saturday rate is $9,500 plus 22% service.");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

let owner: TestUser;
let stranger: TestUser;

async function addMember(
  wedding: string,
  role: "partner" | "editor" | "viewer",
  label: string,
  permissions: Record<string, boolean> = {},
) {
  const user = await createUser(label);
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role, permissions) values ($1,$2,$3,$4)",
      [wedding, user.id, role, JSON.stringify(permissions)],
    ),
  );
  return user;
}

beforeAll(async () => {
  owner = await createUser("intake-owner");
  stranger = await createUser("intake-stranger");
});

/** What the server does after validating the bytes: store with the service role, then complete. */
async function complete(w: string, id: string, bytes: Uint8Array, contentType: string) {
  const up = await adminClient()
    .storage.from(BUCKET)
    .upload(`${w}/${id}`, bytes, { contentType, upsert: false });
  if (up.error) throw new Error(up.error.message);
  const done = await adminClient().rpc("complete_document", {
    p_document: id,
    p_checksum: sha(bytes),
    p_bytes: bytes.byteLength,
  });
  if (done.error) throw new Error(done.error.message);
}

async function storedPdf(user: TestUser, w: string) {
  const { data, error } = await user.client.rpc("create_document_intent", {
    p_wedding: w,
    p_kind: "other",
    p_title: "Barn brochure",
    p_mime: "application/pdf",
    p_bytes: PDF.byteLength,
  });
  if (error) throw new Error(error.message);
  await complete(w, data as string, PDF, "application/pdf");
  return data as string;
}

async function storedText(user: TestUser, w: string, key = randomUUID()) {
  const { data, error } = await user.client.rpc("create_intake_text_intent", {
    p_wedding: w,
    p_title: "Re: your date",
    p_bytes: TEXT.byteLength,
    p_idempotency_key: key,
  });
  if (error) throw new Error(error.message);
  await complete(w, data as string, TEXT, "text/plain");
  return data as string;
}

async function venue(user: TestUser, w: string, name = "Willow Barn") {
  const { data, error } = await user.client.rpc("create_candidate", {
    p_wedding: w,
    p_kind: "venue",
    p_category: "venue",
    p_name: name,
  });
  if (error) throw new Error(error.message);
  return data as string;
}

type ItemArgs = {
  source?: string;
  key?: string;
  candidate?: string;
  newKind?: string;
  sender?: string;
  subject?: string;
};
function createItem(user: TestUser, w: string, document: string, a: ItemArgs = {}) {
  return user.client.rpc("create_intake_item", {
    p_wedding: w,
    p_document: document,
    p_source: a.source ?? "file",
    p_idempotency_key: a.key ?? randomUUID(),
    ...(a.candidate && { p_candidate: a.candidate }),
    ...(a.newKind && { p_new_record_kind: a.newKind }),
    ...(a.sender && { p_sender: a.sender }),
    ...(a.subject && { p_subject: a.subject }),
  });
}

async function itemRows(w: string) {
  return withSuperuser(async (db) => {
    const r = await db.query<{
      id: string;
      status: string;
      version: number;
      candidate_id: string | null;
      new_record_kind: string | null;
      sender: string | null;
      subject: string | null;
      status_changed_at: string | null;
    }>(
      "select id, status, version, candidate_id, new_record_kind, sender, subject, status_changed_at from public.intake_items where wedding_id=$1",
      [w],
    );
    return r.rows;
  });
}

describe("create", () => {
  it("makes a To check item for a stored file, linked to its saved venue and audited", async () => {
    const w = await createWedding(owner);
    const doc = await storedPdf(owner, w);
    const c = await venue(owner, w);
    const { data: id, error } = await createItem(owner, w, doc, { candidate: c });
    expect(error).toBeNull();
    const [row] = await itemRows(w);
    expect(row).toMatchObject({ id, status: "to_check", version: 1, candidate_id: c });
    const links = await owner.client
      .from("document_links")
      .select("candidate_id")
      .eq("document_id", doc);
    expect(links.data).toEqual([{ candidate_id: c }]);
    const audit = await withSuperuser((db) =>
      db.query("select action, safe_changes from public.audit_events where entity_id=$1", [id]),
    );
    expect(audit.rows).toEqual([
      { action: "intake_item.created", safe_changes: { source: "file", record: "saved" } },
    ]);
  });

  it("keeps a pasted message's From and Subject on the item and the text in a private document", async () => {
    const w = await createWedding(owner);
    const doc = await storedText(owner, w);
    const { error } = await createItem(owner, w, doc, {
      source: "paste",
      sender: "  Rosa at Willow Barn ",
      subject: "Re: your date",
      newKind: "venue",
    });
    expect(error).toBeNull();
    const [row] = await itemRows(w);
    expect(row).toMatchObject({
      sender: "Rosa at Willow Barn",
      subject: "Re: your date",
      new_record_kind: "venue",
      candidate_id: null,
    });
    const stored = await owner.client.storage.from(BUCKET).download(`${w}/${doc}`);
    expect(await stored.data?.text()).toBe(new TextDecoder().decode(TEXT));
  });

  it("a replayed create makes one item; another key for the same document finds it too", async () => {
    const w = await createWedding(owner);
    const doc = await storedPdf(owner, w);
    const key = randomUUID();
    const first = await createItem(owner, w, doc, { key });
    const replay = await createItem(owner, w, doc, { key });
    const again = await createItem(owner, w, doc);
    expect(first.error).toBeNull();
    expect(replay.data).toBe(first.data);
    expect(again.data).toBe(first.data);
    expect(await itemRows(w)).toHaveLength(1);
    // The same key with a different request is refused, not silently merged.
    const other = await storedPdf(owner, w);
    expect((await createItem(owner, w, other, { key })).error?.code).toBe("23505");
  });

  it("a replayed text intent stores one document", async () => {
    const w = await createWedding(owner);
    const key = randomUUID();
    const args = { p_wedding: w, p_title: "Note", p_bytes: 10, p_idempotency_key: key };
    const a = await owner.client.rpc("create_intake_text_intent", args);
    const b = await owner.client.rpc("create_intake_text_intent", args);
    expect(a.error).toBeNull();
    expect(b.data).toBe(a.data);
  });

  it("refuses mismatched or invalid input", async () => {
    const w = await createWedding(owner);
    const pdf = await storedPdf(owner, w);
    const text = await storedText(owner, w);
    const c = await venue(owner, w);
    // A pasted item needs a text document.
    expect((await createItem(owner, w, pdf, { source: "paste" })).error?.code).toBe("55000");
    // Since INTAKE-2 a text document may be a file item too (an uploaded .txt); see document-texts.test.ts.
    // A photo must be an image.
    expect((await createItem(owner, w, pdf, { source: "photo" })).error?.code).toBe("55000");
    // From and Subject only describe a pasted message.
    expect((await createItem(owner, w, pdf, { sender: "Rosa" })).error?.code).toBe("22023");
    // A saved record and a new one at once.
    expect((await createItem(owner, w, pdf, { candidate: c, newKind: "venue" })).error?.code).toBe(
      "22023",
    );
    expect((await createItem(owner, w, pdf, { newKind: "caterer" })).error?.code).toBe("22023");
    expect((await createItem(owner, w, pdf, { source: "email" })).error?.code).toBe("22023");
    expect(
      (await createItem(owner, w, text, { source: "paste", subject: "x".repeat(201) })).error?.code,
    ).toBe("22023");
    expect(await itemRows(w)).toHaveLength(0);
  });

  it("refuses a removed venue or vendor", async () => {
    const w = await createWedding(owner);
    const doc = await storedPdf(owner, w);
    const c = await venue(owner, w);
    await withSuperuser((db) =>
      db.query("update public.candidates set archived_at = now() where id=$1", [c]),
    );
    expect((await createItem(owner, w, doc, { candidate: c })).error?.code).toBe("22023");
  });

  it("refuses a document that is still pending or archived", async () => {
    const w = await createWedding(owner);
    const pending = await owner.client.rpc("create_document_intent", {
      p_wedding: w,
      p_kind: "other",
      p_title: "Not stored",
      p_mime: "application/pdf",
      p_bytes: 10,
    });
    expect((await createItem(owner, w, pending.data as string)).error?.code).toBe("55000");
    const archived = await storedPdf(owner, w);
    await withSuperuser((db) =>
      db.query("update public.documents set archived_at = now() where id=$1", [archived]),
    );
    expect((await createItem(owner, w, archived)).error?.code).toBe("55000");
  });

  it("text documents come only through the intake intent, up to 200 KB", async () => {
    const w = await createWedding(owner);
    const general = await owner.client.rpc("create_document_intent", {
      p_wedding: w,
      p_kind: "other",
      p_title: "Sneaky",
      p_mime: "text/plain",
      p_bytes: 10,
    });
    expect(general.error?.code).toBe("22023");
    const over = await owner.client.rpc("create_intake_text_intent", {
      p_wedding: w,
      p_title: "Too long",
      p_bytes: 204801,
      p_idempotency_key: randomUUID(),
    });
    expect(over.error?.code).toBe("22023");
  });
});

describe("access", () => {
  it("another wedding's member can't read, create or change items", async () => {
    const w = await createWedding(owner);
    const doc = await storedPdf(owner, w);
    const { data: item } = await createItem(owner, w, doc);
    const read = await stranger.client.from("intake_items").select("id").eq("wedding_id", w);
    expect(read.data).toEqual([]);
    expect((await createItem(stranger, w, doc)).error?.code).toBe("42501");
    const change = await stranger.client.rpc("set_intake_status", {
      p_wedding: w,
      p_item: item,
      p_expected_version: 1,
      p_status: "dismissed",
    });
    expect(change.error?.code).toBe("42501");
    expect((await itemRows(w))[0]?.status).toBe("to_check");
  });

  it("an owner of another wedding can't file this wedding's document or name its venue", async () => {
    const w = await createWedding(owner);
    const doc = await storedPdf(owner, w);
    const c = await venue(owner, w);
    const theirs = await createWedding(stranger);
    const theirDoc = await storedPdf(stranger, theirs);
    // This wedding's document, filed under theirs.
    expect((await createItem(stranger, theirs, doc)).error?.code).toBe("42501");
    // Their own document, pointed at this wedding's venue.
    expect((await createItem(stranger, theirs, theirDoc, { candidate: c })).error?.code).toBe(
      "22023",
    );
    // An item id from this wedding, changed through theirs.
    const { data: item } = await createItem(owner, w, doc);
    const change = await stranger.client.rpc("set_intake_status", {
      p_wedding: theirs,
      p_item: item,
      p_expected_version: 1,
      p_status: "done",
    });
    expect(change.error?.code).toBe("42501");
  });

  it("an editor without the budget grant and a viewer are refused; a partner and a budget editor are not", async () => {
    const w = await createWedding(owner);
    const doc = await storedPdf(owner, w);
    const { data: item } = await createItem(owner, w, doc);
    const editor = await addMember(w, "editor", "intake-editor", { vendors: true });
    const viewer = await addMember(w, "viewer", "intake-viewer");
    for (const user of [editor, viewer]) {
      const read = await user.client.from("intake_items").select("id").eq("wedding_id", w);
      expect(read.data).toEqual([]);
      expect((await createItem(user, w, doc)).error?.code).toBe("42501");
      const text = await user.client.rpc("create_intake_text_intent", {
        p_wedding: w,
        p_title: "Note",
        p_bytes: 10,
        p_idempotency_key: randomUUID(),
      });
      expect(text.error?.code).toBe("42501");
      const change = await user.client.rpc("set_intake_status", {
        p_wedding: w,
        p_item: item,
        p_expected_version: 1,
        p_status: "dismissed",
      });
      expect(change.error?.code).toBe("42501");
    }
    // Same access as documents.
    const partner = await addMember(w, "partner", "intake-partner");
    const budgetEditor = await addMember(w, "editor", "intake-budget-editor", { budget: true });
    for (const user of [partner, budgetEditor]) {
      const read = await user.client.from("intake_items").select("id").eq("wedding_id", w);
      expect(read.data).toEqual([{ id: item }]);
    }
  });
});

describe("status", () => {
  it("dismissing keeps the document available and linked; reopening brings the item back", async () => {
    const w = await createWedding(owner);
    const doc = await storedPdf(owner, w);
    const c = await venue(owner, w);
    const { data: item } = await createItem(owner, w, doc, { candidate: c });
    const dismissed = await owner.client.rpc("set_intake_status", {
      p_wedding: w,
      p_item: item,
      p_expected_version: 1,
      p_status: "dismissed",
    });
    expect(dismissed.data).toBe(2);
    const [row] = await itemRows(w);
    expect(row?.status).toBe("dismissed");
    expect(row?.status_changed_at).not.toBeNull();
    const document = await owner.client
      .from("documents")
      .select("archived_at, scan_status")
      .eq("id", doc)
      .single();
    expect(document.data).toEqual({ archived_at: null, scan_status: "unscanned" });
    const signed = await owner.client.storage.from(BUCKET).createSignedUrl(`${w}/${doc}`, 30);
    expect(signed.error).toBeNull();
    const links = await owner.client.from("document_links").select("id").eq("document_id", doc);
    expect(links.data).toHaveLength(1);

    const reopened = await owner.client.rpc("set_intake_status", {
      p_wedding: w,
      p_item: item,
      p_expected_version: 2,
      p_status: "to_check",
    });
    expect(reopened.data).toBe(3);
    expect((await itemRows(w))[0]).toMatchObject({ status: "to_check", status_changed_at: null });
  });

  it("refuses a stale version, and repeating the current status is harmless", async () => {
    const w = await createWedding(owner);
    const doc = await storedPdf(owner, w);
    const { data: item } = await createItem(owner, w, doc);
    const set = (version: number, status: string) =>
      owner.client.rpc("set_intake_status", {
        p_wedding: w,
        p_item: item,
        p_expected_version: version,
        p_status: status,
      });
    expect((await set(1, "done")).data).toBe(2);
    // Someone else's tab still shows version 1.
    expect((await set(1, "done")).data).toBe(2);
    expect((await set(1, "dismissed")).error?.code).toBe("55000");
    expect((await set(2, "archived")).error?.code).toBe("22023");
    expect((await itemRows(w))[0]).toMatchObject({ status: "done", version: 2 });
  });

  it("removing the venue keeps the item, now undecided", async () => {
    const w = await createWedding(owner);
    const doc = await storedPdf(owner, w);
    const c = await venue(owner, w);
    await createItem(owner, w, doc, { candidate: c });
    await withSuperuser(async (db) => {
      await db.query("delete from public.document_links where candidate_id=$1", [c]);
      await db.query("delete from public.candidates where id=$1", [c]);
    });
    expect((await itemRows(w))[0]).toMatchObject({ status: "to_check", candidate_id: null });
  });
});
