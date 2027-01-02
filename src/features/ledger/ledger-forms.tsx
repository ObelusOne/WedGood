"use client";

import { RichNoteField } from "@/components/ui/rich-note-field";
import { useActionState, useState, type ReactNode } from "react";
import { useTrayActionState, useTrayComplete, TrayFooter } from "@/components/ui/tray";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { ImpactPreview } from "@/components/ui/impact-preview";
import { paymentImpact, type PaymentTarget } from "@/domain/ledger/payment-impact";
import { formatMinor } from "@/domain/money/money";
import { parseMajorToMinor } from "@/domain/wedding/settings";
import type { CostOption } from "./booking-form";
import {
  createInvoice,
  recordPayment,
  voidInvoice,
  voidPayment,
  type LedgerActionState,
} from "@/server/ledger/actions";

const idle: LedgerActionState = { status: "idle" };
/**
 * A form that clears after a save. The count of saves travels with the result, so the fresh form and
 * the "saved" message arrive in the same render and never pick up the values of an earlier refused try.
 */
type FormRun = { state: LedgerActionState; created: number };

/** Inline errors and, outside a tray, the success line (in a tray the toast says it instead). */
function Feedback({ state, showOk = true }: { state: LedgerActionState; showOk?: boolean }) {
  return (
    <div aria-live="polite" className="min-h-6">
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
      {showOk && state.status === "ok" && (
        <p className="text-body-md text-action-secondary">{state.message}</p>
      )}
    </div>
  );
}

function Hidden({ values }: { values: Record<string, string | number> }) {
  return Object.entries(values).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
}

// ---------------------------------------------------------------- payments

