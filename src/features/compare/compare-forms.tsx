"use client";

import { useState } from "react";
import { RichNoteField } from "@/components/ui/rich-note-field";
import { useTrayActionState, TrayFooter } from "@/components/ui/tray";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { MAX_CRITERIA, MAX_WEIGHT, type Criterion } from "@/domain/comparison/evaluate";
import {
  archiveComparison,
  decideComparison,
  repriceComparison,
  saveRatings,
  updateComparison,
  type ComparisonActionState,
} from "@/server/comparisons/actions";
import { cn } from "@/lib/cn";
import { errorOf, Feedback } from "./feedback";

const idle: ComparisonActionState = { status: "idle" };

type Hidden = { workspaceId: string; comparisonId: string; version: number };
function HiddenFields({ workspaceId, comparisonId, version }: Hidden) {
  return (
    <>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="comparisonId" value={comparisonId} />
      <input type="hidden" name="version" value={version} />
    </>
  );
}

/** Scenario, criteria and weights. Two spare rows let people add criteria without extra clicks. */
export function SettingsForm({
  hidden,
  title,
  guestCount,
  criteria,
  acceptsUnknowns,
}: {
  hidden: Hidden;
  title: string;
  guestCount: number;
  criteria: Criterion[];
  acceptsUnknowns: boolean;
}) {
  const [state, action, pending] = useTrayActionState(updateComparison, idle);
  const err = errorOf(state);
  const spare = Math.max(0, Math.min(2, MAX_CRITERIA - criteria.length));
  const rows = [
    ...criteria.map((c) => ({ id: c.id, label: c.label, weight: String(c.weight) })),
    ...Array.from({ length: spare }, () => ({ id: "", label: "", weight: "" })),
  ];
  return (
    <form action={action} className="space-y-5" noValidate>
      <HiddenFields {...hidden} />
      <TextField
        label="Name"
        name="title"
        required
        defaultValue={title}
        error={err?.fieldErrors.title}
      />
      <TextField
        label="Guests to price for"
        name="guestCount"
        required
        inputMode="numeric"
        defaultValue={String(guestCount)}
        hint="Changing this reprices per-guest costs for every option."
        error={err?.fieldErrors.guestCount}
      />
      <fieldset className="space-y-3">
        <legend className="text-label-lg font-semibold">What matters to you</legend>
        <p className="text-body-sm text-ink-muted">
          Give each criterion a weight from 0 (ignore) to {MAX_WEIGHT} (matters most). These are
          starting suggestions; change them to fit you.
        </p>
        {rows.map((r, i) => (
          <div key={r.id || `new-${i}`} className="grid grid-cols-[1fr_6rem] gap-3">
            <input type="hidden" name="criterionId" value={r.id} />
            <TextField
              label={`Criterion ${i + 1}`}
              name="criterionLabel"
              defaultValue={r.label}
              maxLength={60}
            />
            <TextField
              label="Weight"
              name="criterionWeight"
              inputMode="numeric"
              defaultValue={r.weight}
            />
          </div>
        ))}
        {err?.fieldErrors.criteria && (
          <p role="alert" className="text-body-sm text-danger">
            {err.fieldErrors.criteria}
          </p>
        )}
      </fieldset>
      <label className="flex min-h-11 items-start gap-3 text-body-md">
        <input
          type="checkbox"
          name="acceptsUnknowns"
          defaultChecked={acceptsUnknowns}
          className="mt-1 size-5 shrink-0"
        />
        <span>
          Rank options even when some required costs are still unknown
          <span className="block text-body-sm text-ink-muted">
            Totals will still say they&apos;re incomplete.
          </span>
        </span>
      </label>
      <TrayFooter>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Saving…" : "Save settings"}
        </Button>
        <Feedback state={state} />
      </TrayFooter>
    </form>
  );
}

export function RatingsForm({
  hidden,
  criteria,
  options,
}: {
  hidden: Hidden;
  criteria: Criterion[];
  options: { id: string; label: string; ratings: Record<string, number> }[];
}) {
  const [state, action, pending] = useTrayActionState(saveRatings, idle);
  const err = errorOf(state);
  return (
    <form action={action} className="space-y-5" noValidate>
      <HiddenFields {...hidden} />
      {options.map((o) => (
        <fieldset key={o.id} className="space-y-3 rounded-card border border-border-hairline p-4">
          <legend className="px-1 font-serif text-headline-sm break-words">{o.label}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {criteria.map((c) => {
              const name = `rating:${o.id}:${c.id}`;
              const typed = err?.values[name];
              return (
                <TextField
                  key={c.id}
                  label={`${c.label} (0 to 100)`}
                  name={name}
                  inputMode="numeric"
                  defaultValue={
                    typeof typed === "string" ? typed : (o.ratings[c.id]?.toString() ?? "")
                  }
                />
              );
            })}
          </div>
        </fieldset>
      ))}
      <p className="text-body-sm text-ink-muted">
        Leave a box empty if you haven&apos;t judged it yet. Empty isn&apos;t the same as 0.
      </p>
      {err?.fieldErrors.ratings && (
        <p role="alert" className="text-body-sm text-danger">
          {err.fieldErrors.ratings}
        </p>
      )}
      <TrayFooter>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Saving…" : "Save ratings"}
        </Button>
        <Feedback state={state} />
      </TrayFooter>
    </form>
  );
}

