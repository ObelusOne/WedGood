"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { CELEBRATE_COOKIE, bookingCelebration } from "@/domain/celebrations/celebrations";
import { todayInZone } from "@/domain/dates/date-only";
import { parseInvoiceInput } from "@/domain/ledger/invoices";
import {
  bookingFieldNames,
  parseBookingInput,
  parsePaymentInput,
  type BookingInput,
} from "@/domain/ledger/input";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { bookingCostNeed } from "@/domain/ledger/booking-cost";
import { parseCancelInput, parseVoidReason } from "@/domain/ledger/cancellation";
import { parseMajorToMinor } from "@/domain/wedding/settings";
import { loadBudget } from "@/server/budget/queries";
import { loadCandidate } from "@/server/candidates/queries";
import { createUserClient } from "@/server/supabase/server";
import { loadWeddingSettings } from "@/server/workspace/queries";
import { friendlyLedgerError } from "./errors";
import { loadLedger } from "./queries";

export type LedgerActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | {
      status: "error";
      message: string;
      fieldErrors: Record<string, string>;
      values: Record<string, string>;
    };

const uuid = z.uuid();
const version = z.coerce.number().int().min(0);
const idemKey = z.string().min(8).max(128);

function fail(
  message: string,
  fieldErrors: Record<string, string> = {},
  values: Record<string, string> = {},
): LedgerActionState {
  return { status: "error", message, fieldErrors, values };
}

async function authorize(workspaceId: string): Promise<LedgerActionState | null> {
  try {
    await requireCapability(workspaceId, "budget.manage");
    return null;
  } catch (e) {
    if (e instanceof ForbiddenError) return fail(friendlyLedgerError({ code: "42501" }));
    throw e;
  }
}

const refresh = (workspaceId: string) => revalidatePath(`/app/${workspaceId}`, "layout");

function readValues(form: FormData, fields: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = form.get(f);
    out[f] = typeof v === "string" ? v : "";
  }
  return out;
}

const BOOKING_FIELDS = bookingFieldNames();
const bookingArgs = (b: BookingInput) => ({
  p_title: b.title,
  p_amount_minor: b.amountMinor,
  p_allocations: b.allocations.map((a) => ({ itemId: a.itemId, amountMinor: a.amountMinor })),
  p_installments: b.installments.map((i) => ({
    dueOn: i.dueOn,
    amountMinor: i.amountMinor,
    ...(i.label !== null && { label: i.label }),
  })),
  p_confirmed: b.confirmed,
  ...(b.signedOn !== null && { p_signed_on: b.signedOn }),
});

/**
 * Costs a booking may cover: not covered by another booking. An amendment also needs costs with no
 * payments of their own; a new booking may take those and moves the payments onto itself (FLOW-1).
 */
async function coverableItems(
  workspaceId: string,
  options: { ignoreCommitment?: string; includePaid: boolean },
) {
  const [budget, ledger] = await Promise.all([loadBudget(workspaceId), loadLedger(workspaceId)]);
  const covered = new Set(
    ledger.allocations
      .filter((a) => a.active && a.commitmentId !== options.ignoreCommitment)
      .map((a) => a.budgetItemId),
  );
  const direct = ledger.payments.filter((p) => p.budgetItemId !== null);
  const live = new Set(direct.filter((p) => !p.voided).map((p) => p.budgetItemId));
  const withPayments = new Set(direct.map((p) => p.budgetItemId as string));
  const ids = new Set(
    budget.items
      .map((i) => i.id)
      .filter((id) => !covered.has(id) && (options.includePaid || !live.has(id))),
  );
  return { ids, withPayments };
}

// ---------------------------------------------------------------- booking

