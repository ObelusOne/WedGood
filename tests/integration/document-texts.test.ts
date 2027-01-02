// INTAKE-2 (ADR-082): document_texts and the intake-only upload intent, against the real stack.
// Text has the document's access, only the server writes it, and only for the stored checksum.
import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

const BUCKET = "wedding-documents";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const BYTES = new TextEncoder().encode("Item,Amount\nVenue hire,9500\n");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

let owner: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  owner = await createUser("texts-owner");
  stranger = await createUser("texts-stranger");
});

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

function fileIntent(user: TestUser, w: string, mime = "text/csv", key = randomUUID()) {
  return user.client.rpc("create_intake_file_intent", {
    p_wedding: w,
    p_title: "Quote",
    p_mime: mime,
    p_bytes: BYTES.byteLength,
    p_idempotency_key: key,
    p_original_name: "quote.csv",
  });
}

/** A stored CSV document, as the server leaves it after checking and uploading the bytes. */
async function storedCsv(user: TestUser, w: string) {
  const { data, error } = await fileIntent(user, w);
  if (error) throw new Error(error.message);
  const id = data as string;
  const up = await adminClient()
    .storage.from(BUCKET)
    .upload(`${w}/${id}`, BYTES, { contentType: "text/csv", upsert: false });
  if (up.error) throw new Error(up.error.message);
  const done = await adminClient().rpc("complete_document", {
    p_document: id,
    p_checksum: sha(BYTES),
    p_bytes: BYTES.byteLength,
  });
  if (done.error) throw new Error(done.error.message);
  return id;
}

const SHEET = {
  kind: "sheet",
  label: "Sheet",
  body: "Item\tAmount\nVenue hire\t9500",
  cells: [
    [
      { r: "A1", v: "Item" },
      { r: "B1", v: "Amount" },
    ],
    [
      { r: "A2", v: "Venue hire" },
      { r: "B2", v: "9500" },
    ],
  ],
};

function save(document: string, parts: unknown, checksum = sha(BYTES), client = adminClient()) {
  return client.rpc("save_document_texts", {
    p_document: document,
    p_checksum: checksum,
    p_reader: "csv",
    p_reader_version: "1",
    p_parts: parts,
  });
}

async function texts(user: TestUser, document: string) {
  const { data, error } = await user.client
    .from("document_texts")
    .select(
      "position, kind, label, body, cells, image_only, truncated, reader, reader_version, source_checksum",
    )
    .eq("document_id", document)
    .order("position");
  if (error) throw new Error(error.message);
  return data;
}

describe("saving text", () => {
  it("the server saves ordered parts with the reader, its version and the checksum", async () => {
    const w = await createWedding(owner);
    const doc = await storedCsv(owner, w);
    const { data, error } = await save(doc, [
      { kind: "field", label: "From", body: "Rosa" },
      SHEET,
      { kind: "page", label: "Page 2", body: "", image_only: true, truncated: true },
    ]);
    expect(error).toBeNull();
    expect(data).toBe(3);
    const rows = await texts(owner, doc);
    expect(rows.map((r) => [r.position, r.kind, r.label, r.image_only, r.truncated])).toEqual([
      [1, "field", "From", false, false],
      [2, "sheet", "Sheet", false, false],
      [3, "page", "Page 2", true, true],
    ]);
    expect(rows[1]?.cells).toEqual(SHEET.cells);
    expect(rows.every((r) => r.reader === "csv" && r.reader_version === "1")).toBe(true);
    expect(rows.every((r) => r.source_checksum === sha(BYTES))).toBe(true);
    const audit = await withSuperuser((db) =>
      db.query(
        "select safe_changes from public.audit_events where entity_id=$1 and action='document.text_read'",
        [doc],
      ),
    );
    expect(audit.rows).toEqual([
      { safe_changes: { reader: "csv", reader_version: "1", parts: 3 } },
    ]);
  });

  it("saving again replaces the earlier reading in one go", async () => {
    const w = await createWedding(owner);
    const doc = await storedCsv(owner, w);
    await save(doc, [SHEET, { kind: "paragraph", label: "Part 2", body: "old" }]);
    await save(doc, [{ ...SHEET, body: "new" }]);
    expect((await texts(owner, doc)).map((r) => [r.position, r.body])).toEqual([[1, "new"]]);
    // A refused save leaves the earlier reading as it was.
    expect(
      (await save(doc, [SHEET, { kind: "poem", label: "x", body: "x" }])).error,
    ).not.toBeNull();
    expect((await texts(owner, doc)).map((r) => r.body)).toEqual(["new"]);
  });

  it("is refused for another file's checksum, a pending or archived document, or a member", async () => {
    const w = await createWedding(owner);
    const doc = await storedCsv(owner, w);
    expect((await save(doc, [SHEET], sha(new Uint8Array([1])))).error?.code).toBe("55000");
    const pending = (await fileIntent(owner, w)).data as string;
    expect((await save(pending, [SHEET])).error?.code).toBe("55000");
    // Members, even the owner, can't write text: only the server can.
    expect((await save(doc, [SHEET], sha(BYTES), owner.client)).error?.code).toBe("42501");
    await withSuperuser((db) =>
      db.query("update public.documents set archived_at = now() where id=$1", [doc]),
    );
    expect((await save(doc, [SHEET])).error?.code).toBe("55000");
  });

  it("the table refuses bad parts: kinds, sizes, cells on a paragraph, none or too many", async () => {
    const w = await createWedding(owner);
    const doc = await storedCsv(owner, w);
    const code = async (parts: unknown) => (await save(doc, parts)).error?.code;
    expect(await code([])).toBe("22023");
    expect(await code({ kind: "sheet" })).toBe("22023");
    expect(await code([{ kind: "sheet", label: "x" }])).toBe("22023");
    expect(await code([{ kind: "paragraph", label: "x", body: "x", cells: [] }])).toBe("23514");
    expect(await code([{ kind: "page", label: "x", body: "x".repeat(60001) }])).toBe("23514");
    expect(await code([{ kind: "page", label: "", body: "x" }])).toBe("23514");
    const many = Array.from({ length: 2001 }, (_, i) => ({
      kind: "page",
      label: `Page ${i}`,
      body: "",
    }));
    expect(await code(many)).toBe("22023");
    expect(await texts(owner, doc)).toEqual([]);
  });

  it("goes with its document", async () => {
    const w = await createWedding(owner);
    const doc = await storedCsv(owner, w);
    await save(doc, [SHEET]);
    await withSuperuser((db) => db.query("delete from public.documents where id=$1", [doc]));
    const left = await withSuperuser((db) =>
      db.query("select count(*)::int as n from public.document_texts where document_id=$1", [doc]),
    );
    expect(left.rows[0]).toEqual({ n: 0 });
  });
});

