"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TrayFooter, useTrayActionState } from "@/components/ui/tray";
import {
  checkEventBatch,
  pickedEvents,
  startingPicks,
  type EventPick,
} from "@/domain/events/several";
import { addSeveralEvents, type EventActionState } from "@/server/events/actions";
import { EventPicker } from "./event-picker";
import { Hidden } from "./event-forms";

const idle: EventActionState = { status: "idle" };

/**
 * "Add several events" on the Events page (EVT-3): the same suggestions as onboarding, minus the
 * events the wedding already has, plus typed names, each with an optional date. All are created in
 * one request (`create_events`), or none. The tray mounts this only while open, so each opening
 * starts fresh with its own idempotency key; a retry of the same request creates nothing twice.
 */
export function AddSeveralEventsForm({
  workspaceId,
  existing,
}: {
  workspaceId: string;
  /** The names of the wedding's events, so they are not offered again. */
  existing: readonly string[];
}) {
  const [key] = useState(() => crypto.randomUUID());
  const [picks, setPicks] = useState<EventPick[]>(() => startingPicks(existing));
  const [localError, setLocalError] = useState<string | undefined>();
  // React resets a form after its action runs, which unticks the chips' checkboxes behind React's
  // back while the picks stay on. Drawing the picker afresh after each answer keeps them in step.
  const [answers, setAnswers] = useState(0);
  const [state, formAction, pending] = useTrayActionState(
    async (prev: EventActionState, form: FormData) => {
      const next = await addSeveralEvents(prev, form);
      setAnswers((n) => n + 1);
      return next;
    },
    idle,
  );
  // A server answer stays on screen until the picks change; the next send shows its own.
  const [dismissed, setDismissed] = useState<EventActionState | null>(null);
  const events = pickedEvents(picks);
  const refused = state.status === "error" && dismissed !== state ? state : null;

  // A refused date comes back keyed "date:<event key>", so the picker can mark that field.
  const dateEntry = refused
    ? Object.entries(refused.fieldErrors).find(([k]) => k.startsWith("date:"))
    : undefined;
  const dateError = dateEntry
    ? { key: dateEntry[0].slice("date:".length), message: dateEntry[1] }
    : undefined;
  const serverError = refused && !dateError ? refused.message : undefined;

  return (
    <form action={formAction} noValidate className="space-y-5">
      <Hidden values={{ workspaceId, idempotencyKey: key, events: JSON.stringify(events) }} />
      {existing.length > 0 && (
        <p className="text-body-md wrap-anywhere text-ink-muted">
          Already added: {existing.join(", ")}.
        </p>
      )}
      <EventPicker
        key={answers}
        picks={picks}
        onChange={(next) => {
          setPicks(next);
          setLocalError(undefined);
          setDismissed(state);
        }}
        existing={existing}
        error={localError ?? serverError}
        dateError={dateError}
      />
      <TrayFooter>
        <Button
          type="submit"
          disabled={pending}
          onClick={(event) => {
            const checked = checkEventBatch(events, { existing, requireOne: true });
            if (checked.ok) return;
            event.preventDefault();
            setLocalError(checked.error);
          }}
        >
          {pending
            ? "Adding…"
            : events.length > 1
              ? `Add ${events.length} events`
              : events.length === 1
                ? "Add 1 event"
                : "Add events"}
        </Button>
      </TrayFooter>
    </form>
  );
}
