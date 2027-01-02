"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { ImpactPreview } from "@/components/ui/impact-preview";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { useTrayActionState } from "@/components/ui/tray";
import { formatDateOnly, isDateOnly, type DateOnly } from "@/domain/dates/date-only";
import { ALLOCATION_ROWS, INSTALLMENT_ROWS } from "@/domain/ledger/input";
import type { CategoryChoice } from "@/domain/ledger/booking-cost";
import {
  reviewBooking,
  type CurrentVersion,
  type BookingDraft,
  type BookingReview,
} from "@/domain/ledger/booking-review";
import { formatMinor } from "@/domain/money/money";
import { parseMajorToMinor } from "@/domain/wedding/settings";
import { cn } from "@/lib/cn";
import type { LedgerActionState } from "@/server/ledger/actions";

const idle: LedgerActionState = { status: "idle" };
type Action = (state: LedgerActionState, form: FormData) => Promise<LedgerActionState>;

export type CostOption = {
  id: string;
  label: string;
  /** Net paid on the cost itself; moves to the booking when it is covered (FLOW-1). */
  paidMinor?: number;
  hasPayments?: boolean;
};

/** Offered on a new booking only: the booking may create its own budget cost (ADR-050). */
export type NewCostOffer = {
  defaultName: string;
  defaultCategory: string;
  categories: readonly CategoryChoice[];
  /** "existing" when a free planned cost matches the vendor's category (it is preselected). */
  defaultMode: "new" | "existing";
};

/** Sections, summary and review: a new booking (RD-06B) or an amendment with `current` (RD-06C). */
export type BookingReviewOffer = {
  /** The wedding's today, for past-due schedule rows. */
  today: DateOnly;
  /** The chosen quote's complete total in this currency, to name a difference; else null. */
  quoteMinor: number | null;
  /** Shown first in the agreement section (the quote picker; its own form, so outside this one). */
  lead?: ReactNode;
  /** Set when amending: the version being replaced, reviewed as "from → to". */
  current?: CurrentVersion | undefined;
};

type Get = (name: string) => string;

const positive = (text: string, currency: string) => {
  const m = parseMajorToMinor(text, currency);
  return typeof m === "number" && m > 0 ? m : null;
};

function scheduleTotals(get: Get, currency: string) {
  let scheduled = 0;
  let rows = 0;
  for (let n = 0; n < INSTALLMENT_ROWS; n++) {
    const m = positive(get(`instAmount${n}`), currency);
    if (m !== null) {
      scheduled += m;
      rows += 1;
    }
  }
  return { amount: positive(get("amount"), currency), scheduled, rows };
}

/** The unsaved form as the review reads it. The server parses everything again on submit. */
function readDraft(
  get: Get,
  mode: "new" | "existing",
  costs: readonly CostOption[],
  currency: string,
): BookingDraft {
  const byId = new Map(costs.map((c) => [c.id, c]));
  const chosen: BookingDraft["cover"] =
    mode === "new"
      ? { mode: "new", name: get("newCostName").trim(), category: get("newCostCategory").trim() }
      : {
          mode: "existing",
          costs: Array.from({ length: ALLOCATION_ROWS }, (_, n) => n).flatMap((n) => {
            const cost = byId.get(get(`allocItem${n}`));
            if (!cost) return [];
            return [
              {
                label: cost.label,
                amountMinor: positive(get(`allocAmount${n}`), currency),
                paidMinor: cost.paidMinor ?? 0,
              },
            ];
          }),
        };
  const installments: BookingDraft["installments"][number][] = [];
  let incomplete = false;
  for (let n = 0; n < INSTALLMENT_ROWS; n++) {
    const due = get(`dueOn${n}`).trim();
    const amountText = get(`instAmount${n}`).trim();
    const label = get(`instLabel${n}`).trim();
    if (due === "" && amountText === "" && label === "") continue;
    const amount = positive(amountText, currency);
    if (!isDateOnly(due) || amount === null) {
      incomplete = true;
      continue;
    }
    installments.push({ dueOn: due, amountMinor: amount, label: label === "" ? null : label });
  }
  const depositOn = get("depositOn").trim();
  return {
    amountMinor: positive(get("amount"), currency),
    cover: chosen,
    installments,
    scheduleIncomplete: incomplete,
    depositMinor: positive(get("depositAmount"), currency),
    depositOn: isDateOnly(depositOn) ? depositOn : null,
  };
}