export async function bookCommitment(
  _: LedgerActionState,
  form: FormData,
): Promise<LedgerActionState> {
  const values = readValues(form, BOOKING_FIELDS);
  const ids = z
    .object({
      workspaceId: uuid,
      candidateId: uuid,
      version,
      key: idemKey,
      proposalId: z.union([uuid, z.literal("")]),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      candidateId: form.get("candidateId"),
      version: form.get("version"),
      key: form.get("idempotencyKey"),
      proposalId: form.get("proposalId") ?? "",
    });
  if (!ids.success) return fail("Reload the page and try again.", {}, values);
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;

  const settings = await loadWeddingSettings(ids.data.workspaceId);
  const coverable = await coverableItems(ids.data.workspaceId, { includePaid: true });
  const parsed = parseBookingInput(values, settings.baseCurrency, coverable.ids, {
    allowNewCost: true,
    deposit: { today: todayInZone(settings.timezone) },
  });
  if (!parsed.ok) return fail("Please check the highlighted details.", parsed.errors, values);
  const booking = parsed.value;
  // The created cost estimates the vendor's need (VEN-2); read from the record, not the form.
  const candidate = booking.newCost
    ? await loadCandidate(ids.data.workspaceId, ids.data.candidateId)
    : null;
  const need = candidate
    ? bookingCostNeed(candidate.kind === "venue" ? "venue" : candidate.category)
    : null;
  const movePayments = booking.allocations.some((a) => coverable.withPayments.has(a.itemId));

  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("book_commitment", {
    p_wedding: ids.data.workspaceId,
    p_candidate: ids.data.candidateId,
    p_expected_candidate_version: ids.data.version,
    p_idempotency_key: ids.data.key,
    ...(ids.data.proposalId !== "" && { p_proposal: ids.data.proposalId }),
    ...bookingArgs(booking),
    ...(booking.newCost && {
      p_new_cost: {
        categoryName: booking.newCost.categoryName,
        name: booking.newCost.name,
        ...(need !== null && { need }),
      },
    }),
    ...(booking.deposit && {
      p_deposit: {
        amountMinor: booking.deposit.amountMinor,
        paidOn: booking.deposit.paidOn,
        ...(booking.deposit.method !== null && { method: booking.deposit.method }),
      },
    }),
    ...(movePayments && { p_move_payments: true }),
  });
  if (error || typeof data !== "string") return fail(friendlyLedgerError(error ?? {}), {}, values);
  refresh(ids.data.workspaceId);
  // A one-minute note for the next page to celebrate once (RF-05D). It names the booking and
  // carries nothing else; the page clears it. Not a cookie anything reads for authorization.
  (await cookies()).set(CELEBRATE_COOKIE, bookingCelebration(data), {
    path: "/",
    maxAge: 60,
    sameSite: "lax",
    httpOnly: false,
  });
  redirect(`/app/${ids.data.workspaceId}/plan/budget/bookings/${data}`);
}

export async function amendCommitment(
  _: LedgerActionState,
  form: FormData,
): Promise<LedgerActionState> {
  const values = readValues(form, BOOKING_FIELDS);
  const ids = z.object({ workspaceId: uuid, commitmentId: uuid, version, key: idemKey }).safeParse({
    workspaceId: form.get("workspaceId"),
    commitmentId: form.get("commitmentId"),
    version: form.get("version"),
    key: form.get("idempotencyKey"),
  });
  if (!ids.success) return fail("Reload the page and try again.", {}, values);
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;

  const settings = await loadWeddingSettings(ids.data.workspaceId);
  const parsed = parseBookingInput(
    values,
    settings.baseCurrency,
    (
      await coverableItems(ids.data.workspaceId, {
        includePaid: false,
        ignoreCommitment: ids.data.commitmentId,
      })
    ).ids,
  );
  if (!parsed.ok) return fail("Please check the highlighted details.", parsed.errors, values);

  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("amend_commitment", {
    p_wedding: ids.data.workspaceId,
    p_commitment: ids.data.commitmentId,
    p_expected_version: ids.data.version,
    p_idempotency_key: ids.data.key,
    ...bookingArgs(parsed.value),
  });
  if (error || typeof data !== "string") return fail(friendlyLedgerError(error ?? {}), {}, values);
  refresh(ids.data.workspaceId);
  redirect(`/app/${ids.data.workspaceId}/plan/budget/bookings/${data}`);
}

