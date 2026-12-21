"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SavedMark } from "@/components/ui/saved-mark";
import { TextField } from "@/components/ui/text-field";
import { useTrayActionState, TrayFooter } from "@/components/ui/tray";
import {
  chooseCandidate,
  setCandidateHold,
  type ChoiceActionState,
} from "@/server/candidates/choice-actions";

const idle: ChoiceActionState = { status: "idle" };

export type ChooseEvent = {
  id: string;
  name: string;
  /** The other venue chosen for this event now, if any. */
  chosenElsewhere: string | null;
};

export type ChooseOther = { id: string; name: string };

function Feedback({ state, pending }: { state: ChoiceActionState; pending: boolean }) {
  return (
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
  );
}

const box = "mt-0.5 size-5 shrink-0 accent-action-secondary";
const row = "flex min-h-11 items-start gap-3 py-1 text-body-md";

/**
 * Marks a venue or vendor as chosen (VEN-1). A venue is chosen for events, one venue per event; if
 * another venue is chosen for a ticked event, the couple confirms replacing it. Offers to mark the
 * other options Passed and to add a "let them know" to-do. Nothing is sent and nothing is booked.
 */
export function ChooseForm({
  workspaceId,
  candidateId,
  version,
  name,
  kind,
  alreadyChosen,
  events,
  chosenEventIds,
  otherChosenVenues,
  others,
  canAddTask,
}: {
  workspaceId: string;
  candidateId: string;
  version: number;
  name: string;
  kind: "venue" | "vendor";
  /** Chosen already: the form changes which events it is for. */
  alreadyChosen: boolean;
  events: readonly ChooseEvent[];
  chosenEventIds: readonly string[];
  /** For a wedding with no events yet: other venues chosen now (one at a time). */
  otherChosenVenues: readonly string[];
  /** Other open options of the same kind (vendors: same category), which can be marked Passed. */
  others: readonly ChooseOther[];
  canAddTask: boolean;
}) {
  const [state, action, pending] = useTrayActionState(chooseCandidate, idle);
  const venue = kind === "venue";
  const [ticked, setTicked] = useState<Set<string>>(() => {
    if (chosenEventIds.length > 0) return new Set(chosenEventIds);
    // One event: it is the obvious one. Several: start with those nothing is chosen for yet.
    if (events.length === 1) return new Set([events[0]!.id]);
    return new Set(events.filter((e) => e.chosenElsewhere === null).map((e) => e.id));
  });
  const [passing, setPassing] = useState(() => others.length > 0 && !alreadyChosen);

  const toggle = (id: string) =>
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const replacing = venue
    ? events.length > 0
      ? [
          ...new Set(
            events
              .filter((e) => ticked.has(e.id) && e.chosenElsewhere !== null)
              .map((e) => e.chosenElsewhere!),
          ),
        ]
      : [...otherChosenVenues]
    : [];
  const noun = venue ? "venues" : "options";

  return (
    <form action={action} className="space-y-5" aria-busy={pending}>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="candidateId" value={candidateId} />
      <input type="hidden" name="version" value={version} />

      <p className="text-body-md text-ink-muted">
        Chosen means “this is the one”. It isn’t booked: nothing is added to your budget as
        committed, and shared packets say it isn’t booked yet. Record the booking once you’ve
        signed.
      </p>

      {venue && events.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="text-label-lg font-semibold text-ink">Which events is it for?</legend>
          <p className="text-body-sm text-ink-muted">One venue can be chosen for each event.</p>
          {events.map((e) => (
            <label key={e.id} className={row}>
              <input
                type="checkbox"
                name="events"
                value={e.id}
                checked={ticked.has(e.id)}
                onChange={() => toggle(e.id)}
                className={box}
              />
              <span className="min-w-0 wrap-anywhere">
                {e.name}
                {e.chosenElsewhere !== null && (
                  <span className="block text-body-sm text-ink-muted">
                    {e.chosenElsewhere} is chosen for this now
                  </span>
                )}
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {replacing.length > 0 && (
        <label className={`${row} rounded-control bg-surface-sunken px-3`}>
          <input type="checkbox" name="replace" value="yes" className={box} />
          <span>
            Replace it: {replacing.join(", ")} {replacing.length === 1 ? "goes" : "go"} back to
            Considering.
          </span>
        </label>
      )}

      {others.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="text-label-lg font-semibold text-ink">
            Mark the other {noun} as passed?
          </legend>
          <p className="text-body-sm text-ink-muted">
            You can reopen any of them later. Booked ones are never changed.
          </p>
          <label className={row}>
            <input
              type="checkbox"
              checked={passing}
              onChange={(e) => setPassing(e.target.checked)}
              className={box}
            />
            <span>Yes, mark {others.length === 1 ? "it" : `these ${others.length}`} as passed</span>
          </label>
          {passing && (
            <ul className="ml-8 space-y-0.5">
              {others.map((o) => (
                <li key={o.id}>
                  <label className={row}>
                    <input
                      type="checkbox"
                      name="pass"
                      value={o.id}
                      defaultChecked
                      className={box}
                    />
                    <span className="min-w-0 wrap-anywhere">{o.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
      )}

      {canAddTask && others.length > 0 && (
        <label className={row}>
          <input
            type="checkbox"
            name="addTask"
            value="yes"
            defaultChecked={!alreadyChosen}
            className={box}
          />
          <span>
            Add a to-do to let the other {noun} know you chose {name}.
            <span className="block text-body-sm text-ink-muted">Nothing is sent to anyone.</span>
          </span>
        </label>
      )}

      <TrayFooter>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : alreadyChosen ? "Save" : "Mark as chosen"}
        </Button>
        <Feedback state={state} pending={false} />
      </TrayFooter>
    </form>
  );
}

/** Only a full date in a plausible year is saved, so typing a year digit by digit saves nothing. */
const PLAUSIBLE_HOLD = /^(20\d\d|2100)-\d\d-\d\d$/;

/**
 * A courtesy hold: the date a venue or vendor is holding the date until. It saves when a date is
 * picked, like the status and availability beside it (a moment after the last change, or at once
 * when the field is left). Needs attention raises it a week before it ends.
 */
export function HoldForm({
  workspaceId,
  candidateId,
  version,
  heldUntil,
}: {
  workspaceId: string;
  candidateId: string;
  version: number;
  heldUntil: string | null;
}) {
  const [state, action, pending] = useTrayActionState(setCandidateHold, idle);
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const save = (value: string) => {
    window.clearTimeout(timer.current);
    if (PLAUSIBLE_HOLD.test(value) && value !== (heldUntil ?? "")) formRef.current?.requestSubmit();
  };
  return (
    <form ref={formRef} action={action} className="w-full space-y-2" aria-busy={pending}>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="candidateId" value={candidateId} />
      <input type="hidden" name="version" value={version} />
      <TextField
        key={`${heldUntil}-${version}`}
        label="Holding your date until"
        name="heldUntil"
        type="date"
        defaultValue={heldUntil ?? ""}
        hint="Optional. A courtesy hold isn’t a booking."
        labelAction={<SavedMark pending={pending} saved={state.status === "ok"} />}
        error={state.status === "error" ? state.message : undefined}
        onChange={(e) => {
          const value = e.currentTarget.value;
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => save(value), 800);
        }}
        onBlur={(e) => save(e.currentTarget.value)}
        onKeyDown={(e) => {
          // Enter would submit through the first button, Clear hold; save the date instead.
          if (e.key !== "Enter") return;
          e.preventDefault();
          save(e.currentTarget.value);
        }}
      />
      {heldUntil && (
        <Button type="submit" name="clear" value="yes" variant="quiet" size="sm" disabled={pending}>
          Clear hold
        </Button>
      )}
    </form>
  );
}