const SECTIONS = [
  { key: "agreement", title: "The agreement" },
  { key: "budget", title: "Your budget" },
  { key: "schedule", title: "Schedule and payments" },
  { key: "review", title: "Review and record" },
] as const;

function SectionLegend({ n, title, id }: { n: number; title: string; id: string }) {
  return (
    <legend id={id} className="flex scroll-mt-20 items-center gap-3 text-title">
      <span
        aria-hidden="true"
        className="grid size-7 shrink-0 place-items-center rounded-full bg-action-secondary font-sans text-label-md font-semibold text-on-action-secondary"
      >
        {n}
      </span>
      {title}
    </legend>
  );
}

/** One row per section with where to change it. Shared by the phone and desktop summaries. */
function SummaryRows({ review, anchor }: { review: BookingReview; anchor: (k: string) => string }) {
  const rows = [
    { key: "agreement", title: "The agreement", text: review.lines.agreement },
    { key: "budget", title: "Your budget", text: review.lines.budget },
    { key: "schedule", title: "Schedule and payments", text: review.lines.schedule },
  ];
  return (
    <ol className="divide-y divide-border-hairline">
      {rows.map((r, i) => (
        <li key={r.key} className="flex items-start justify-between gap-3 py-2">
          <span className="min-w-0">
            <span className="block text-label-md font-semibold text-ink-muted">
              {i + 1}. {r.title}
            </span>
            <span className="block text-body-md wrap-anywhere">{r.text}</span>
          </span>
          <a
            href={`#${anchor(r.key)}`}
            className="inline-flex min-h-11 shrink-0 items-center text-label-lg font-semibold text-action-emphasis underline underline-offset-4"
          >
            Change<span className="sr-only"> {r.title.toLowerCase()}</span>
          </a>
        </li>
      ))}
    </ol>
  );
}

