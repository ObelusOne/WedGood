"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { useTrayActionState, TrayFooter } from "@/components/ui/tray";
import { cancellationOutcome } from "@/domain/ledger/cancellation";
import { formatMinor } from "@/domain/money/money";
import { minorToMajorInput, parseMajorToMinor } from "@/domain/wedding/settings";
import {
  cancelBooking,
  restoreCancelledCost,
  setCancellationOwed,
  voidBooking,
  type LedgerActionState,
} from "@/server/ledger/actions";

const idle: LedgerActionState = { status: "idle" };
type Ids = { workspaceId: string; commitmentId: string; version: number };

function Feedback({ state }: { state: LedgerActionState }) {
  return (
    <div aria-live="polite" className="min-h-6">
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
    </div>
  );
}

function IdFields({ ids }: { ids: Ids }) {
  return (
    <>
      <input type="hidden" name="workspaceId" value={ids.workspaceId} />
      <input type="hidden" name="commitmentId" value={ids.commitmentId} />
      <input type="hidden" name="version" value={ids.version} />
    </>
  );
}

/**
 * Cancel a booking (FLOW-6): the couple confirms what they still owe or lose (prefilled with what's
 * been paid), or says they don't know yet. The preview updates as they type and says exactly what
 * changes. Nothing is sent to the vendor.
 */
