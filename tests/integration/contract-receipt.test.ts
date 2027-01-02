// INTAKE-7 (ADR-082): contracts and receipts against the real local stack. A reading, however
// confident and whatever the file says about itself, books nothing, signs nothing and pays
// nothing: the review only keeps the file and a short answer, and the existing booking and payment
// commands still need their own confirmation. The handover's lookup is scoped to this wedding and
// this file.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

const BUCKET = "wedding-documents";
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const RECORDINGS = join(process.cwd(), "tests", "fixtures", "intake", "recordings");
const recorded = (name: string) =>
  (JSON.parse(readFileSync(join(RECORDINGS, `${name}.json`), "utf8")) as { output: unknown })
    .output;

let owner: TestUser;
let stranger: TestUser;
beforeAll(async () => {
  owner = await createUser("contract-owner");
  stranger = await createUser("contract-stranger");
});

async function item(user: TestUser, w: string, candidate: string) {
  const bytes = new TextEncoder().encode(`Contract ${randomUUID()}`);
  const intent = await user.client.rpc("create_intake_text_intent", {
    p_wedding: w,
    p_title: "Agreement",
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
    p_candidate: candidate,
  });
  if (created.error) throw new Error(created.error.message);
  return { id: created.data as string, doc };
}

async function venue(user: TestUser, w: string) {
  const { data, error } = await user.client.rpc("create_candidate", {
    p_wedding: w,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Harbour Hall Example",
  });
  if (error) throw new Error(error.message);
  return data as string;
}

/** A finished reading of the item, written as the server writes it (service role only). */
async function readAs(w: string, itemId: string, answer: unknown) {
  const on = await owner.client.rpc("set_reading_enabled", { p_wedding: w, p_enabled: true });
  if (on.error) throw new Error(on.error.message);
  const begun = await adminClient().rpc("begin_extraction_run", {
    p_wedding: w,
    p_item: itemId,
    p_user: owner.id,
    p_provider: "fixture",
    p_model: "fixture",
    p_effort: "medium",
    p_prompt_version: "1",
    p_schema_version: "1",
    p_record_ids: [],
    p_files_per_wedding_day: 30,
    p_daily_limit_micros: 1_000_000_000_000,
  });
  if (begun.error) throw new Error(begun.error.message);
  const run = (begun.data as { run: string }).run;
  const finished = await adminClient().rpc("finish_extraction_run", {
    p_run: run,
    p_result: { outcome: "succeeded", answer, evidence: [] } as never,
  });
  if (finished.error) throw new Error(finished.error.message);
  return run;
}

async function counts(w: string, candidate: string) {
  return withSuperuser(async (db) => {
    const r = await db.query(
      `select (select count(*)::int from public.commitments where wedding_id=$1) as commitments,
              (select count(*)::int from public.payments where wedding_id=$1) as payments,
              (select count(*)::int from public.payment_installments where wedding_id=$1) as installments,
              (select stage from public.candidates where id=$2) as stage`,
      [w, candidate],
    );
    return r.rows[0] as {
      commitments: number;
      payments: number;
      installments: number;
      stage: string;
    };
  });
}

const bookArgs = (w: string, c: string, confirmed: boolean) => ({
  p_wedding: w,
  p_candidate: c,
  p_expected_candidate_version: 1,
  p_title: "Harbour Hall Example",
  p_amount_minor: 1_200_000,
  p_allocations: [],
  p_installments: [
    { dueOn: "2027-03-01", amountMinor: 400_000 },
    { dueOn: "2027-08-12", amountMinor: 450_000 },
  ],
  p_confirmed: confirmed,
  p_idempotency_key: randomUUID(),
  p_new_cost: { categoryName: "Venue", name: "Harbour Hall Example" },
});

