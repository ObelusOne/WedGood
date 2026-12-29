"use client";

import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { useTrayActionState, useTrayClose } from "@/components/ui/tray";
import { planEventAdd, planEventRemoval, type EventListItem } from "@/domain/guests/event-lists";
import {
  addGuestsToEvents,
  takeGuestsOffEvent,
  type EventListState,
} from "@/server/guests/event-lists";

const idle: EventListState = { status: "idle" };
const PREVIEW_NAMES = 6;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const names = (list: readonly EventListItem[]) => {
  const shown = list.slice(0, PREVIEW_NAMES).map((i) => i.name);
  return list.length <= PREVIEW_NAMES
    ? shown.join(", ")
    : `${shown.join(", ")} and ${list.length - PREVIEW_NAMES} more`;
};
const joinNames = (list: readonly string[]) =>
  list.length <= 1
    ? (list[0] ?? "")
    : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;

export type ListEvent = { id: string; name: string };

/**
 * From the guest list's selection bar (ADR-075): put the ticked guests on events' guest lists, or
 * take them off one. Nothing creates or removes an invitation link. A guest who already has a link
 * to the event is skipped and pointed to the event's guest list, where removing them shows what
 * changes (seats, meals, a shared link).
 */
export function EventMembershipForm({
  workspaceId,
  mode,
  items,
  events,
}: {
  workspaceId: string;
  mode: "add" | "remove";
  items: readonly EventListItem[];
  events: readonly ListEvent[];
}) {
  return mode === "add" ? (
    <AddForm workspaceId={workspaceId} items={items} events={events} />
  ) : (
    <RemoveForm workspaceId={workspaceId} items={items} events={events} />
  );
}

function Footer({
  state,
  pending,
  disabled,
  label,
}: {
  state: EventListState;
  pending: boolean;
  disabled: boolean;
  label: string;
}) {
  const close = useTrayClose();
  return (
    <>
      {state.status === "error" && (
        <p role="alert" className="rounded-control bg-danger-bg p-3 text-body-sm text-on-danger-bg">
          {state.message}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="quiet" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={pending || disabled}>
          {pending ? "Saving…" : label}
        </Button>
      </div>
    </>
  );
}

const previewClass =
  "space-y-2 rounded-card border border-border-hairline bg-surface-sunken p-4 text-body-sm";

function AddForm({
  workspaceId,
  items,
  events,
}: {
  workspaceId: string;
  items: readonly EventListItem[];
  events: readonly ListEvent[];
}) {
  const [state, formAction, pending] = useTrayActionState(addGuestsToEvents, idle);
  const [chosen, setChosen] = useState<string[]>([]);
  const plan = planEventAdd(items, chosen);
  const chosenNames = events.filter((e) => chosen.includes(e.id)).map((e) => e.name);
  return (
    <form action={formAction} className="space-y-5" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="guests" value={JSON.stringify(plan.change.map((i) => i.id))} />
      <fieldset className="min-w-0 space-y-1">
        <legend className="text-label-lg font-semibold text-ink">Events</legend>
        {events.map((e) => (
          <label key={e.id} className="flex min-h-11 items-center gap-3 text-body-md">
            <input
              type="checkbox"
              name="event"
              value={e.id}
              checked={chosen.includes(e.id)}
              onChange={(ev) =>
                setChosen((current) =>
                  ev.target.checked ? [...current, e.id] : current.filter((x) => x !== e.id),
                )
              }
              className="size-5 shrink-0 accent-action-secondary"
            />
            <span className="wrap-anywhere">{e.name}</span>
          </label>
        ))}
      </fieldset>
      <section
        aria-label="What will happen"
        aria-live="polite"
        className={previewClass}
        data-testid="bulk-preview"
      >
        <p className="text-body-md font-semibold text-ink">
          {chosen.length === 0
            ? "Choose one or more events."
            : plan.change.length === 0
              ? "Everyone is already on them."
              : `${plural(plan.change.length, "guest", "guests")} will be added to ${joinNames(chosenNames)}.`}
        </p>
        {plan.change.length > 0 && <p className="text-ink-muted">{names(plan.change)}</p>}
        {chosen.length > 0 && plan.unchanged.length > 0 && (
          <p className="text-ink-muted">
            <span className="font-semibold text-ink">Already on them:</span> {names(plan.unchanged)}
          </p>
        )}
        <p className="text-ink-muted">No invitations are created and nothing is sent.</p>
      </section>
      <Footer
        state={state}
        pending={pending}
        disabled={chosen.length === 0 || plan.change.length === 0}
        label={`Add to ${chosen.length === 1 ? "the event" : "the events"} (${plan.change.length})`}
      />
    </form>
  );
}

function RemoveForm({
  workspaceId,
  items,
  events,
}: {
  workspaceId: string;
  items: readonly EventListItem[];
  events: readonly ListEvent[];
}) {
  const [state, formAction, pending] = useTrayActionState(takeGuestsOffEvent, idle);
  const [eventId, setEventId] = useState(events[0]?.id ?? "");
  const event = events.find((e) => e.id === eventId);
  const plan = planEventRemoval(items, eventId);
  return (
    <form action={formAction} className="space-y-5" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="guests" value={JSON.stringify(plan.change.map((i) => i.id))} />
      <SelectField
        label="Event"
        value={eventId}
        onChange={(e) => setEventId(e.currentTarget.value)}
      >
        {events.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name}
          </option>
        ))}
      </SelectField>
      <section
        aria-label="What will happen"
        aria-live="polite"
        className={previewClass}
        data-testid="bulk-preview"
      >
        <p className="text-body-md font-semibold text-ink">
          {plan.change.length === 0
            ? "Nobody to take off."
            : `${plural(plan.change.length, "guest", "guests")} will be taken off ${event?.name ?? "the event"}.`}
        </p>
        {plan.change.length > 0 && <p className="text-ink-muted">{names(plan.change)}</p>}
        {plan.unchanged.length > 0 && (
          <p className="text-ink-muted">
            <span className="font-semibold text-ink">Not on it:</span> {names(plan.unchanged)}
          </p>
        )}
        {plan.skipped.length > 0 && (
          <div className="flex gap-1.5 text-status-pending-fg">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <p>
              <span className="font-semibold">
                {names(plan.skipped)} {plan.skipped.length === 1 ? "has" : "have"} a link, so{" "}
                {plan.skipped.length === 1 ? "stays" : "stay"}.
              </span>{" "}
              Remove them on{" "}
              <Link
                href={`/app/${workspaceId}/plan/events/${eventId}/guests`}
                className="font-semibold underline underline-offset-4"
              >
                the {event?.name ?? "event"} guest list
              </Link>
              , which shows what changes.
            </p>
          </div>
        )}
      </section>
      <Footer
        state={state}
        pending={pending}
        disabled={plan.change.length === 0}
        label={`Take off (${plan.change.length})`}
      />
    </form>
  );
}
