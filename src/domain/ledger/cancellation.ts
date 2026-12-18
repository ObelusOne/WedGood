import { parseMajorToMinor } from "@/domain/wedding/settings";
import { MAX_LEDGER_MINOR } from "./input";

/**
 * Undo or cancel a booking (FLOW-6, ADR-050). Pure: parsing what the couple enters and saying what a
 * cancellation leaves behind. What is still owed is never assumed: it is a figure the couple confirms
 * (zero is a real answer) or "not known yet", which keeps the whole contract counted until it is known.
 */

const t = (v: string | null | undefined) => (v ?? "").trim();

export type CancelInput = {
  /** Null when not known yet. */
  owedMinor: number | null;
  reason: string;
  archiveCostIds: string[];
};

export function parseCancelInput(
  raw: { owedMode?: string; owed?: string; reason?: string; archive?: readonly string[] },
  currency: string,
  allowedArchive: ReadonlySet<string>,
): { ok: true; value: CancelInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const mode = t(raw.owedMode);
  let owedMinor: number | null = null;
  if (mode === "known") {
    const m = parseMajorToMinor(t(raw.owed), currency);
    if (m === undefined || m === null || m < 0 || m > MAX_LEDGER_MINOR) {
      errors.owed = "Enter what you still owe or lose under the cancellation, like 2,500 or 0.";
    } else owedMinor = m;
  } else if (mode !== "unknown") {
    errors.owedMode = "Choose whether you know what you still owe.";
  }
  const reason = t(raw.reason).replace(/\s+/g, " ");
  if (reason.length > 200) errors.reason = "Keep this under 200 characters.";
  const archiveCostIds = [...new Set(raw.archive ?? [])];
  if (archiveCostIds.some((id) => !allowedArchive.has(id))) {
    errors.archive = "Reload the page and choose again.";
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { owedMinor, reason, archiveCostIds } };
}

export function parseVoidReason(
  raw: string | null | undefined,
): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = t(raw).replace(/\s+/g, " ");
  if (reason === "") return { ok: false, error: "Say briefly why it was a mistake." };
  if (reason.length > 200) return { ok: false, error: "Keep this under 200 characters." };
  return { ok: true, reason };
}

export type CancellationOutcome = {
  /** What the forecast keeps for this booking: the amount owed, or the whole contract while unknown. */
  keptMinor: number;
  known: boolean;
  /**
   * The allowance held in the forecast while the final amount is not confirmed (the whole contract);
   * 0 once known. It is never a bill, a refund or a scheduled payment (ADR-051, RD-01A).
   */
  unconfirmedMinor: number;
  /** Confirmed amount minus paid, when positive. 0 while the amount is not known. */
  stillToPayMinor: number;
  /** Paid minus the confirmed amount, when positive: money the couple expects back. 0 while unknown. */
  expectedBackMinor: number;
};

export function cancellationOutcome(input: {
  contractMinor: number;
  paidMinor: number;
  owedMinor: number | null;
}): CancellationOutcome {
  if (input.owedMinor === null) {
    return {
      keptMinor: input.contractMinor,
      known: false,
      unconfirmedMinor: input.contractMinor,
      stillToPayMinor: 0,
      expectedBackMinor: 0,
    };
  }
  const keptMinor = input.owedMinor;
  return {
    keptMinor,
    known: true,
    unconfirmedMinor: 0,
    stillToPayMinor: Math.max(keptMinor - input.paidMinor, 0),
    expectedBackMinor: Math.max(input.paidMinor - keptMinor, 0),
  };
}

/** Whether a booking can be marked as entered by mistake, and if not, why. */
export function voidBlocker(input: { livePayments: number; liveInvoices: number }): string | null {
  if (input.livePayments > 0) {
    return "It has payments recorded. Mark each one as entered by mistake first, or cancel the booking instead.";
  }
  if (input.liveInvoices > 0) {
    return "It has invoices recorded. Mark each one as entered by mistake first, or cancel the booking instead.";
  }
  return null;
}
