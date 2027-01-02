// INTAKE-4 (ADR-082): Still to ask answers against the real local stack. Versioned saves in one
// transaction, "not charged" kept apart from words and from no answer, access, another wedding, the
// audit (question names only) and answers filled by the review screen's one save.
import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

const BUCKET = "wedding-documents";
const TEXT = new TextEncoder().encode("Deposit 50% at signing. No service charge.");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

let owner: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  owner = await createUser("answers-owner");
  stranger = await createUser("answers-stranger");
});

async function member(w: string, label: string, role: "editor" | "viewer", permissions = {}) {
  const user = await createUser(label);
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role, permissions) values ($1,$2,$3,$4)",
      [w, user.id, role, JSON.stringify(permissions)],
    ),
  );
  return user;
}

async function vendor(user: TestUser, w: string, category = "caterer") {
  const { data, error } = await user.client.rpc("create_candidate", {
    p_wedding: w,
    p_kind: "vendor",
    p_category: category,
    p_name: "Example Catering",
  });
  if (error) throw new Error(error.message);
  return data as string;
}

type Entry = { question: string; status: string | null; answer?: string | null; version: number };
const save = (user: TestUser, w: string, c: string, answers: Entry[] | unknown) =>
  user.client.rpc("save_candidate_answers", {
    p_wedding: w,
    p_candidate: c,
    p_answers: answers as never,
  });

const rows = (c: string) =>
  withSuperuser(async (db) => {
    const r = await db.query(
      "select question, status, answer, version from public.candidate_answers where candidate_id=$1 order by question",
      [c],
    );
    return r.rows as { question: string; status: string; answer: string | null; version: number }[];
  });