/** Contract, what counts as paid once recorded, and what's left. */
function ReviewFigures({ review, money }: { review: BookingReview; money: (n: number) => string }) {
  const rows: { label: string; value: string; testId: string }[] = [];
  if (review.currentMinor !== null)
    rows.push({
      label: "Current total",
      value: money(review.currentMinor),
      testId: "review-current",
    });
  rows.push({
    label: review.currentMinor === null ? "Contract total" : "New total",
    value: review.contractMinor === null ? "Not entered" : money(review.contractMinor),
    testId: "review-total",
  });
  if (review.movedMinor > 0)
    rows.push({
      label: "Moves from your planned cost",
      value: money(review.movedMinor),
      testId: "review-moved",
    });
  if (review.depositMinor > 0)
    rows.push({
      label: "Paid already",
      value: money(review.depositMinor),
      testId: "review-deposit",
    });
  rows.push({ label: "Paid so far", value: money(review.paidMinor), testId: "review-paid" });
  rows.push({
    label: "Still to pay",
    value: review.stillToPayMinor === null ? "—" : money(review.stillToPayMinor),
    testId: "review-still",
  });
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1">
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <dt className="text-body-md text-ink-muted">{r.label}</dt>
          <dd data-testid={r.testId} className="text-right text-body-md font-semibold tabular-nums">
            {r.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * One form for booking and for amending. Nothing is recorded until the confirmation box is ticked,
 * and the server re-checks every figure. A new booking can also create its budget cost and record a
 * deposit already paid, in the same transaction. With `review`, the form is split into numbered
 * sections with a live summary and a review of the result before the one Record action.
 */
export function BookingForm({
  action,
  workspaceId,
  currency,
  costs,
  defaults,
  hidden,
  submitLabel,
  pendingLabel,
  confirmLabel,
  cancelHref,
  newCost,
  depositToday,
  review: reviewOffer,
}: {
  action: Action;
  workspaceId: string;
  currency: string;
  costs: readonly CostOption[];
  defaults: Record<string, string>;
  hidden: Record<string, string | number>;
  submitLabel: string;
  pendingLabel: string;
  confirmLabel: string;
  cancelHref: string;
  newCost?: NewCostOffer;
  /** The wedding's today; set to offer "Paid anything already?". */
  depositToday?: string;
  review?: BookingReviewOffer;
}) {
  const uid = useId();
  const [keyBase] = useState(() => crypto.randomUUID());
  const [state, formAction, pending] = useTrayActionState(action, idle);
  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const v = (k: string) => echoed?.[k] ?? defaults[k] ?? "";
  const canCreate = newCost !== undefined;
  const initialMode =
    canCreate && costs.length > 0
      ? v("coverMode") === "new" || v("coverMode") === "existing"
        ? (v("coverMode") as "new" | "existing")
        : newCost.defaultMode
      : canCreate
        ? "new"
        : "existing";
  const [mode, setMode] = useState<"new" | "existing">(initialMode);
  // What has been typed, read on every input. Before the first keystroke, the defaults.
  const [typed, setTyped] = useState<Record<string, string> | null>(null);
  const dirty = useRef(false);
  const onInput = (e: FormEvent<HTMLFormElement>) => {
    dirty.current = true;
    const next: Record<string, string> = {};
    new FormData(e.currentTarget).forEach((value, key) => {
      if (typeof value === "string") next[key] = value;
    });
    setTyped(next);
  };
  // Before the first keystroke the new cost's fields show their offered defaults; read them so.
  const shownDefault = (k: string) =>
    k === "newCostName"
      ? v(k) || (newCost?.defaultName ?? "")
      : k === "newCostCategory"
        ? v(k) || (newCost?.defaultCategory ?? "")
        : v(k);
  const get: Get = (k) => (typed ? (typed[k] ?? "") : shownDefault(k));

  const money = (n: number) => formatMinor(n, currency);
  const amending = reviewOffer?.current !== undefined;
  const anchor = (k: string) => `${uid}-${k}`;
  const extraSchedule = Array.from({ length: INSTALLMENT_ROWS }, (_, n) => n)
    .slice(2)
    .some((n) => v(`dueOn${n}`) !== "" || v(`instAmount${n}`) !== "" || errors[`dueOn${n}`]);
  const extraCosts = Array.from({ length: ALLOCATION_ROWS }, (_, n) => n)
    .slice(1)
    .some(
      (n) => v(`allocItem${n}`) !== "" || v(`allocAmount${n}`) !== "" || errors[`allocItem${n}`],
    );
  const paidLabel = (c: CostOption) =>
    c.hasPayments
      ? `${c.label} · ${c.paidMinor ? `${money(c.paidMinor)} paid, moves` : "its payments move"} to this booking`
      : c.label;

  const allocRow = (n: number) => (
    <div key={n} className="grid gap-3 sm:grid-cols-2">
      <SelectField
        // A refused submit resets selects to their first render; remount to keep the choice.
        key={`${n}:${v(`allocItem${n}`)}`}
        label={n === 0 ? "Which planned cost?" : `Cost ${n + 1}`}
        name={`allocItem${n}`}
        defaultValue={v(`allocItem${n}`)}
        error={errors[`allocItem${n}`]}
      >
        <option value="">{n === 0 ? "Choose a cost" : "None"}</option>
        {costs.map((c) => (
          <option key={c.id} value={c.id}>
            {paidLabel(c)}
          </option>
        ))}
      </SelectField>
      <TextField
        label={`Amount (${currency})`}
        hint={n === 0 ? "Leave blank when this one cost covers the whole total." : undefined}
        name={`allocAmount${n}`}
        inputMode="decimal"
        autoComplete="off"
        defaultValue={v(`allocAmount${n}`)}
        error={errors[`allocAmount${n}`]}
      />
    </div>
  );

  const scheduleRow = (n: number) => (
    <div key={n} className="grid gap-3 sm:grid-cols-3">
      <TextField
        label={`Due date ${n + 1}`}
        name={`dueOn${n}`}
        type="date"
        defaultValue={v(`dueOn${n}`)}
        error={errors[`dueOn${n}`]}
      />
      <TextField
        label={`Amount due (${currency})`}
        name={`instAmount${n}`}
        inputMode="decimal"
        autoComplete="off"
        placeholder={n === 0 ? "e.g. 2500" : undefined}
        defaultValue={v(`instAmount${n}`)}
        error={errors[`instAmount${n}`]}
      />
      <TextField
        label="Label"
        name={`instLabel${n}`}
        autoComplete="off"
        maxLength={80}
        placeholder={n === 0 ? "e.g. Deposit" : undefined}
        defaultValue={v(`instLabel${n}`)}
        error={errors[`instLabel${n}`]}
      />
    </div>
  );

  const shown = scheduleTotals(get, currency);
  const scheduleNote =
    shown.rows === 0
      ? null
      : shown.amount === null
        ? `Scheduled so far: ${money(shown.scheduled)}.`
        : shown.scheduled === shown.amount
          ? `Scheduled ${money(shown.scheduled)} of ${money(shown.amount)}. That's the whole total.`
          : shown.scheduled < shown.amount
            ? `Scheduled ${money(shown.scheduled)} of ${money(shown.amount)}. ${money(shown.amount - shown.scheduled)} has no due date yet.`
            : `Scheduled ${money(shown.scheduled)}, which is ${money(shown.scheduled - shown.amount)} more than the total of ${money(shown.amount)}.`;

  const cardClass =
    "flex min-h-11 cursor-pointer items-start gap-3 rounded-control border border-border-control bg-surface p-3 has-checked:border-action-primary has-checked:bg-selected-subtle has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus";

  const agreementFields = (
    <>
      <TextField
        label={`Total you're committing to (${currency})`}
        hint="The amount in the signed or agreed contract. Taxes and fees you know are included go here too."
        name="amount"
        required
        inputMode="decimal"
        autoComplete="off"
        placeholder="e.g. 12000"
        defaultValue={v("amount")}
        error={errors.amount}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Date signed or agreed"
          hint="Optional."
          name="signedOn"
          type="date"
          defaultValue={v("signedOn")}
          error={errors.signedOn}
        />
        <TextField
          label="Name of this booking"
          hint="How it appears in your bookings."
          name="title"
          required
          maxLength={160}
          autoComplete="off"
          placeholder="e.g. Venue contract"
          defaultValue={v("title")}
          error={errors.title}
        />
      </div>
    </>
  );

  const existingPanel =
    costs.length === 0 ? (
      <p className="text-body-md text-ink-muted">
        Every planned cost is already covered by a booking. Add another on the budget page first.
      </p>
    ) : (
      <>
        {allocRow(0)}
        <details open={extraCosts}>
          <summary className="min-h-11 cursor-pointer py-2 text-label-lg font-semibold text-action-emphasis">
            Split across more costs
          </summary>
          <div className="mt-3 space-y-4">
            <p className="text-body-sm text-ink-muted">The amounts must add up to the total.</p>
            {Array.from({ length: ALLOCATION_ROWS }, (_, n) => n)
              .slice(1)
              .map(allocRow)}
          </div>
        </details>
        {costs.some((c) => c.hasPayments) && (
          <p className="text-body-sm text-ink-muted">
            Payments already recorded on a cost you pick move to this booking, so they&apos;re
            counted once.
          </p>
        )}
      </>
    );

  const newPanel = newCost && (
    <div className="space-y-4 rounded-card border border-border-hairline p-4">
      <p className="text-body-md">
        We&apos;ll add it to your budget as a cost for the total above, marked{" "}
        <strong>Added when you booked</strong>. You can edit it on the budget page any time.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Cost name"
          name="newCostName"
          required
          maxLength={160}
          autoComplete="off"
          defaultValue={v("newCostName") || newCost.defaultName}
          error={errors.newCostName}
        />
        <SelectField
          key={`cat:${v("newCostCategory")}`}
          label="Budget category"
          name="newCostCategory"
          defaultValue={v("newCostCategory") || newCost.defaultCategory}
          error={errors.newCostCategory}
        >
          {newCost.categories.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </SelectField>
      </div>
    </div>
  );

  const budgetFields = (
    <>
      <p className="text-body-md text-ink-muted">
        A booking counts once in your budget, as the cost it covers.
      </p>
      {canCreate && costs.length > 0 && (
        <div
          role="radiogroup"
          aria-label="How this booking appears in your budget"
          className="grid gap-2 sm:grid-cols-2"
        >
          <label className={cardClass}>
            <input
              type="radio"
              name="coverMode"
              value="existing"
              checked={mode === "existing"}
              onChange={() => setMode("existing")}
              className="mt-0.5 size-5 shrink-0 accent-action-secondary"
            />
            <span className="min-w-0">
              <span className="block text-body-md font-semibold">It replaces a cost I planned</span>
              <span className="block text-body-sm text-ink-muted">
                Your estimate becomes this booking.
              </span>
            </span>
          </label>
          <label className={cardClass}>
            <input
              type="radio"
              name="coverMode"
              value="new"
              checked={mode === "new"}
              onChange={() => setMode("new")}
              className="mt-0.5 size-5 shrink-0 accent-action-secondary"
            />
            <span className="min-w-0">
              <span className="block text-body-md font-semibold">Add it as a new cost</span>
              <span className="block text-body-sm text-ink-muted">
                For something you hadn&apos;t budgeted yet.
              </span>
            </span>
          </label>
        </div>
      )}
      {canCreate && costs.length === 0 && <input type="hidden" name="coverMode" value="new" />}
      {/* Both stay mounted so switching back keeps what was typed; the server reads only the
          chosen mode's fields. */}
      {newPanel && <div hidden={mode !== "new"}>{newPanel}</div>}
      {(!canCreate || costs.length > 0) && (
        <div hidden={mode !== "existing"} className="space-y-4">
          {existingPanel}
        </div>
      )}
    </>
  );

  const scheduleFields = (
    <>
      <p className="text-body-md text-ink-muted">
        When money is due. This is a plan, not a record of payment.
      </p>
      {[0, 1].map(scheduleRow)}
      <details open={extraSchedule}>
        <summary className="min-h-11 cursor-pointer py-2 text-label-lg font-semibold text-action-emphasis">
          More due dates
        </summary>
        <div className="mt-3 space-y-4">{[2, 3, 4, 5].map(scheduleRow)}</div>
      </details>
      <p
        aria-live="polite"
        data-testid="schedule-total"
        className="min-h-6 text-body-md font-semibold"
      >
        {scheduleNote}
      </p>
    </>
  );

  const depositFields = depositToday && (
    <>
      <p className="text-body-md text-ink-muted">
        If you paid a deposit when you signed, record it here. Leave it blank if not.
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField
          label={`Amount paid (${currency})`}
          name="depositAmount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="e.g. 2500"
          defaultValue={v("depositAmount")}
          error={errors.depositAmount}
        />
        <TextField
          label="Date paid"
          name="depositOn"
          type="date"
          max={depositToday}
          defaultValue={v("depositOn") || depositToday}
          error={errors.depositOn}
        />
        <TextField
          label="How you paid"
          hint="Optional, like “check”."
          name="depositMethod"
          autoComplete="off"
          maxLength={60}
          defaultValue={v("depositMethod")}
          error={errors.depositMethod}
        />
      </div>
    </>
  );

  const confirmAndSubmit = (
    <>
      <div className="space-y-2">
        <label htmlFor={`${uid}-confirm`} className="flex min-h-11 items-start gap-3 text-body-md">
          <input
            id={`${uid}-confirm`}
            type="checkbox"
            name="confirm"
            value="yes"
            defaultChecked={v("confirm") === "yes"}
            aria-invalid={errors.confirm ? true : undefined}
            className="mt-1 size-5 shrink-0 accent-action-secondary"
          />
          <span>{confirmLabel}</span>
        </label>
        {errors.confirm && (
          <p role="alert" className="text-body-sm text-danger">
            {errors.confirm}
          </p>
        )}
      </div>
      <p className="text-body-sm text-ink-muted">
        This only records your booking here. Nothing is sent to the vendor and no money moves.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? pendingLabel : submitLabel}
        </Button>
        <Link
          href={cancelHref}
          className={buttonClasses({ variant: "quiet" })}
          onClick={(e) => {
            if (
              reviewOffer &&
              dirty.current &&
              !window.confirm(
                amending
                  ? "Leave without saving? Your changes here will be lost."
                  : "Leave without recording? What you've entered here will be lost.",
              )
            )
              e.preventDefault();
          }}
        >
          Cancel
        </Link>
      </div>
      <div aria-live="polite" className="min-h-6">
        {state.status === "error" && (
          <p role="alert" className="text-body-md text-danger">
            {state.message}
          </p>
        )}
      </div>
    </>
  );

  const hiddenInputs = (
    <>
      {Object.entries({ workspaceId, ...hidden }).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <input type="hidden" name="idempotencyKey" value={keyBase} />
    </>
  );

  if (!reviewOffer) {
    return (
      <form action={formAction} onInput={onInput} className="space-y-8" noValidate>
        {hiddenInputs}
        <fieldset className="space-y-4">
          <legend className="text-title">The agreement</legend>
          {agreementFields}
        </fieldset>
        <fieldset className="space-y-4">
          <legend className="text-title">Your budget</legend>
          {budgetFields}
        </fieldset>
        <fieldset className="space-y-4">
          <legend className="text-title">Payment schedule</legend>
          {scheduleFields}
        </fieldset>
        {depositFields && (
          <fieldset className="space-y-4">
            <legend className="text-title">Paid anything already?</legend>
            {depositFields}
          </fieldset>
        )}
        {confirmAndSubmit}
      </form>
    );
  }

  const review = reviewBooking(
    readDraft(get, mode, costs, currency),
    { today: reviewOffer.today, quoteMinor: reviewOffer.quoteMinor, current: reviewOffer.current },
    { money, date: (d) => formatDateOnly(d) },
  );
  const status =
    review.warnings === 0
      ? "Ready to review"
      : `${review.warnings} ${review.warnings === 1 ? "thing" : "things"} to check`;
  const nextDue = review.nextDue && (
    <p className="text-body-md" data-testid="review-next">
      Next payment: <strong>{money(review.nextDue.amountMinor)}</strong>
      {review.nextDue.label ? ` (${review.nextDue.label})` : ""} due{" "}
      {formatDateOnly(review.nextDue.dueOn)}.
    </p>
  );

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start lg:gap-10">
      <div className="min-w-0 space-y-6">
        {/* Phone: a compact summary that opens to every section's state and a way back to it. */}
        <details
          className="group rounded-card border border-border-hairline bg-surface px-4 lg:hidden"
          data-testid="booking-summary-compact"
        >
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2 text-body-md [&::-webkit-details-marker]:hidden">
            <span className="min-w-0">
              <span className="font-semibold">Summary</span>
              <span className="text-ink-muted">
                {" "}
                · {review.lines.agreement} · {status}
              </span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className="size-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
            />
          </summary>
          <div className="pb-3">
            <SummaryRows review={review} anchor={anchor} />
          </div>
        </details>

        <form action={formAction} onInput={onInput} className="space-y-10" noValidate>
          {hiddenInputs}
          <fieldset className="space-y-4">
            <SectionLegend n={1} title={SECTIONS[0].title} id={anchor("agreement")} />
            {reviewOffer.lead}
            {agreementFields}
          </fieldset>
          <fieldset className="space-y-4">
            <SectionLegend n={2} title={SECTIONS[1].title} id={anchor("budget")} />
            {budgetFields}
          </fieldset>
          <fieldset className="space-y-4">
            <SectionLegend n={3} title={SECTIONS[2].title} id={anchor("schedule")} />
            {scheduleFields}
            {depositFields && (
              <div
                role="group"
                aria-labelledby={anchor("paid")}
                className="space-y-4 border-t border-border-hairline pt-6"
              >
                <h3 id={anchor("paid")} className="text-label-lg font-semibold">
                  Paid anything already?
                </h3>
                {depositFields}
              </div>
            )}
          </fieldset>
          <section aria-labelledby={anchor("review")} className="space-y-4">
            <h2 id={anchor("review")} className="flex scroll-mt-20 items-center gap-3 text-title">
              <span
                aria-hidden="true"
                className="grid size-7 shrink-0 place-items-center rounded-full bg-action-secondary font-sans text-label-md font-semibold text-on-action-secondary"
              >
                4
              </span>
              {amending ? "Review and save" : SECTIONS[3].title}
            </h2>
            <div
              className="space-y-3 rounded-card border border-border-hairline bg-surface p-4"
              data-testid="booking-review"
            >
              <p className="text-label-lg font-semibold">
                {amending ? "When you save it" : "When you record it"}
              </p>
              <ReviewFigures review={review} money={money} />
              {nextDue}
              <div className="border-t border-border-hairline pt-2 lg:hidden">
                <SummaryRows review={review} anchor={anchor} />
              </div>
            </div>
            <ImpactPreview
              title={amending ? "Before you save" : "Before you record"}
              items={review.checks}
              testId="booking-checks"
              live={false}
            />
            {confirmAndSubmit}
          </section>
        </form>
      </div>

      {/* Desktop: the same summary beside the form, kept in view. */}
      <aside
        aria-label="Booking summary"
        className="sticky top-6 hidden space-y-3 rounded-card border border-border-hairline bg-surface p-4 lg:block"
        data-testid="booking-summary"
      >
        <h2 className="text-title">Summary</h2>
        <p
          className={cn(
            "text-label-lg font-semibold",
            review.warnings === 0 ? "text-ink-muted" : "text-danger",
          )}
        >
          {status}
        </p>
        <SummaryRows review={review} anchor={anchor} />
        <div className="border-t border-border-hairline pt-3">
          <ReviewFigures review={review} money={money} />
        </div>
        {nextDue}
        <a
          href={`#${anchor("review")}`}
          className="inline-flex min-h-11 items-center text-label-lg font-semibold text-action-emphasis underline underline-offset-4"
        >
          Go to review
        </a>
      </aside>
    </div>
  );
}
