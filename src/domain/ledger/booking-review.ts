import type { DateOnly } from "@/domain/dates/date-only";
import { reconcileSchedule } from "@/domain/ledger/schedule";

/**
 * What a new booking would record, read from the unsaved form (RD-06B). Advisory only: the server
 * parses and checks every figure again, and nothing here is stored. Payments already recorded on a
 * planned cost move to the booking (FLOW-1) and a deposit is a record of money that already moved
 * (ADR-050), so both count as paid once the booking exists.
 */

export type DraftCost = {
  label: string;
  /** The amount typed for this cost; null when blank. */
  amountMinor: number | null;
  /** Net paid already recorded on the cost itself. */
  paidMinor: number;
};

export type BookingDraft = {
  /** The contract total; null when blank or not a valid amount. */
  amountMinor: number | null;
  cover:
    | { mode: "new"; name: string; category: string }
    | { mode: "existing"; costs: readonly DraftCost[] };
  /** Complete schedule rows only. */
  installments: readonly { dueOn: DateOnly; amountMinor: number; label: string | null }[];
  /** A schedule row with something typed in it but no valid date or amount. */
  scheduleIncomplete: boolean;
  depositMinor: number | null;
  depositOn: DateOnly | null;
};

export type ReviewCheck = { id: string; tone: "warning" | "info"; text: string };

/** The version an amendment replaces (RD-06C): its total and what has been recorded as paid on it. */
export type CurrentVersion = { contractMinor: number; paidMinor: number };

export type BookingReview = {
  contractMinor: number | null;
  /** An amendment's current total, for the "from → to" review; null for a new booking. */
  currentMinor: number | null;
  /** Payments already recorded on the version an amendment replaces; they move to the new one. */
  keptPaidMinor: number;
  /** Payments on the chosen planned costs that move to the booking. */
  movedMinor: number;
  depositMinor: number;
  /** Paid so far once the booking is recorded: moved payments plus the deposit. */
  paidMinor: number;
  stillToPayMinor: number | null;
  nextDue: { dueOn: DateOnly; amountMinor: number; label: string | null } | null;
  /** One line per form section, for the summaries. */
  lines: { agreement: string; budget: string; schedule: string };
  checks: ReviewCheck[];
  warnings: number;
};