/** Records a payment or refund that already happened. Target: a booking, or a choice of unbooked costs. */
export function PaymentForm({
  workspaceId,
  commitmentId,
  costs,
  invoices,
  currency,
  today,
  idPrefix,
  defaultKind = "charge",
  impact,
  defaults,
  lead,
}: {
  workspaceId: string;
  commitmentId?: string;
  costs?: readonly CostOption[];
  /** Invoices on this booking a payment can name. Only offered on a booking. */
  invoices?: readonly CostOption[];
  currency: string;
  today: string;
  idPrefix: string;
  /** Preselects "What happened?", e.g. a refund opened from "Record a refund". */
  defaultKind?: "charge" | "refund";
  /** The booking's figures, to review what this payment or refund changes before it is recorded. */
  impact?: PaymentTarget | undefined;
  /**
   * Values a receipt filled in (INTAKE-7), for the first payment only: once one is recorded the
   * form starts empty, so the same receipt isn't offered twice.
   */
  defaults?: Record<string, string> | undefined;
  /** Shown first: where the filled values came from. */
  lead?: ReactNode;
}) {
  const [keyBase] = useState(() => crypto.randomUUID());
  const complete = useTrayComplete();
  const [{ state, created }, formAction, pending] = useActionState(
    async (prev: FormRun, form: FormData): Promise<FormRun> => {
      const next = await recordPayment(prev.state, form);
      if (next.status === "ok") complete?.(next.message);
      return { state: next, created: next.status === "ok" ? prev.created + 1 : prev.created };
    },
    { state: idle, created: 0 },
  );
  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const filled = created === 0 ? (defaults ?? {}) : {};
  const v = (k: string, d = "") => echoed?.[k] ?? filled[k] ?? d;
  // What has been typed, for the review. Reset with the form after each save.
  const [typed, setDraft] = useState<{ run: number; kind: string; amount: string } | null>(null);
  const draft = typed?.run === created ? typed : null;
  const kind = (draft?.kind ?? v("kind", defaultKind)) === "refund" ? "refund" : "charge";
  const parsed = parseMajorToMinor((draft?.amount ?? v("amount")).trim(), currency);
  const review =
    impact &&
    paymentImpact(
      impact,
      { kind, amountMinor: typeof parsed === "number" && parsed > 0 ? parsed : null },
      (n) => formatMinor(n, currency),
    );
  return (
    <form
      action={formAction}
      className="space-y-4"
      noValidate
      key={`${idPrefix}-${created}`}
      onInput={(e) => {
        const data = new FormData(e.currentTarget);
        setDraft({
          run: created,
          kind: String(data.get("kind") ?? ""),
          amount: String(data.get("amount") ?? ""),
        });
      }}
    >
      {created === 0 && lead}
      <Hidden values={{ workspaceId }} />
      {commitmentId && <input type="hidden" name="commitmentId" value={commitmentId} />}
      <input type="hidden" name="idempotencyKey" value={`${keyBase}-${created}`} />
      {!commitmentId && (
        <SelectField
          key={`item:${v("itemId")}`}
          label="Which cost?"
          name="itemId"
          required
          defaultValue={v("itemId")}
          error={errors.itemId}
        >
          <option value="">Choose a cost</option>
          {(costs ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </SelectField>
      )}
      <SelectField
        key={`kind:${v("kind", defaultKind)}`}
        label="What happened?"
        name="kind"
        defaultValue={v("kind", defaultKind)}
        error={errors.kind}
      >
        <option value="charge">I paid money</option>
        <option value="refund">I got money back (refund)</option>
      </SelectField>
      {commitmentId && invoices && invoices.length > 0 && (
        <SelectField
          key={`invoice:${v("invoiceId")}`}
          label="Which invoice is this paying?"
          hint="Optional. Only for money you paid, not for a refund."
          name="invoiceId"
          defaultValue={v("invoiceId")}
          error={errors.invoiceId}
        >
          <option value="">Not for a specific invoice</option>
          {invoices.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
        </SelectField>
      )}
      <TextField
        label={`Amount (${currency})`}
        name="amount"
        required
        inputMode="decimal"
        autoComplete="off"
        placeholder="e.g. 2500"
        defaultValue={v("amount")}
        error={errors.amount}
      />
      <TextField
        label="Date the money moved"
        hint="Only record money that has already moved."
        name="paidOn"
        type="date"
        required
        max={today}
        defaultValue={v("paidOn", today)}
        error={errors.paidOn}
      />
      <TextField
        label="How you paid"
        hint="Optional, like “Visa ending 4242” or “check”. Don't enter full card or account numbers."
        name="method"
        autoComplete="off"
        maxLength={60}
        defaultValue={v("method")}
        error={errors.method}
      />
      <TextField
        label="Receipt or confirmation number"
        hint="Optional. Recording the same number twice is refused, which protects against double entry."
        name="externalRef"
        autoComplete="off"
        maxLength={120}
        defaultValue={v("externalRef")}
        error={errors.externalRef}
      />
      <RichNoteField
        label="Note"
        name="note"
        maxLength={500}
        defaultValue={v("note")}
        error={errors.note}
      />
      {review && (
        <ImpactPreview
          title="What this records"
          items={review}
          testId={`${idPrefix}-impact`}
          live={false}
        />
      )}
      <TrayFooter>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Recording…" : "Record this"}
        </Button>
        <Feedback state={state} showOk={complete === null} />
      </TrayFooter>
    </form>
  );
}

export function VoidPaymentForm({
  workspaceId,
  paymentId,
}: {
  workspaceId: string;
  paymentId: string;
}) {
  const [state, formAction, pending] = useTrayActionState(voidPayment, idle);
  const echoed = state.status === "error" ? state.values.reason : undefined;
  return (
    <form action={formAction} className="space-y-3" noValidate>
      <Hidden values={{ workspaceId, paymentId }} />
      <TextField
        label="Why was this a mistake?"
        hint="It stays in the history, marked as entered by mistake, and no longer counts."
        name="reason"
        required
        maxLength={200}
        autoComplete="off"
        defaultValue={echoed ?? ""}
        error={state.status === "error" ? state.fieldErrors.reason : undefined}
      />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? "Saving…" : "Mark as entered by mistake"}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

// ---------------------------------------------------------------- invoices

/** Records an invoice the vendor sent. It does not change the contract or the budget forecast. */
export function InvoiceForm({
  workspaceId,
  commitmentId,
  currency,
  idPrefix,
}: {
  workspaceId: string;
  commitmentId: string;
  currency: string;
  idPrefix: string;
}) {
  const [keyBase] = useState(() => crypto.randomUUID());
  const complete = useTrayComplete();
  const [{ state, created }, formAction, pending] = useActionState(
    async (prev: FormRun, form: FormData): Promise<FormRun> => {
      const next = await createInvoice(prev.state, form);
      if (next.status === "ok") complete?.(next.message);
      return { state: next, created: next.status === "ok" ? prev.created + 1 : prev.created };
    },
    { state: idle, created: 0 },
  );
  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const v = (k: string) => echoed?.[k] ?? "";
  return (
    <form action={formAction} className="space-y-4" noValidate key={`${idPrefix}-${created}`}>
      <Hidden values={{ workspaceId, commitmentId }} />
      <input type="hidden" name="idempotencyKey" value={`${keyBase}-${created}`} />
      <TextField
        label={`Amount on the invoice (${currency})`}
        name="amount"
        required
        inputMode="decimal"
        autoComplete="off"
        placeholder="e.g. 6000"
        defaultValue={v("amount")}
        error={errors.amount}
      />
      <TextField
        label="Invoice number"
        hint="Optional. The same number twice on one booking is refused, which protects against double entry."
        name="number"
        autoComplete="off"
        maxLength={60}
        defaultValue={v("number")}
        error={errors.number}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Date issued"
          hint="Optional."
          name="issuedOn"
          type="date"
          defaultValue={v("issuedOn")}
          error={errors.issuedOn}
        />
        <TextField
          label="Due date"
          hint="Optional."
          name="dueOn"
          type="date"
          defaultValue={v("dueOn")}
          error={errors.dueOn}
        />
      </div>
      <RichNoteField
        label="Note"
        name="note"
        maxLength={500}
        defaultValue={v("note")}
        error={errors.note}
      />
      <p className="text-body-sm text-ink-muted">
        An invoice is a request for money. It doesn&apos;t change what you&apos;ve committed to, and
        it isn&apos;t a payment.
      </p>
      <TrayFooter>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Adding…" : "Add this invoice"}
        </Button>
        <Feedback state={state} showOk={complete === null} />
      </TrayFooter>
    </form>
  );
}

export function VoidInvoiceForm({
  workspaceId,
  invoiceId,
}: {
  workspaceId: string;
  invoiceId: string;
}) {
  const [state, formAction, pending] = useTrayActionState(voidInvoice, idle);
  const echoed = state.status === "error" ? state.values.reason : undefined;
  return (
    <form action={formAction} className="space-y-3" noValidate>
      <Hidden values={{ workspaceId, invoiceId }} />
      <TextField
        label="Why was this a mistake?"
        hint="It stays in the history, marked as entered by mistake, and no longer counts. Payments that named it stay as payments on the booking."
        name="reason"
        required
        maxLength={200}
        autoComplete="off"
        defaultValue={echoed ?? ""}
        error={state.status === "error" ? state.fieldErrors.reason : undefined}
      />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? "Saving…" : "Mark as entered by mistake"}
      </Button>
      <Feedback state={state} />
    </form>
  );
}