// ---------------------------------------------------------------- payments

const PAYMENT_FIELDS = [
  "itemId",
  "invoiceId",
  "kind",
  "amount",
  "paidOn",
  "method",
  "note",
  "externalRef",
] as const;

/** Records money that has already moved, on a booking (commitmentId) or on one unbooked cost (itemId). */
export async function recordPayment(
  _: LedgerActionState,
  form: FormData,
): Promise<LedgerActionState> {
  const values = readValues(form, PAYMENT_FIELDS);
  const ids = z
    .object({
      workspaceId: uuid,
      commitmentId: z.union([uuid, z.literal("")]),
      itemId: z.union([uuid, z.literal("")]),
      invoiceId: z.union([uuid, z.literal("")]),
      key: idemKey,
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      commitmentId: form.get("commitmentId") ?? "",
      itemId: form.get("itemId") ?? "",
      invoiceId: form.get("invoiceId") ?? "",
      key: form.get("idempotencyKey"),
    });
  if (!ids.success || (ids.data.commitmentId === "") === (ids.data.itemId === "")) {
    // An unbooked cost is chosen in the form, so a missing choice is a field error, not a reload.
    if (ids.success && ids.data.commitmentId === "" && ids.data.itemId === "") {
      return fail("Please check the highlighted details.", { itemId: "Choose a cost." }, values);
    }
    return fail("Reload the page and try again.", {}, values);
  }
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;
  // An invoice is paid by a payment on a booking, never by a refund or a payment on a loose cost.
  if (ids.data.invoiceId !== "" && (ids.data.commitmentId === "" || values.kind === "refund")) {
    return fail(
      "Please check the highlighted details.",
      { invoiceId: "Only a payment on a booking can pay an invoice." },
      values,
    );
  }

  const settings = await loadWeddingSettings(ids.data.workspaceId);
  const today = todayInZone(settings.timezone);
  const parsed = parsePaymentInput(
    {
      kind: values.kind,
      amount: values.amount,
      paidOn: values.paidOn,
      method: values.method,
      note: values.note,
      externalRef: values.externalRef,
    },
    settings.baseCurrency,
    today,
  );
  if (!parsed.ok) return fail("Please check the highlighted details.", parsed.errors, values);

  const supabase = await createUserClient();
  const p = parsed.value;
  const { error } = await supabase.rpc("record_payment", {
    p_wedding: ids.data.workspaceId,
    p_kind: p.kind,
    p_amount_minor: p.amountMinor,
    p_paid_on: p.paidOn,
    p_idempotency_key: ids.data.key,
    ...(ids.data.commitmentId !== "" && { p_commitment: ids.data.commitmentId }),
    ...(ids.data.itemId !== "" && { p_item: ids.data.itemId }),
    ...(ids.data.invoiceId !== "" && { p_invoice: ids.data.invoiceId }),
    ...(p.method !== null && { p_method: p.method }),
    ...(p.note !== null && { p_note: p.note }),
    ...(p.externalRef !== null && { p_external_ref: p.externalRef }),
  });
  if (error) return fail(friendlyLedgerError(error), {}, values);
  refresh(ids.data.workspaceId);
  return {
    status: "ok",
    message: p.kind === "refund" ? "Refund recorded." : "Payment recorded.",
  };
}

export async function voidPayment(
  _: LedgerActionState,
  form: FormData,
): Promise<LedgerActionState> {
  const values = readValues(form, ["reason"]);
  const ids = z.object({ workspaceId: uuid, paymentId: uuid }).safeParse({
    workspaceId: form.get("workspaceId"),
    paymentId: form.get("paymentId"),
  });
  if (!ids.success) return fail("Reload the page and try again.", {}, values);
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;
  const reason = (values.reason ?? "").trim();
  if (reason === "" || reason.length > 200) {
    return fail(
      "Please check the highlighted details.",
      { reason: "Say briefly why (up to 200 characters). It stays in the history." },
      values,
    );
  }
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("void_payment", {
    p_wedding: ids.data.workspaceId,
    p_payment: ids.data.paymentId,
    p_reason: reason,
  });
  if (error) return fail(friendlyLedgerError(error), {}, values);
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Marked as entered by mistake." };
}