describe("a contract", () => {
  it("a signed, confident reading and the review's save book nothing and pay nothing", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const { id } = await item(owner, w, c);
    const answer = recorded("venue-contract") as { from: { recordRef: string | null } };
    answer.from.recordRef = null; // no records were sent with this run
    await readAs(w, id, answer);
    expect(await counts(w, c)).toEqual({
      commitments: 0,
      payments: 0,
      installments: 0,
      stage: "saved",
    });

    // The review keeps the file and the cancellation answer; that is all it can write.
    const saved = await owner.client.rpc("apply_intake_review", {
      p_wedding: w,
      p_item: id,
      p_expected_item_version: 1,
      p_expected_record_version: 1,
      p_idempotency_key: randomUUID(),
      p_review: {
        type: "contract",
        record: { mode: "saved", id: c },
        answers: [
          { question: "cancellation", status: "answered", answer: "Deposit non-refundable." },
        ],
      } as never,
    });
    expect(saved.error).toBeNull();
    expect(saved.data).toMatchObject({ type: "contract", candidateId: c, commitmentId: null });
    expect(await counts(w, c)).toMatchObject({ commitments: 0, payments: 0, stage: "saved" });
    // Nothing in a review can carry a booking, a payment or a signature.
    for (const extra of [
      { booking: { amountMinor: 1 } },
      { payment: { amountMinor: 1 } },
      { signed: true },
    ]) {
      const r = await owner.client.rpc("apply_intake_review", {
        p_wedding: w,
        p_item: (await item(owner, w, c)).id,
        p_expected_item_version: 1,
        p_expected_record_version: 2,
        p_idempotency_key: randomUUID(),
        p_review: { type: "contract", record: { mode: "saved", id: c }, ...extra } as never,
      });
      const after = await counts(w, c);
      expect(after.commitments, JSON.stringify(extra)).toBe(0);
      expect(after.payments).toBe(0);
      expect(r.data === null || (r.data as { commitmentId: unknown }).commitmentId === null).toBe(
        true,
      );
    }
  });

  it("the booking with the contract's figures still needs the couple's confirmation", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const unconfirmed = await owner.client.rpc("book_commitment", bookArgs(w, c, false));
    expect(unconfirmed.error?.code).toBe("22023");
    expect(await counts(w, c)).toMatchObject({ commitments: 0, installments: 0, stage: "saved" });

    const confirmed = await owner.client.rpc("book_commitment", bookArgs(w, c, true));
    expect(confirmed.error).toBeNull();
    // Due money is a plan, not a payment: the schedule has rows, nothing is paid.
    expect(await counts(w, c)).toEqual({
      commitments: 1,
      payments: 0,
      installments: 2,
      stage: "booked",
    });
  });
});

describe("a receipt", () => {
  it("a reading and the review's save record no payment; the payment is its own command", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const booked = await owner.client.rpc("book_commitment", bookArgs(w, c, true));
    if (booked.error) throw new Error(booked.error.message);
    const commitment = booked.data as string;
    const { id } = await item(owner, w, c);
    const answer = recorded("deposit-receipt") as { from: { recordRef: string | null } };
    answer.from.recordRef = null;
    await readAs(w, id, answer);

    const saved = await owner.client.rpc("apply_intake_review", {
      p_wedding: w,
      p_item: id,
      p_expected_item_version: 1,
      p_expected_record_version: 2,
      p_idempotency_key: randomUUID(),
      p_review: { type: "receipt", record: { mode: "saved", id: c } } as never,
    });
    expect(saved.error).toBeNull();
    expect(await counts(w, c)).toMatchObject({ commitments: 1, payments: 0 });

    const paid = await owner.client.rpc("record_payment", {
      p_wedding: w,
      p_commitment: commitment,
      p_kind: "charge",
      p_amount_minor: 250_000,
      p_paid_on: "2026-12-20",
      p_method: "Visa ending 4242",
      p_idempotency_key: randomUUID(),
    });
    expect(paid.error).toBeNull();
    expect(await counts(w, c)).toMatchObject({ payments: 1 });
  });
});

describe("the handover's lookup", () => {
  it("finds a reading only in its own wedding, for its own file, when ready", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const first = await item(owner, w, c);
    const second = await item(owner, w, c);
    const run = await readAs(w, first.id, recorded("florist-contract"));
    const lookup = (user: TestUser, doc: string) =>
      user.client
        .from("extraction_runs")
        .select("id")
        .eq("wedding_id", w)
        .eq("id", run)
        .eq("document_id", doc)
        .eq("status", "ready");
    expect((await lookup(owner, first.doc)).data).toEqual([{ id: run }]);
    // The same reading named with another file finds nothing.
    expect((await lookup(owner, second.doc)).data).toEqual([]);
    // Someone outside the wedding sees nothing.
    expect((await lookup(stranger, first.doc)).data).toEqual([]);
    const other = await createWedding(stranger);
    const crossed = await stranger.client
      .from("extraction_runs")
      .select("id")
      .eq("wedding_id", other)
      .eq("id", run);
    expect(crossed.data).toEqual([]);
  });
});