describe("save_candidate_answers", () => {
  it("saves words and Not charged, changes and clears them by version", async () => {
    const w = await createWedding(owner);
    const c = await vendor(owner, w);
    const first = await save(owner, w, c, [
      { question: "deposit", status: "answered", answer: "  50% at signing ", version: 0 },
      { question: "service_charge", status: "not_charged", answer: null, version: 0 },
      { question: "tax", status: null, version: 0 },
    ]);
    expect(first.error).toBeNull();
    expect(first.data).toMatchObject({ changed: 2 });
    expect(await rows(c)).toEqual([
      { question: "deposit", status: "answered", answer: "50% at signing", version: 1 },
      { question: "service_charge", status: "not_charged", answer: null, version: 1 },
    ]);

    // The same values change nothing; a new value and a clear bump or remove by version.
    const same = await save(owner, w, c, [
      { question: "deposit", status: "answered", answer: "50% at signing", version: 1 },
    ]);
    expect(same.data).toMatchObject({ changed: 0, versions: { deposit: 1 } });
    const next = await save(owner, w, c, [
      { question: "deposit", status: "not_charged", answer: null, version: 1 },
      { question: "service_charge", status: null, version: 1 },
    ]);
    expect(next.error).toBeNull();
    expect(await rows(c)).toEqual([
      { question: "deposit", status: "not_charged", answer: null, version: 2 },
    ]);
  });

  it("refuses a stale version, and writes nothing when any entry fails", async () => {
    const w = await createWedding(owner);
    const c = await vendor(owner, w);
    await save(owner, w, c, [{ question: "tax", status: "answered", answer: "8%", version: 0 }]);

    const stale = await save(owner, w, c, [
      { question: "deposit", status: "answered", answer: "$500", version: 0 },
      { question: "tax", status: "answered", answer: "9%", version: 0 },
    ]);
    expect(stale.error?.code).toBe("55000");
    const bad = await save(owner, w, c, [
      { question: "deposit", status: "answered", answer: "$500", version: 0 },
      { question: "cancellation", status: "not_charged", answer: null, version: 0 },
    ]);
    expect(bad.error?.code).toBe("22023");
    expect(await rows(c)).toEqual([
      { question: "tax", status: "answered", answer: "8%", version: 1 },
    ]);
  });

  it("keeps Not charged apart from words and from no answer", async () => {
    const w = await createWedding(owner);
    const c = await vendor(owner, w);
    for (const entry of [
      { question: "tax", status: "not_charged", answer: "8%", version: 0 },
      { question: "tax", status: "answered", answer: "   ", version: 0 },
      { question: "tax", status: null, answer: "8%", version: 0 },
      { question: "capacity", status: "answered", answer: "100", version: 0 },
      { question: "tax", status: "answered", answer: "x".repeat(301), version: 0 },
    ]) {
      const r = await save(owner, w, c, [entry]);
      expect(r.error?.code, JSON.stringify(entry)).toBe("22023");
    }
    const dup = await save(owner, w, c, [
      { question: "tax", status: "not_charged", version: 0 },
      { question: "tax", status: null, version: 0 },
    ]);
    expect(dup.error?.code).toBe("22023");
    expect(await rows(c)).toEqual([]);
    // The table holds the same rule.
    await expect(
      withSuperuser((db) =>
        db.query(
          "insert into public.candidate_answers (wedding_id, candidate_id, question, status, answer) values ($1,$2,'tax','not_charged','8%')",
          [w, c],
        ),
      ),
    ).rejects.toThrow();
  });

  it("needs vendors.manage; members can read, others can't; another wedding is refused", async () => {
    const w = await createWedding(owner);
    const c = await vendor(owner, w);
    const viewer = await member(w, "answers-viewer", "viewer");
    const budgetOnly = await member(w, "answers-budget", "editor", { budget: true });
    const vendorsEditor = await member(w, "answers-vendors", "editor", { vendors: true });
    const entry = [{ question: "tax", status: "answered", answer: "8%", version: 0 }];

    expect((await save(viewer, w, c, entry)).error?.code).toBe("42501");
    expect((await save(budgetOnly, w, c, entry)).error?.code).toBe("42501");
    expect((await save(stranger, w, c, entry)).error?.code).toBe("42501");
    expect((await save(vendorsEditor, w, c, entry)).error).toBeNull();

    const read = await viewer.client
      .from("candidate_answers")
      .select("question")
      .eq("candidate_id", c);
    expect(read.data).toEqual([{ question: "tax" }]);
    const hidden = await stranger.client
      .from("candidate_answers")
      .select("question")
      .eq("candidate_id", c);
    expect(hidden.data).toEqual([]);
    const direct = await owner.client
      .from("candidate_answers")
      .insert({ wedding_id: w, candidate_id: c, question: "deposit", status: "not_charged" });
    expect(direct.error).not.toBeNull();

    // Another wedding's record, through this wedding, and that wedding's own id without membership.
    const other = await createWedding(stranger);
    const theirs = await vendor(stranger, other);
    expect((await save(owner, w, theirs, entry)).error?.code).toBe("42501");
    expect((await save(owner, other, theirs, entry)).error?.code).toBe("42501");
    expect(await rows(theirs)).toEqual([]);
  });

  it("audits the question names, never the words", async () => {
    const w = await createWedding(owner);
    const c = await vendor(owner, w);
    await save(owner, w, c, [
      { question: "deposit", status: "answered", answer: "Secret 1234", version: 0 },
    ]);
    await save(owner, w, c, [{ question: "deposit", status: null, version: 1 }]);
    const audit = await withSuperuser(async (db) => {
      const r = await db.query(
        "select safe_changes from public.audit_events where entity_id=$1 and action='candidate.answers_saved' order by occurred_at",
        [c],
      );
      return r.rows.map((x) => x.safe_changes);
    });
    expect(audit).toEqual([
      { saved: ["deposit"], cleared: [] },
      { saved: [], cleared: ["deposit"] },
    ]);
    expect(JSON.stringify(audit)).not.toContain("Secret");
  });
});

// ---------------------------------------------------------------- through the review screen's save

async function item(user: TestUser, w: string, candidate: string) {
  const intent = await user.client.rpc("create_intake_text_intent", {
    p_wedding: w,
    p_title: "Reply",
    p_bytes: TEXT.byteLength,
    p_idempotency_key: randomUUID(),
  });
  if (intent.error) throw new Error(intent.error.message);
  const doc = intent.data as string;
  const up = await adminClient()
    .storage.from(BUCKET)
    .upload(`${w}/${doc}`, TEXT, { contentType: "text/plain", upsert: false });
  if (up.error) throw new Error(up.error.message);
  const done = await adminClient().rpc("complete_document", {
    p_document: doc,
    p_checksum: sha(TEXT),
    p_bytes: TEXT.byteLength,
  });
  if (done.error) throw new Error(done.error.message);
  const created = await user.client.rpc("create_intake_item", {
    p_wedding: w,
    p_document: doc,
    p_source: "paste",
    p_idempotency_key: randomUUID(),
    p_candidate: candidate,
  });
  if (created.error) throw new Error(created.error.message);
  return created.data as string;
}

