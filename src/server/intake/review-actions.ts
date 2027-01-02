"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ANSWER_KEYS } from "@/domain/candidates/still-to-ask";
import { NEED_KEYS } from "@/domain/inclusions/needs";
import {
  emptySavedState,
  FACT_FIELDS,
  isDocumentType,
  planReview,
  reviewPayload,
  type ReviewErrors,
  type ReviewInput,
  type SavedState,
} from "@/domain/intake/review";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { createUserClient } from "@/server/supabase/server";
import { loadWeddingSettings } from "@/server/workspace/queries";
import { loadIntakeItem, loadLatestRun, loadReviewRecordState, parseApplied } from "./queries";

export type ReviewActionState =
  | { status: "idle" }
  | {
      status: "ok";
      message: string;
      href: string;
      /**
       * The save opens Record a booking or Record a payment next (a contract or receipt). Otherwise
       * the review screen may open the next file waiting instead of `href`.
       */
      handover: boolean;
      /** The record the save wrote to; null for "No one in particular". */
      recordHref: string | null;
    }
  | {
      status: "error";
      message: string;
      errors: ReviewErrors;
      /** The record or item changed since the page was loaded; the entries stay on screen. */
      stale: boolean;
    };

const uuid = z.uuid();
const short = (max: number) => z.string().max(max);
const lineSchema = z
  .object({
    description: short(400),
    costMode: short(20),
    amount: short(40),
    quantity: short(20),
    minQty: short(20),
    maxQty: short(20),
    ratePercent: short(20),
    percentBase: short(5),
    requirement: short(20),
    certainty: short(20),
    includedIn: short(5),
    evidence: short(1000),
    need: short(40),
  })
  .partial();
const factShape = Object.fromEntries(FACT_FIELDS.map((f) => [f.key, short(400).optional()]));

const reviewSchema = z.object({
  type: z.string().refine(isDocumentType),
  record: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("saved"), id: uuid }),
    z.object({
      mode: z.literal("new"),
      kind: z.enum(["venue", "vendor"]),
      category: short(40),
      name: short(400),
    }),
    z.object({ mode: z.literal("none") }),
  ]),
  facts: z.object(factShape),
  spaces: z.array(z.object({ name: short(200), seated: short(20), standing: short(20) })).max(40),
  inclusions: z
    .array(
      z.object({
        need: z.enum(NEED_KEYS),
        status: short(20),
        note: short(600),
        evidence: short(600).optional(),
      }),
    )
    .max(NEED_KEYS.length),
  quotes: z
    .array(
      z.object({
        title: short(400),
        validUntil: short(20),
        notes: short(4000),
        lines: z.array(lineSchema).max(80),
      }),
    )
    .max(12),
  answers: z
    .array(z.object({ question: short(40), answer: short(600), notCharged: z.boolean() }))
    .max(ANSWER_KEYS.length)
    .optional(),
  goodToKnow: z
    .array(z.object({ body: short(400), evidence: short(600).optional() }))
    .max(40)
    .optional(),
  useFile: z.array(short(120)).max(200),
});

function fail(message: string, errors: ReviewErrors = {}, stale = false): ReviewActionState {
  return { status: "error", message, errors, stale };
}

function friendlyReviewError(error: { code?: string; message?: string }): ReviewActionState {
  switch (error.code) {
    case "55000":
      return fail(
        "Something here changed since you opened it. Your entries are still here: press Compare with the latest, check the saved values, then save again.",
        {},
        true,
      );
    case "42501":
      return fail("Only members who manage vendors and documents can save from a file.");
    case "54000":
      return fail("That record has reached its limit of spaces or quotes. Remove some first.");
    case "23505":
      return fail("This save was already used for other details. Reload the page and try again.");
    default:
      return fail("Some details couldn't be saved. Please check them and try again.");
  }
}

/**
 * The review screen's one save (INTAKE-3). Re-reads the record, merges on the server with the same
 * rules the screen showed, and writes everything in one transaction through `save_intake_review`
 * (`apply_intake_review`, then the file's provenance on What's included and its Good to know), which
 * checks the item's and record's versions again and refuses a fill aimed at a saved value.
 */