export type ReviewFormat = { money: (minor: number) => string; date: (d: DateOnly) => string };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function reviewBooking(
  draft: BookingDraft,
  context: { today: DateOnly; quoteMinor: number | null; current?: CurrentVersion | undefined },
  { money, date }: ReviewFormat,
): BookingReview {
  const checks: ReviewCheck[] = [];
  const warn = (id: string, text: string) => checks.push({ id, tone: "warning", text });
  const info = (id: string, text: string) => checks.push({ id, tone: "info", text });
  const total = draft.amountMinor;
  const current = context.current ?? null;
  const kept = current?.paidMinor ?? 0;

  // 1. The agreement.
  if (total === null) warn("total", "Enter the total from your contract.");
  else if (current) {
    const diff = total - current.contractMinor;
    info(
      "change",
      diff === 0
        ? `The total stays at ${money(total)}.`
        : `The total changes from ${money(current.contractMinor)} to ${money(total)}, ${money(Math.abs(diff))} ${diff > 0 ? "more" : "less"}.`,
    );
  } else if (context.quoteMinor !== null && total !== context.quoteMinor) {
    const diff = total - context.quoteMinor;
    info(
      "quote",
      `That's ${money(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than the quote's ${money(context.quoteMinor)}. Use the figure in your contract.`,
    );
  }

  // 2. The budget.
  let budgetLine: string;
  let moved = 0;
  if (draft.cover.mode === "new") {
    const { name, category } = draft.cover;
    budgetLine = `New cost in ${category || "your budget"}`;
    if (name === "") warn("new-cost", "Give the new budget cost a name.");
    else
      info(
        "new-cost",
        `Adds “${name}” to ${category || "your budget"}${total === null ? "" : ` for ${money(total)}`}, marked Added when you booked.`,
      );
  } else {
    const costs = draft.cover.costs;
    budgetLine =
      costs.length === 0
        ? "No planned cost chosen"
        : costs.length === 1
          ? `Replaces ${costs[0]!.label}`
          : `Split across ${costs.length} costs`;
    if (costs.length === 0) warn("cover", "Choose the planned cost this booking replaces.");
    else {
      // A single cost with a blank amount covers the whole total (as the server reads it).
      const amounts = costs.map((c) =>
        costs.length === 1 && c.amountMinor === null ? total : c.amountMinor,
      );
      const blank = costs.filter((_, i) => amounts[i] === null);
      if (blank.length > 0 && total !== null) {
        warn("cover-blank", `Enter how much of the total ${blank[0]!.label} covers.`);
      } else if (total !== null) {
        const sum = amounts.reduce<number>((s, a) => s + (a ?? 0), 0);
        if (sum !== total) {
          warn(
            "cover-sum",
            `The costs you chose add up to ${money(sum)}, but the total is ${money(total)}.`,
          );
        } else {
          info(
            "cover",
            `${costs.length === 1 ? `Your estimate for ${costs[0]!.label} becomes` : `Your estimates for ${costs.length} costs become`} this booking. The budget counts it once.`,
          );
        }
      }
      for (const c of costs) {
        if (c.paidMinor > 0) {
          moved += c.paidMinor;
          info(
            `moved-${c.label}`,
            `${money(c.paidMinor)} already recorded on ${c.label} moves to this booking.`,
          );
        }
      }
    }
  }

  // 3. Schedule and payments.
  const deposit = draft.depositMinor ?? 0;
  if (deposit > 0) {
    info(
      "deposit",
      `Records ${money(deposit)} you've already paid${draft.depositOn ? ` on ${date(draft.depositOn)}` : ""}. Nothing is sent and no money moves.`,
    );
    if (moved > 0) {
      warn(
        "double",
        `You've also recorded ${money(moved)} on the planned cost. If that was this payment, clear Amount paid so it's counted once.`,
      );
    }
  }
  const paid = kept + moved + deposit;
  if (current) {
    if (kept > 0) {
      info(
        "kept",
        `The ${money(kept)} you've recorded as paid moves to the new version. No payment is changed.`,
      );
    }
    if (total !== null) {
      const was = Math.max(current.contractMinor - kept, 0);
      const now = Math.max(total - paid, 0);
      if (was !== now) {
        info("still", `Still to pay: ${money(was)} → ${money(now)}.`);
      }
    }
    info(
      "history",
      "The current version stays in the history, marked Replaced by an amendment. Nothing is sent to the vendor.",
    );
  }
  if (total !== null && paid > total) {
    warn("overpaid", `Paid so far would be ${money(paid - total)} more than the total.`);
  }

  if (draft.scheduleIncomplete) warn("schedule-row", "A due date needs both a date and an amount.");
  let nextDue: BookingReview["nextDue"] = null;
  const n = draft.installments.length;
  if (n === 0) {
    if (!draft.scheduleIncomplete)
      info("schedule", "No due dates yet. You can add them to the booking later.");
  } else if (total !== null) {
    const summary = reconcileSchedule(
      total,
      draft.installments.map((i, k) => ({ ...i, id: String(k) })),
      paid,
      context.today,
    );
    if (summary.state === "under") {
      info("schedule", `${money(summary.unscheduledMinor)} of the total has no due date yet.`);
    } else if (summary.state === "over") {
      warn(
        "schedule",
        `The due dates add up to ${money(-summary.unscheduledMinor)} more than the total.`,
      );
    }
    for (const row of summary.rows) {
      if (row.status === "overdue") {
        warn(
          `overdue-${row.id}`,
          `${row.label ?? "A payment"} was due ${date(row.dueOn)}, and what you've paid doesn't cover it. ${current ? "Record the payment on the booking if you made it" : "Record it under Paid anything already?"}, or check the date.`,
        );
      }
    }
    if (paid > 0 && summary.rows.some((r) => r.coveredMinor > 0)) {
      const covered = summary.rows.filter((r) => r.status === "covered").length;
      info(
        "applied",
        covered === summary.rows.length
          ? "What you've paid covers every due date."
          : covered === 1
            ? "What you've paid covers the first due date."
            : covered > 1
              ? `What you've paid covers the first ${covered} due dates.`
              : "What you've paid counts toward the first due date.",
      );
    }
    const next = summary.rows.find((r) => r.status !== "covered");
    if (next) {
      nextDue = {
        dueOn: next.dueOn,
        amountMinor: next.amountMinor - next.coveredMinor,
        label: next.label,
      };
    }
  }

  const scheduled = draft.installments.reduce((s, i) => s + i.amountMinor, 0);
  const scheduleParts = [
    n === 0 ? "No due dates" : `${plural(n, "due date", "due dates")} · ${money(scheduled)}`,
  ];
  if (paid > 0) scheduleParts.push(`${money(paid)} paid`);

  return {
    contractMinor: total,
    currentMinor: current?.contractMinor ?? null,
    keptPaidMinor: kept,
    movedMinor: moved,
    depositMinor: deposit,
    paidMinor: paid,
    stillToPayMinor: total === null ? null : Math.max(total - paid, 0),
    nextDue,
    lines: {
      agreement: total === null ? "Total not entered" : `${money(total)} total`,
      budget: budgetLine,
      schedule: scheduleParts.join(" · "),
    },
    checks,
    warnings: checks.filter((c) => c.tone === "warning").length,
  };
}
