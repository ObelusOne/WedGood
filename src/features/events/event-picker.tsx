"use client";

import { useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { ChoiceChip } from "@/components/ui/choice-chip";
import { TextField } from "@/components/ui/text-field";
import { EVENT_NAME_MAX, addTypedPick, togglePick, type EventPick } from "@/domain/events/several";

/**
 * Choosing several events at once (EVT-3, ADR-075): the suggestions and any typed names as chips,
 * then an optional date for each event that is on. Onboarding's "What are you hosting?" and the
 * Events page's "Add several events" both use it. Controlled: the parent keeps the picks and sends
 * them; nothing here is named for the form.
 */
export function EventPicker({
  picks,
  onChange,
  existing = [],
  error,
  dateError,
}: {
  picks: EventPick[];
  onChange: (picks: EventPick[]) => void;
  /** Names the wedding already uses: they are not offered, and typing one is refused. */
  existing?: readonly string[];
  /** A problem with the whole list, such as one the server found. */
  error?: string | undefined;
  /** The event (by key) whose date was refused, with the reason. */
  dateError?: { key: string; message: string } | undefined;
}) {
  const [typed, setTyped] = useState("");
  const [typedError, setTypedError] = useState<string | undefined>();
  const [chipNote, setChipNote] = useState<string | null>(null);

  function toggle(key: string) {
    const change = togglePick(picks, key, existing);
    setChipNote(change.error ?? null);
    if (!change.error) onChange(change.picks);
  }

  function addTyped() {
    const change = addTypedPick(picks, typed, existing);
    setTypedError(change.error);
    if (change.error) return;
    setChipNote(null);
    setTyped("");
    onChange(change.picks);
  }

  // Enter adds the typed name; it never moves to the next screen or sends the form.
  function onTypedKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    addTyped();
  }

  const on = picks.filter((p) => p.on);
  const setDate = (key: string, date: string) =>
    onChange(picks.map((p) => (p.key === key ? { ...p, date } : p)));

  return (
    <div className="space-y-6">
      <fieldset className="mx-0 min-w-0 border-0 p-0">
        <legend className="mb-2 text-label-lg font-semibold text-ink">Events</legend>
        {picks.length > 0 ? (
          <div className="flex flex-wrap gap-2" data-testid="event-chips">
            {picks.map((pick) => (
              <ChoiceChip key={pick.key} checked={pick.on} onChange={() => toggle(pick.key)}>
                {pick.name}
              </ChoiceChip>
            ))}
          </div>
        ) : (
          <p className="text-body-md text-ink-muted">Type the name of each event below.</p>
        )}
        <div aria-live="polite">
          {chipNote && <p className="mt-2 text-body-sm text-ink-muted">{chipNote}</p>}
        </div>
      </fieldset>

      <div className="space-y-2">
        <TextField
          label="Something else?"
          hint="Such as a golf outing or an after-party."
          maxLength={EVENT_NAME_MAX}
          autoComplete="off"
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setTypedError(undefined);
          }}
          onKeyDown={onTypedKey}
          error={typedError}
        />
        <Button variant="outline" size="sm" onClick={addTyped}>
          Add this event
        </Button>
      </div>

      {on.length > 0 && (
        <fieldset className="mx-0 min-w-0 border-0 p-0">
          <legend className="mb-1 text-label-lg font-semibold text-ink">
            Dates, if you know them
          </legend>
          <p className="mb-3 text-body-sm text-ink-muted">Leave any blank; add it later.</p>
          <div className="grid gap-4 sm:grid-cols-2" data-testid="event-dates">
            {on.map((pick) => (
              <TextField
                key={pick.key}
                label={`${pick.name} date`}
                type="date"
                value={pick.date}
                onChange={(e) => setDate(pick.key, e.target.value)}
                error={dateError?.key === pick.key ? dateError.message : undefined}
              />
            ))}
          </div>
        </fieldset>
      )}

      <div aria-live="polite">
        {error && (
          <p role="alert" className="text-body-md text-danger">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