// ---------------------------------------------------------------- invoices

const INVOICE_FIELDS = ["number", "amount", "issuedOn", "dueOn", "note"] as const;

/** Records an invoice a vendor sent on a booking. It changes neither the contract nor the forecast. */
export async function createInvoice(
  _: LedgerActionState,
  form: FormData,
): Promise<LedgerActionState> {
  const values = readValues(form, INVOICE_FIELDS);
  const ids = z.object({ workspaceId: uuid, commitmentId: uuid, key: idemKey }).safeParse({
    workspaceId: form.get("workspaceId"),
    commitmentId: form.get("commitmentId"),
    key: form.get("idempotencyKey"),
  });
  if (!ids.success) return fail("Reload the page and try again.", {}, values);
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;

  const settings = await loadWeddingSettings(ids.data.workspaceId);
  const parsed = parseInvoiceInput(values, settings.baseCurrency);
  if (!parsed.ok) return fail("Please check the highlighted details.", parsed.errors, values);

  const supabase = await createUserClient();
  const i = parsed.value;
  const { error } = await supabase.rpc("create_invoice", {
    p_wedding: ids.data.workspaceId,
    p_commitment: ids.data.commitmentId,
    p_amount_minor: i.amountMinor,
    p_idempotency_key: ids.data.key,
    ...(i.number !== null && { p_number: i.number }),
    ...(i.issuedOn !== null && { p_issued_on: i.issuedOn }),
    ...(i.dueOn !== null && { p_due_on: i.dueOn }),
    ...(i.note !== null && { p_note: i.note }),
  });
  if (error) return fail(friendlyLedgerError(error), {}, values);
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Invoice recorded." };
}

export async function voidInvoice(
  _: LedgerActionState,
  form: FormData,
): Promise<LedgerActionState> {
  const values = readValues(form, ["reason"]);
  const ids = z.object({ workspaceId: uuid, invoiceId: uuid }).safeParse({
    workspaceId: form.get("workspaceId"),
    invoiceId: form.get("invoiceId"),
  });
  if (!ids.success) return fail("Reload the page and try again.", {}, values);
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;
  const reason = (values.reason ?? "").trim();
  if (reason === "" || reason.length > 200) {
    return fail(
      "Please check the highlighted details.",
      { reason: "Say briefly why (up to 200 characters). It stays in the history." },
      values,
    );
  }
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("void_invoice", {
    p_wedding: ids.data.workspaceId,
    p_invoice: ids.data.invoiceId,
    p_reason: reason,
  });
  if (error) return fail(friendlyLedgerError(error), {}, values);
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Marked as entered by mistake." };
}

// ---------------------------------------------------------------- undo or cancel (FLOW-6)

const closeIds = (form: FormData) =>
  z.object({ workspaceId: uuid, commitmentId: uuid, version }).safeParse({
    workspaceId: form.get("workspaceId"),
    commitmentId: form.get("commitmentId"),
    version: form.get("version"),
  });

/** Entered by mistake: the booking stops counting; the record stays with the reason. */
export async function voidBooking(
  _: LedgerActionState,
  form: FormData,
): Promise<LedgerActionState> {
  const values = readValues(form, ["reason"]);
  const ids = closeIds(form);
  if (!ids.success) return fail("Reload the page and try again.", {}, values);
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;
  const reason = parseVoidReason(values.reason);
  if (!reason.ok)
    return fail("Please check the highlighted details.", { reason: reason.error }, values);

  const supabase = await createUserClient();
  const { error } = await supabase.rpc("void_commitment", {
    p_wedding: ids.data.workspaceId,
    p_commitment: ids.data.commitmentId,
    p_expected_version: ids.data.version,
    p_reason: reason.reason,
  });
  if (error) return fail(friendlyLedgerError(error), {}, values);
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Marked as entered by mistake. It no longer counts anywhere." };
}