export function CancelBookingForm({
  ids,
  currency,
  vendorName,
  contractMinor,
  paidMinor,
  scheduledUnpaidMinor,
  createdCosts,
  otherCostCount,
  placedEvents,
}: {
  ids: Ids;
  currency: string;
  vendorName: string;
  contractMinor: number;
  paidMinor: number;
  /** Scheduled payments not yet covered; they stop counting. */
  scheduledUnpaidMinor: number;
  /** Costs this booking created. Removed with it unless the couple keeps one; undoable later. */
  createdCosts: readonly { id: string; name: string }[];
  /** How many other costs (ones the couple added themselves) the booking covered. */
  otherCostCount: number;
  /** Events held at this venue; their place is left as it is. */
  placedEvents: readonly string[];
}) {
  const [state, action, pending] = useTrayActionState(cancelBooking, idle);
  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const money = (n: number) => formatMinor(n, currency);
  const [mode, setMode] = useState<"known" | "unknown">(
    echoed?.owedMode === "unknown" ? "unknown" : "known",
  );
  const [owedText, setOwedText] = useState(echoed?.owed ?? minorToMajorInput(paidMinor, currency));
  const parsed = parseMajorToMinor(owedText.trim(), currency);
  const owedMinor =
    mode === "unknown" ? null : typeof parsed === "number" && parsed >= 0 ? parsed : undefined;
  const outcome =
    owedMinor === undefined ? null : cancellationOutcome({ contractMinor, paidMinor, owedMinor });
  // Removed by default, so a cancelled vendor is not counted twice (the amount kept plus the cost).
  const [keptIds, setKeptIds] = useState<ReadonlySet<string>>(new Set());
  const removed = createdCosts.filter((c) => !keptIds.has(c.id));
  const kept = createdCosts.filter((c) => keptIds.has(c.id));
  const names = (list: readonly { name: string }[]) => list.map((c) => `“${c.name}”`).join(", ");
  const toggleKept = (id: string, remove: boolean) =>
    setKeptIds((prev) => {
      const next = new Set(prev);
      if (remove) next.delete(id);
      else next.add(id);
      return next;
    });
  const card =
    "flex min-h-11 cursor-pointer items-start gap-3 rounded-control border border-border-control bg-surface p-3 has-checked:border-action-primary has-checked:bg-selected-subtle has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus";

  return (
    <form action={action} className="space-y-5" noValidate>
      <IdFields ids={ids} />
      <p className="text-body-md">
        Use this when the booking with {vendorName} is called off. You&apos;ve paid{" "}
        <strong>{money(paidMinor)}</strong> of {money(contractMinor)}.
      </p>
      <fieldset className="space-y-2">
        <legend className="text-label-lg font-semibold">
          What do you still owe or lose under the cancellation?
        </legend>
        <p className="text-body-sm text-ink-muted">
          Non-refundable deposits and cancellation fees. Check your contract.
        </p>
        <label className={card}>
          <input
            type="radio"
            name="owedMode"
            value="known"
            checked={mode === "known"}
            onChange={() => setMode("known")}
            className="mt-0.5 size-5 shrink-0 accent-action-secondary"
          />
          <span className="min-w-0 grow space-y-2">
            <span className="block text-body-md font-semibold">I know the amount</span>
            {mode === "known" && (
              <TextField
                label={`Still owed or kept (${currency})`}
                hint="Starts at what you've paid. Enter 0 if they keep nothing."
                name="owed"
                inputMode="decimal"
                autoComplete="off"
                value={owedText}
                onChange={(e) => setOwedText(e.currentTarget.value)}
                error={errors.owed}
              />
            )}
          </span>
        </label>
        <label className={card}>
          <input
            type="radio"
            name="owedMode"
            value="unknown"
            checked={mode === "unknown"}
            onChange={() => setMode("unknown")}
            className="mt-0.5 size-5 shrink-0 accent-action-secondary"
          />
          <span className="min-w-0">
            <span className="block text-body-md font-semibold">Not known yet</span>
            <span className="block text-body-sm text-ink-muted">
              Your forecast holds the whole contract until you add the final amount. It isn&apos;t
              counted as owed.
            </span>
          </span>
        </label>
        {errors.owedMode && <p className="text-body-sm text-danger">{errors.owedMode}</p>}
      </fieldset>

      <section
        aria-labelledby="cancel-preview"
        aria-live="polite"
        className="space-y-2 rounded-card border border-border-hairline p-4"
        data-testid="cancel-preview"
      >
        <h3 id="cancel-preview" className="text-label-lg font-semibold">
          What changes
        </h3>
        <ul className="list-disc space-y-1 pl-5 text-body-sm">
          {outcome && !outcome.known ? (
            <li>
              Cancellation amount not confirmed. Your forecast holds{" "}
              <strong>{money(outcome.unconfirmedMinor)}</strong> for {vendorName}, the whole
              contract, until you add the final amount. It isn&apos;t a bill: nothing is due or
              expected back until then.
            </li>
          ) : outcome ? (
            <li>
              Your budget keeps <strong>{money(outcome.keptMinor)}</strong> for {vendorName}.
              {outcome.stillToPayMinor > 0 && ` ${money(outcome.stillToPayMinor)} is still to pay.`}
              {outcome.expectedBackMinor > 0 &&
                ` You expect ${money(outcome.expectedBackMinor)} back; record it as a refund when it arrives.`}
              {outcome.stillToPayMinor === 0 &&
                outcome.expectedBackMinor === 0 &&
                " Nothing more is due and nothing is expected back."}
            </li>
          ) : (
            <li>Enter an amount to see what your budget keeps.</li>
          )}
          <li>Payments you&apos;ve recorded stay in your budget.</li>
          {scheduledUnpaidMinor > 0 && (
            <li>{money(scheduledUnpaidMinor)} of scheduled payments stop counting.</li>
          )}
          {removed.length > 0 && (
            <li>
              {names(removed)} {removed.length === 1 ? "is" : "are"} removed from your budget. You
              can bring {removed.length === 1 ? "it" : "them"} back from this booking.
            </li>
          )}
          {kept.length > 0 && (
            <li>
              {names(kept)} {kept.length === 1 ? "stays" : "stay"} in your budget as planned, free
              for a new booking. Your forecast counts {kept.length === 1 ? "it" : "them"} as well as
              what it keeps for {vendorName}.
            </li>
          )}
          {otherCostCount > 0 && (
            <li>
              {createdCosts.length > 0 ? "The other costs" : "The costs"} it covered are free for a
              new booking.
            </li>
          )}
          <li>{vendorName} moves to Cancelled.</li>
          {placedEvents.length > 0 && (
            <li>
              {placedEvents.join(", ")} {placedEvents.length === 1 ? "is" : "are"} still held at{" "}
              {vendorName}. Change the place on the event page.
            </li>
          )}
          <li>Nothing is sent to {vendorName} and no money moves.</li>
        </ul>
      </section>

      {createdCosts.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="text-label-lg font-semibold">Costs this booking added</legend>
          <p className="text-body-sm text-ink-muted">
            Removed with the booking, so {vendorName} isn&apos;t counted twice. Untick one to keep
            it for a replacement. You can bring a removed cost back later.
          </p>
          {createdCosts.map((c) => (
            <label key={c.id} className="flex min-h-11 items-center gap-3 text-body-md">
              <input
                type="checkbox"
                name="archive"
                value={c.id}
                checked={!keptIds.has(c.id)}
                onChange={(e) => toggleKept(c.id, e.currentTarget.checked)}
                className="size-5 shrink-0 accent-action-secondary"
              />
              Remove “{c.name}”
            </label>
          ))}
          {errors.archive && <p className="text-body-sm text-danger">{errors.archive}</p>}
        </fieldset>
      )}

      <TextField
        label="Note"
        hint="Optional, like what happened."
        name="reason"
        maxLength={200}
        autoComplete="off"
        defaultValue={echoed?.reason ?? ""}
        error={errors.reason}
      />
      <TrayFooter>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Cancelling…" : "Cancel the booking"}
        </Button>
        <Feedback state={state} />
      </TrayFooter>
    </form>
  );
}