export async function applyIntakeReview(
  _: ReviewActionState,
  form: FormData,
): Promise<ReviewActionState> {
  const ids = z
    .object({
      workspaceId: uuid,
      itemId: uuid,
      itemVersion: z.coerce.number().int().min(1),
      recordVersion: z.union([z.literal(""), z.coerce.number().int().min(1)]),
      key: z.string().min(8).max(128),
      review: z.string().max(400_000),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      itemId: form.get("itemId"),
      itemVersion: form.get("itemVersion"),
      recordVersion: form.get("recordVersion") ?? "",
      key: form.get("idempotencyKey"),
      review: form.get("review"),
    });
  if (!ids.success) return fail("Reload the page and try again.");
  const { workspaceId, itemId, itemVersion, recordVersion, key } = ids.data;
  try {
    await requireCapability(workspaceId, "budget.manage");
    await requireCapability(workspaceId, "vendors.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return friendlyReviewError({ code: "42501" });
    throw e;
  }

  let json: unknown;
  try {
    json = JSON.parse(ids.data.review);
  } catch {
    return fail("Reload the page and try again.");
  }
  const parsed = reviewSchema.safeParse(json);
  if (!parsed.success) return fail("Reload the page and try again.");
  const input = parsed.data as ReviewInput;

  const [item, settings] = await Promise.all([
    loadIntakeItem(workspaceId, itemId),
    loadWeddingSettings(workspaceId),
  ]);
  if (!item) return fail("This item is no longer available.");
  if (item.status !== "to_check" || item.version !== itemVersion) {
    return friendlyReviewError({ code: "55000" });
  }

  let saved: SavedState | null = null;
  let commitmentId: string | null = null;
  if (input.record.mode === "saved") {
    const state = await loadReviewRecordState(workspaceId, input.record.id);
    if (!state)
      return fail("That record is no longer available. Choose another.", {
        record: "Choose another.",
      });
    if (recordVersion === "" || state.version !== recordVersion) {
      return friendlyReviewError({ code: "55000" });
    }
    saved = state;
    commitmentId = state.commitmentId;
  } else if (input.record.mode === "new") {
    saved = emptySavedState(input.record.kind, input.record.name, input.record.category);
  }

  const planned = planReview(input, saved, settings.baseCurrency);
  if (!planned.ok) return fail(planned.message, planned.errors);

  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("save_intake_review", {
    p_wedding: workspaceId,
    p_item: itemId,
    p_expected_item_version: itemVersion,
    ...(input.record.mode === "saved" &&
      recordVersion !== "" && {
        p_expected_record_version: recordVersion,
      }),
    p_idempotency_key: key,
    p_review: reviewPayload(planned.plan),
  });
  if (error) return friendlyReviewError(error);
  const applied = parseApplied(data);
  if (!applied) return fail("Saved, but the page couldn't read the result. Reload to see it.");
  revalidatePath(`/app/${workspaceId}`, "layout");

  const base = `/app/${workspaceId}`;
  const record = applied.candidateId;
  const booking = applied.commitmentId ?? commitmentId;
  // A ready reading of this file as the same type hands its figures over (INTAKE-7). The next page
  // loads it again with the member's own access and checks it is of this file.
  const run =
    record && (applied.type === "contract" || applied.type === "receipt")
      ? await loadLatestRun(workspaceId, itemId)
      : null;
  const handover =
    run?.status === "ready" && run.answer?.documentType.value === applied.type
      ? `&reading=${run.id}`
      : "";
  const doc = `document=${item.document.id}${handover}`;
  const recordHref = record ? `${base}/discover/${record}` : null;
  let href = recordHref ?? `${base}/discover/to-check`;
  let message = "Saved. The item is done.";
  let handsOver = false;
  if (record && applied.type === "contract") {
    href = `${base}/discover/${record}/book?${doc}`;
    message = "The contract is kept with the record. Record the booking from it.";
    handsOver = true;
  } else if (record && applied.type === "receipt") {
    handsOver = true;
    href = booking
      ? `${base}/plan/budget/bookings/${booking}?recordPayment=1&${doc}`
      : `${base}/discover/${record}/book?${doc}`;
    message = booking
      ? "The receipt is kept with the booking. Record the payment from it."
      : "The receipt is kept with the record. Record the booking first, then the payment.";
  }
  return { status: "ok", message, href, handover: handsOver, recordHref };
}