/** A real cancellation, with what is still owed confirmed or marked not known yet. */
export async function cancelBooking(
  _: LedgerActionState,
  form: FormData,
): Promise<LedgerActionState> {
  const values = readValues(form, ["owedMode", "owed", "reason"]);
  const ids = closeIds(form);
  if (!ids.success) return fail("Reload the page and try again.", {}, values);
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;

  const [settings, budget, ledger] = await Promise.all([
    loadWeddingSettings(ids.data.workspaceId),
    loadBudget(ids.data.workspaceId),
    loadLedger(ids.data.workspaceId),
  ]);
  // Only costs this booking created and still covers may be removed with it.
  const created = new Set(
    ledger.allocations
      .filter((a) => a.commitmentId === ids.data.commitmentId && a.active)
      .map((a) => a.budgetItemId)
      .filter((id) => budget.items.find((i) => i.id === id)?.origin === "booking"),
  );
  const archive = form.getAll("archive").filter((v): v is string => typeof v === "string");
  const parsed = parseCancelInput({ ...values, archive }, settings.baseCurrency, created);
  if (!parsed.ok) return fail("Please check the highlighted details.", parsed.errors, values);

  const supabase = await createUserClient();
  const { error } = await supabase.rpc("cancel_commitment", {
    p_wedding: ids.data.workspaceId,
    p_commitment: ids.data.commitmentId,
    p_expected_version: ids.data.version,
    ...(parsed.value.owedMinor !== null && { p_owed_minor: parsed.value.owedMinor }),
    p_owed_unknown: parsed.value.owedMinor === null,
    p_reason: parsed.value.reason,
    p_archive_costs: parsed.value.archiveCostIds,
  });
  if (error) return fail(friendlyLedgerError(error), {}, values);
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Booking cancelled. Nothing was sent to them." };
}

/** Brings back a cost that was removed when its booking was cancelled (undo for FLOW-6). */
export async function restoreCancelledCost(
  _: LedgerActionState,
  form: FormData,
): Promise<LedgerActionState> {
  const parsed = z.object({ workspaceId: uuid, commitmentId: uuid, itemId: uuid }).safeParse({
    workspaceId: form.get("workspaceId"),
    commitmentId: form.get("commitmentId"),
    itemId: form.get("itemId"),
  });
  if (!parsed.success) return fail("Reload the page and try again.");
  const denied = await authorize(parsed.data.workspaceId);
  if (denied) return denied;
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("restore_cancelled_cost", {
    p_wedding: parsed.data.workspaceId,
    p_commitment: parsed.data.commitmentId,
    p_item: parsed.data.itemId,
  });
  if (error) return fail(friendlyLedgerError(error));
  refresh(parsed.data.workspaceId);
  return { status: "ok", message: "Brought back to your budget as a planned cost." };
}

/** Records or corrects what a cancelled booking still owes, once the terms are known. */
export async function setCancellationOwed(
  _: LedgerActionState,
  form: FormData,
): Promise<LedgerActionState> {
  const values = readValues(form, ["owed"]);
  const ids = closeIds(form);
  if (!ids.success) return fail("Reload the page and try again.", {}, values);
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;
  const settings = await loadWeddingSettings(ids.data.workspaceId);
  const owed = parseMajorToMinor((values.owed ?? "").trim(), settings.baseCurrency);
  if (owed === undefined || owed === null || owed < 0 || owed > 100_000_000) {
    return fail(
      "Please check the highlighted details.",
      { owed: "Enter what you still owe or lose, like 2,500 or 0." },
      values,
    );
  }
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("set_cancellation_owed", {
    p_wedding: ids.data.workspaceId,
    p_commitment: ids.data.commitmentId,
    p_expected_version: ids.data.version,
    p_owed_minor: owed,
  });
  if (error) return fail(friendlyLedgerError(error), {}, values);
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Saved what you still owe." };
}