/** Entered by mistake (FLOW-6): only when nothing on the booking still counts. */
export function VoidBookingForm({ ids, blocker }: { ids: Ids; blocker: string | null }) {
  const [state, action, pending] = useTrayActionState(voidBooking, idle);
  if (blocker) return <p className="text-body-md">{blocker}</p>;
  return (
    <form action={action} className="space-y-4" noValidate>
      <IdFields ids={ids} />
      <p className="text-body-md">
        For a booking recorded by mistake. It stays in the history, marked as a mistake, and stops
        counting. The costs it covered are freed, a cost it added is removed, and the venue or
        vendor goes back to Considering.
      </p>
      <TextField
        label="Why was this a mistake?"
        name="reason"
        required
        maxLength={200}
        autoComplete="off"
        defaultValue={state.status === "error" ? (state.values.reason ?? "") : ""}
        error={state.status === "error" ? state.fieldErrors.reason : undefined}
      />
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Saving…" : "Mark as entered by mistake"}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

/** Records or corrects what a cancelled booking still owes. */
export function CancellationOwedForm({
  ids,
  currency,
  current,
}: {
  ids: Ids;
  currency: string;
  current: string;
}) {
  const [state, action, pending] = useTrayActionState(setCancellationOwed, idle);
  return (
    <form action={action} className="space-y-4" noValidate>
      <IdFields ids={ids} />
      <TextField
        label={`Still owed or kept (${currency})`}
        hint="Non-refundable amounts and fees under the cancellation. 0 if they keep nothing."
        name="owed"
        required
        inputMode="decimal"
        autoComplete="off"
        defaultValue={state.status === "error" ? (state.values.owed ?? "") : current}
        error={state.status === "error" ? state.fieldErrors.owed : undefined}
      />
      <TrayFooter>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        <Feedback state={state} />
      </TrayFooter>
    </form>
  );
}

/**
 * Undo for a cost removed with a cancellation: it comes back as an ordinary planned cost, free for a
 * replacement booking, and counts in the forecast again.
 */
export function RestoreCostForm({
  workspaceId,
  commitmentId,
  itemId,
  name,
}: {
  workspaceId: string;
  commitmentId: string;
  itemId: string;
  name: string;
}) {
  const [state, action, pending] = useTrayActionState(restoreCancelledCost, idle);
  return (
    <form action={action} className="space-y-1">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="commitmentId" value={commitmentId} />
      <input type="hidden" name="itemId" value={itemId} />
      <Button
        type="submit"
        variant="outline"
        size="sm"
        disabled={pending}
        aria-label={`Bring back “${name}”`}
      >
        {pending ? "Bringing back…" : "Bring back"}
      </Button>
      {/* No reserved height: the row stays aligned until there is an error to show. */}
      <div aria-live="polite">
        {state.status === "error" && (
          <p role="alert" className="text-body-sm text-danger">
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
