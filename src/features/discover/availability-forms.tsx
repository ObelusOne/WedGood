"use client";

import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { useToast } from "@/components/ui/toast";
import { useTrayActionState } from "@/components/ui/tray";
import { AVAILABILITY_OPTIONS, type Availability } from "@/domain/candidates/input";
import {
  addAvailableDates,
  removeAvailableDate,
  setCandidateAvailability,
  type AvailabilityActionState,
} from "@/server/candidates/availability-actions";

const idle: AvailabilityActionState = { status: "idle" };

/**
 * The availability status as a dropdown that saves when a new one is picked, like the status beside
 * it. Saving waits a moment after the last change, so arrowing through the options with a keyboard
 * saves once. "Not checked yet" clears it.
 */
export function AvailabilitySelect({
  workspaceId,
  candidateId,
  version,
  availability,
  hint = "Saves when you pick one. It's what you were told, not a hold on any date.",
}: {
  workspaceId: string;
  candidateId: string;
  version: number;
  availability: Availability | null;
  hint?: string;
}) {
  const [state, action, pending] = useTrayActionState(setCandidateAvailability, idle);
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <form ref={formRef} action={action} className="w-full space-y-1" aria-busy={pending}>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="candidateId" value={candidateId} />
      <input type="hidden" name="version" value={version} />
      <SelectField
        label="Availability"
        name="availability"
        defaultValue={availability ?? ""}
        key={`${availability ?? ""}-${version}`}
        hint={hint}
        onChange={() => {
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => formRef.current?.requestSubmit(), 600);
        }}
      >
        <option value="">Not checked yet</option>
        {AVAILABILITY_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </SelectField>
      <div aria-live="polite" className="min-h-6 text-body-md">
        {pending ? (
          <p className="text-ink-muted">Saving…</p>
        ) : state.status === "error" ? (
          <p role="alert" className="text-danger">
            {state.message}
          </p>
        ) : state.status === "ok" ? (
          <p className="text-action-secondary">{state.message}</p>
        ) : null}
      </div>
    </form>
  );
}

/**
 * Add one date, or a first and last date to add every day between them. The dates are saved one by
 * one, so each can be removed on its own.
 */
export function AvailableDatesForm({
  workspaceId,
  candidateId,
}: {
  workspaceId: string;
  candidateId: string;
}) {
  const [state, action, pending] = useTrayActionState(addAvailableDates, idle, {
    keepOpen: true,
  });
  const { toast } = useToast();
  const lastToast = useRef<AvailabilityActionState | null>(null);
  useEffect(() => {
    if (state.status === "ok" && lastToast.current !== state) {
      lastToast.current = state;
      toast({ message: state.message });
    }
  }, [state, toast]);
  const errors = state.status === "error" ? state.fieldErrors : {};
  const values = state.status === "error" ? state.values : { from: "", to: "" };
  return (
    <form action={action} className="space-y-4" aria-busy={pending} noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="candidateId" value={candidateId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Date"
          name="from"
          type="date"
          min="2000-01-01"
          max="2100-12-31"
          defaultValue={values.from}
          error={errors.from}
          key={`from-${state.status}-${values.from}`}
        />
        <TextField
          label="Last date (optional)"
          name="to"
          type="date"
          min="2000-01-01"
          max="2100-12-31"
          hint="Fill this in to add every day from the first date through this one."
          defaultValue={values.to}
          error={errors.to}
          key={`to-${state.status}-${values.to}`}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Adding…" : "Add dates"}
        </Button>
        <div aria-live="polite" className="min-h-6 text-body-md">
          {state.status === "error" && state.message && (
            <p role="alert" className="text-danger">
              {state.message}
            </p>
          )}
        </div>
      </div>
    </form>
  );
}

/** One saved date with a button that removes just that date. */
export function RemoveDateButton({
  workspaceId,
  candidateId,
  date,
  label,
}: {
  workspaceId: string;
  candidateId: string;
  date: string;
  /** The date in words, for the button's name, such as "Saturday, June 12, 2027". */
  label: string;
}) {
  const [state, action, pending] = useTrayActionState(removeAvailableDate, idle, {
    keepOpen: true,
  });
  const { toast } = useToast();
  useEffect(() => {
    if (state.status === "ok") {
      toast({ message: state.message });
      // The chip is about to leave the page; keep keyboard focus somewhere sensible.
      document.getElementById("available-dates-heading")?.focus();
    } else if (state.status === "error") {
      toast({ message: state.message, tone: "error" });
    }
  }, [state, toast]);
  return (
    <form action={action} className="inline-flex">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="candidateId" value={candidateId} />
      <input type="hidden" name="date" value={date} />
      <button
        type="submit"
        disabled={pending}
        aria-label={`Remove ${label}`}
        className="inline-flex size-11 items-center justify-center rounded-full text-ink-muted hover:bg-surface-sunken hover:text-ink disabled:opacity-50"
      >
        <X aria-hidden="true" className="size-4" />
      </button>
    </form>
  );
}