async function recordVersion(c: string) {
  return withSuperuser(async (db) => {
    const r = await db.query("select version from public.candidates where id=$1", [c]);
    return r.rows[0].version as number;
  });
}

const review = (c: string, answers: unknown[], over: Record<string, unknown> = {}) => ({
  type: "other",
  record: { mode: "saved", id: c },
  facts: {},
  spaces: [],
  inclusions: [],
  quotes: [],
  answers,
  ...over,
});

describe("apply_intake_review with answers", () => {
  it("fills answers in the same save, audited by question", async () => {
    const w = await createWedding(owner);
    const c = await vendor(owner, w);
    const itemId = await item(owner, w, c);
    const { error } = await owner.client.rpc("apply_intake_review", {
      p_wedding: w,
      p_item: itemId,
      p_expected_item_version: 1,
      p_idempotency_key: randomUUID(),
      p_review: review(c, [
        { question: "deposit", status: "answered", answer: "50% at signing" },
        { question: "service_charge", status: "not_charged", answer: null },
      ]) as never,
      p_expected_record_version: await recordVersion(c),
    });
    expect(error).toBeNull();
    expect(await rows(c)).toEqual([
      { question: "deposit", status: "answered", answer: "50% at signing", version: 1 },
      { question: "service_charge", status: "not_charged", answer: null, version: 1 },
    ]);
    const audit = await withSuperuser(async (db) => {
      const r = await db.query(
        "select safe_changes from public.audit_events where entity_id=$1 and action='intake_item.applied'",
        [itemId],
      );
      return r.rows[0].safe_changes;
    });
    expect(audit.answers).toEqual(["deposit", "service_charge"]);
  });

  it("refuses the whole save when an answer was saved meanwhile", async () => {
    const w = await createWedding(owner);
    const c = await vendor(owner, w);
    const itemId = await item(owner, w, c);
    const version = await recordVersion(c);
    await save(owner, w, c, [{ question: "deposit", status: "not_charged", version: 0 }]);
    const { error } = await owner.client.rpc("apply_intake_review", {
      p_wedding: w,
      p_item: itemId,
      p_expected_item_version: 1,
      p_idempotency_key: randomUUID(),
      p_review: review(c, [
        { question: "tax", status: "answered", answer: "8%" },
        { question: "deposit", status: "answered", answer: "$500" },
      ]) as never,
      p_expected_record_version: version,
    });
    expect(error?.code).toBe("55000");
    expect(await rows(c)).toEqual([
      { question: "deposit", status: "not_charged", answer: null, version: 1 },
    ]);
    const status = await withSuperuser(async (db) => {
      const r = await db.query("select status from public.intake_items where id=$1", [itemId]);
      return r.rows[0].status;
    });
    expect(status).toBe("to_check");
  });

  it("refuses answers without a record, or carrying their own version", async () => {
    const w = await createWedding(owner);
    const c = await vendor(owner, w);
    const itemId = await item(owner, w, c);
    const none = await owner.client.rpc("apply_intake_review", {
      p_wedding: w,
      p_item: itemId,
      p_expected_item_version: 1,
      p_idempotency_key: randomUUID(),
      p_review: review(c, [{ question: "tax", status: "answered", answer: "8%" }], {
        record: { mode: "none" },
      }) as never,
    });
    expect(none.error?.code).toBe("22023");
    const versioned = await owner.client.rpc("apply_intake_review", {
      p_wedding: w,
      p_item: itemId,
      p_expected_item_version: 1,
      p_idempotency_key: randomUUID(),
      p_review: review(c, [
        { question: "tax", status: "answered", answer: "8%", version: 3 },
      ]) as never,
      p_expected_record_version: await recordVersion(c),
    });
    expect(versioned.error?.code).toBe("22023");
    expect(await rows(c)).toEqual([]);
  });
});