export type PreferChoice = {
  proposalId: string;
  label: string;
  /** Warnings that must be acknowledged before this quote can be preferred. */
  warnings: string[];
  /** Why it can't be preferred here, when it can't. */
  blocked: string | null;
};

/**
 * One explicit preference among the quotes (RD-04C). The warnings of the quote picked must be
 * acknowledged; a preference books nothing and doesn't mark anyone as chosen.
 */
export function PreferForm({
  hidden,
  choices,
  current,
  idempotencyKey,
}: {
  hidden: Hidden;
  choices: PreferChoice[];
  current: string | null;
  idempotencyKey: string;
}) {
  const [state, action, pending] = useTrayActionState(decideComparison, idle);
  const err = errorOf(state);
  const typed = typeof err?.values.proposalId === "string" ? err.values.proposalId : null;
  const [picked, setPicked] = useState<string | null>(typed ?? current);
  // React resets a form after its action runs; remount the choices on each result so the quote
  // picked stays visibly picked after a refusal.
  const [seen, setSeen] = useState(state);
  const [round, setRound] = useState(0);
  if (state !== seen) {
    setSeen(state);
    setRound(round + 1);
  }
  const warnings = choices.find((c) => c.proposalId === picked)?.warnings ?? [];
  return (
    <form action={action} className="space-y-4" noValidate>
      <HiddenFields {...hidden} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <fieldset key={round} className="space-y-2">
        <legend className="mb-1 text-label-lg font-semibold">Which quote do you prefer?</legend>
        {choices.map((c) => (
          <label
            key={c.proposalId}
            className={cn(
              "flex min-h-11 items-start gap-3 rounded-control border border-border-hairline p-3",
              c.blocked ? "cursor-not-allowed text-ink-muted" : "cursor-pointer",
            )}
          >
            <input
              type="radio"
              name="proposalId"
              value={c.proposalId}
              disabled={c.blocked !== null}
              checked={picked === c.proposalId}
              onChange={() => setPicked(c.proposalId)}
              className="mt-0.5 size-5 shrink-0 accent-action-secondary"
            />
            <span className="min-w-0 wrap-anywhere">
              <span className="block text-body-md font-semibold">{c.label}</span>
              {c.blocked && <span className="block text-body-sm">{c.blocked}</span>}
              {!c.blocked && c.warnings.length > 0 && (
                <span className="block text-body-sm text-ink-muted">
                  Check first: {c.warnings.join("; ")}.
                </span>
              )}
            </span>
          </label>
        ))}
      </fieldset>
      {warnings.length > 0 && (
        <label className="flex min-h-11 items-start gap-3 text-body-md">
          <input
            key={picked}
            type="checkbox"
            name="acknowledged"
            className="mt-1 size-5 shrink-0"
          />
          <span>I&apos;ve read these warnings: {warnings.join("; ")}.</span>
        </label>
      )}
      <RichNoteField
        label="Note (optional)"
        name="note"
        maxLength={1000}
        defaultValue={typeof err?.values.note === "string" ? err.values.note : ""}
      />
      <Button type="submit" disabled={pending || picked === null}>
        {pending ? "Saving…" : "Save preferred quote"}
      </Button>
      <p className="text-body-sm text-ink-muted">
        This records a preference. It doesn&apos;t mark anyone as chosen, book anything or commit
        any money.
      </p>
      <Feedback state={state} />
    </form>
  );
}

export function ArchiveForm({ hidden }: { hidden: Hidden }) {
  const [state, action, pending] = useTrayActionState(archiveComparison, idle);
  return (
    <form action={action} className="space-y-2">
      <HiddenFields {...hidden} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? "Removing…" : "Remove this comparison"}
      </Button>
      <p className="text-body-sm text-ink-muted">
        Your quotes and any recorded decision history stay as they are.
      </p>
      <Feedback state={state} />
    </form>
  );
}

/** Offers a repriced COPY at the event's planning number now. Nothing on this comparison changes. */
export function RepriceForm({
  hidden,
  suggested,
  idempotencyKey,
}: {
  hidden: Omit<Hidden, "version">;
  suggested: number;
  idempotencyKey: string;
}) {
  const [state, action, pending] = useTrayActionState(repriceComparison, idle);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="workspaceId" value={hidden.workspaceId} />
      <input type="hidden" name="comparisonId" value={hidden.comparisonId} />
      <input type="hidden" name="guestCount" value={suggested} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Copying…" : `Reprice for ${suggested} guests`}
      </Button>
      <p className="text-body-sm text-ink-muted">
        This makes a copy with the same quotes, ratings and weights. This comparison and any
        decision on it stay as they are.
      </p>
      <Feedback state={state} />
    </form>
  );
}