describe("reading text", () => {
  it("has the document's access: owner, partner and a budget editor; not another wedding, an editor without the grant or a viewer", async () => {
    const w = await createWedding(owner);
    const doc = await storedCsv(owner, w);
    await save(doc, [SHEET]);
    const partner = await addMember(w, "partner", "texts-partner");
    const budgetEditor = await addMember(w, "editor", "texts-budget", { budget: true });
    const editor = await addMember(w, "editor", "texts-editor", { vendors: true, guests: true });
    const viewer = await addMember(w, "viewer", "texts-viewer");
    for (const user of [owner, partner, budgetEditor]) {
      expect(await texts(user, doc)).toHaveLength(1);
    }
    for (const user of [editor, viewer, stranger]) {
      expect(await texts(user, doc)).toEqual([]);
    }
  });
});

describe("the intake file intent", () => {
  it("accepts Word, Excel, CSV and text for intake, and only those", async () => {
    const w = await createWedding(owner);
    expect((await fileIntent(owner, w, DOCX)).error).toBeNull();
    expect((await fileIntent(owner, w, "text/plain")).error).toBeNull();
    expect((await fileIntent(owner, w, "application/pdf")).error?.code).toBe("22023");
    expect((await fileIntent(owner, w, "text/html")).error?.code).toBe("22023");
    // Ordinary uploads are unchanged: still PDF and images only.
    const general = await owner.client.rpc("create_document_intent", {
      p_wedding: w,
      p_kind: "other",
      p_title: "Menu",
      p_mime: DOCX,
      p_bytes: 10,
    });
    expect(general.error?.code).toBe("22023");
  });

  it("is idempotent per key and refused to members who can't manage documents", async () => {
    const w = await createWedding(owner);
    const key = randomUUID();
    const a = await fileIntent(owner, w, "text/csv", key);
    const b = await fileIntent(owner, w, "text/csv", key);
    expect(b.data).toBe(a.data);
    const editor = await addMember(w, "editor", "texts-intent-editor", { vendors: true });
    const viewer = await addMember(w, "viewer", "texts-intent-viewer");
    expect((await fileIntent(editor, w)).error?.code).toBe("42501");
    expect((await fileIntent(viewer, w)).error?.code).toBe("42501");
    expect((await fileIntent(stranger, w)).error?.code).toBe("42501");
  });

  it("an uploaded text file can be a To check file item", async () => {
    const w = await createWedding(owner);
    const doc = await storedCsv(owner, w);
    const { error } = await owner.client.rpc("create_intake_item", {
      p_wedding: w,
      p_document: doc,
      p_source: "file",
      p_idempotency_key: randomUUID(),
    });
    expect(error).toBeNull();
    // It is still not a pasted message: that needs text/plain from the paste intent.
    const csvAsPaste = await owner.client.rpc("create_intake_item", {
      p_wedding: w,
      p_document: await storedCsv(owner, w),
      p_source: "paste",
      p_idempotency_key: randomUUID(),
    });
    expect(csvAsPaste.error?.code).toBe("55000");
  });
});
