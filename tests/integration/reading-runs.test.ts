// INTAKE-6 (ADR-082): reading in the app, against the real local stack. The owner's switch, runs
// written only by the server, the caps under one lock, who can see runs, another wedding, and a
// stale record version when saving a prefilled review.
import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

const BUCKET = "wedding-documents";
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

let owner: TestUser;
let stranger: TestUser;
beforeAll(async () => {
  owner = await createUser("reading-owner");
  stranger = await createUser("reading-stranger");
});

async function member(
  w: string,
  label: string,
  role: "partner" | "editor" | "viewer",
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

async function item(user: TestUser, w: string, text = `Quote ${randomUUID()}`) {
  const bytes = new TextEncoder().encode(text);
  const intent = await user.client.rpc("create_intake_text_intent", {
    p_wedding: w,
    p_title: "A quote",
    p_bytes: bytes.byteLength,
    p_idempotency_key: randomUUID(),
  });
  if (intent.error) throw new Error(intent.error.message);
  const doc = intent.data as string;
  const up = await adminClient()
    .storage.from(BUCKET)
    .upload(`${w}/${doc}`, bytes, { contentType: "text/plain" });
  if (up.error) throw new Error(up.error.message);
  const done = await adminClient().rpc("complete_document", {
    p_document: doc,
    p_checksum: sha(bytes),
    p_bytes: bytes.byteLength,
  });
  if (done.error) throw new Error(done.error.message);
  const created = await user.client.rpc("create_intake_item", {
    p_wedding: w,
    p_document: doc,
    p_source: "paste",
    p_idempotency_key: randomUUID(),
  });
  if (created.error) throw new Error(created.error.message);
  return created.data as string;
}

const begin = (
  w: string,
  itemId: string,
  userId: string,
  over: { files?: number; micros?: number } = {},
) =>
  adminClient().rpc("begin_extraction_run", {
    p_wedding: w,
    p_item: itemId,
    p_user: userId,
    p_provider: "fixture",
    p_model: "fixture",
    p_effort: "medium",
    p_prompt_version: "1",
    p_schema_version: "1",
    p_record_ids: [],
    p_files_per_wedding_day: over.files ?? 30,
    p_daily_limit_micros: over.micros ?? 1_000_000_000_000,
  });

const turnOn = async (w: string) => {
  const r = await owner.client.rpc("set_reading_enabled", { p_wedding: w, p_enabled: true });
  if (r.error) throw new Error(r.error.message);
};

describe("the owner's switch", () => {
  it("is off until an owner turns it on; partners, editors, viewers and strangers can't", async () => {
    const w = await createWedding(owner);
    const partner = await member(w, "reading-partner", "partner");
    const editor = await member(w, "reading-editor", "editor", { budget: true, vendors: true });
    const viewer = await member(w, "reading-viewer", "viewer");
    const it0 = await item(owner, w);
    expect((await begin(w, it0, owner.id)).data).toEqual({ status: "off" });

    for (const u of [partner, editor, viewer, stranger]) {
      const r = await u.client.rpc("set_reading_enabled", { p_wedding: w, p_enabled: true });
      expect(r.error?.code, u.email).toBe("42501");
    }
    await turnOn(w);
    const seen = await viewer.client.from("wedding_reading").select("enabled").eq("wedding_id", w);
    expect(seen.data).toEqual([{ enabled: true }]);
    expect(
      (await stranger.client.from("wedding_reading").select("enabled").eq("wedding_id", w)).data,
    ).toEqual([]);
    // Direct writes are refused: only the function changes it.
    const direct = await owner.client
      .from("wedding_reading")
      .update({ enabled: false })
      .eq("wedding_id", w)
      .select();
    expect(direct.data ?? []).toEqual([]);
    const audit = await withSuperuser(async (db) => {
      const r = await db.query(
        "select safe_changes from public.audit_events where wedding_id=$1 and action='wedding.reading_set'",
        [w],
      );
      return r.rows.map((x) => x.safe_changes);
    });
    expect(audit).toEqual([{ enabled: true }]);
  });
});

describe("runs", () => {
  it("are started and finished only by the server", async () => {
    const w = await createWedding(owner);
    await turnOn(w);
    const itemId = await item(owner, w);
    const direct = await owner.client.rpc("begin_extraction_run", {
      p_wedding: w,
      p_item: itemId,
      p_user: owner.id,
      p_provider: "fixture",
      p_model: "fixture",
      p_effort: "medium",
      p_prompt_version: "1",
      p_schema_version: "1",
      p_record_ids: [],
      p_files_per_wedding_day: 1000,
      p_daily_limit_micros: 1000,
    });
    expect(direct.error).not.toBeNull();
    const started = await begin(w, itemId, owner.id);
    expect(started.data).toMatchObject({ status: "started" });
    const run = (started.data as { run: string }).run;
    const finishDirect = await owner.client.rpc("finish_extraction_run", {
      p_run: run,
      p_result: { outcome: "succeeded" } as never,
    });
    expect(finishDirect.error).not.toBeNull();
    const inserted = await owner.client.from("extraction_runs").insert({ wedding_id: w } as never);
    expect(inserted.error).not.toBeNull();

    const finished = await adminClient().rpc("finish_extraction_run", {
      p_run: run,
      p_result: {
        outcome: "succeeded",
        answer: { documentType: { value: "quote" } },
        evidence: [],
        estimatedCostMicros: 12_000,
        inputTokens: 100,
        outputTokens: 50,
        ms: 900,
      } as never,
    });
    expect(finished.data).toBe(true);
    // A run is finished once: a late second result changes nothing.
    const again = await adminClient().rpc("finish_extraction_run", {
      p_run: run,
      p_result: { outcome: "failed" } as never,
    });
    expect(again.data).toBe(false);
    const row = await withSuperuser(async (db) => {
      const r = await db.query(
        "select status, outcome, input_tokens, estimated_cost_micros::int as cost from public.extraction_runs where id=$1",
        [run],
      );
      return r.rows[0];
    });
    expect(row).toEqual({ status: "ready", outcome: "succeeded", input_tokens: 100, cost: 12000 });
  });

  it("refuses a user who isn't a member and an item from another wedding", async () => {
    const w = await createWedding(owner);
    await turnOn(w);
    const itemId = await item(owner, w);
    expect((await begin(w, itemId, stranger.id)).error?.code).toBe("42501");
    const other = await createWedding(stranger);
    const theirs = await item(stranger, other);
    expect((await begin(w, theirs, owner.id)).error?.code).toBe("42501");
  });

  it("are read with documents access only, and never by another wedding", async () => {
    const w = await createWedding(owner);
    await turnOn(w);
    const itemId = await item(owner, w);
    await begin(w, itemId, owner.id);
    const budget = await member(w, "reading-budget", "editor", { budget: true });
    const vendorsOnly = await member(w, "reading-vendors", "editor", { vendors: true });
    const viewer = await member(w, "reading-viewer2", "viewer");
    const count = async (u: TestUser) =>
      (await u.client.from("extraction_runs").select("id").eq("wedding_id", w)).data?.length ?? 0;
    expect(await count(owner)).toBe(1);
    expect(await count(budget)).toBe(1);
    expect(await count(vendorsOnly)).toBe(0);
    expect(await count(viewer)).toBe(0);
    expect(await count(stranger)).toBe(0);
    expect((await owner.client.from("ai_usage").select("files")).data ?? []).toEqual([]);
  });
});

describe("caps", () => {
  it("stop at the files per wedding per day, and at the day's spending", async () => {
    const w = await createWedding(owner);
    await turnOn(w);
    const a = await item(owner, w);
    const b = await item(owner, w);
    const c = await item(owner, w);
    expect((await begin(w, a, owner.id, { files: 2 })).data).toMatchObject({ status: "started" });
    expect((await begin(w, b, owner.id, { files: 2 })).data).toMatchObject({ status: "started" });
    expect((await begin(w, c, owner.id, { files: 2 })).data).toEqual({
      status: "limit_reached",
      limit: "wedding",
    });

    const spent = await withSuperuser(async (db) => {
      const r = await db.query(
        "select coalesce(sum(estimated_cost_micros),0)::bigint as s from public.ai_usage where usage_date = (now() at time zone 'utc')::date",
      );
      return Number(r.rows[0].s);
    });
    expect((await begin(w, c, owner.id, { micros: spent })).data).toEqual({
      status: "limit_reached",
      limit: "daily",
    });
    const runs = await withSuperuser(
      async (db) =>
        (
          await db.query(
            "select count(*)::int as n from public.extraction_runs where wedding_id=$1",
            [w],
          )
        ).rows[0].n,
    );
    expect(runs).toBe(2);
  });

  it("lets only one of two readings started together pass a limit that fits one", async () => {
    const w = await createWedding(owner);
    await turnOn(w);
    const a = await item(owner, w);
    const b = await item(owner, w);
    const [r1, r2] = await Promise.all([
      begin(w, a, owner.id, { files: 1 }),
      begin(w, b, owner.id, { files: 1 }),
    ]);
    const statuses = [r1.data, r2.data].map((d) => (d as { status: string }).status).sort();
    expect(statuses).toEqual(["limit_reached", "started"]);
  });
});

describe("saving a prefilled review", () => {
  it("is still refused when the record changed after it was read", async () => {
    const w = await createWedding(owner);
    const { data: candidate } = await owner.client.rpc("create_candidate", {
      p_wedding: w,
      p_kind: "venue",
      p_category: "venue",
      p_name: "Harbour Hall Example",
    });
    const itemId = await item(owner, w);
    const version = await withSuperuser(
      async (db) =>
        (await db.query("select version from public.candidates where id=$1", [candidate])).rows[0]
          .version as number,
    );
    // Someone changes the record meanwhile.
    const changed = await owner.client.rpc("update_candidate_profile", {
      p_wedding: w,
      p_candidate: candidate,
      p_expected_version: version,
      p_general_email: "events@harbour-hall.example",
    } as never);
    expect(changed.error).toBeNull();
    const r = await owner.client.rpc("apply_intake_review", {
      p_wedding: w,
      p_item: itemId,
      p_expected_item_version: 1,
      p_idempotency_key: randomUUID(),
      p_review: {
        type: "brochure",
        record: { mode: "saved", id: candidate },
        facts: { seated_capacity: { value: 180, mode: "fill" } },
        spaces: [],
        inclusions: [],
        quotes: [],
      } as never,
      p_expected_record_version: version,
    });
    expect(r.error?.code).toBe("55000");
  });
});
