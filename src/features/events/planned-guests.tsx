"use client";

import { useActionState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { takeGuestsOffEvent, type EventListState } from "@/server/guests/event-lists";

const idle: EventListState = { status: "idle" };

export type PlannedGuest = { id: string; name: string; household: string | null };

/**
 * An event's guests without a link yet (ADR-075): on its guest list, not asked. Each can be taken
 * off the list here, since nothing about them has been created or sent. "Prepare invitations"
 * sits above.
 */
export function PlannedGuestList({
  workspaceId,
  eventId,
  eventName,
  guests,
}: {
  workspaceId: string;
  eventId: string;
  eventName: string;
  guests: readonly PlannedGuest[];
}) {
  return (
    <ul
      className="divide-y divide-border-hairline rounded-card border border-border-hairline bg-surface"
      aria-label={`On the ${eventName} guest list without an invitation`}
      data-testid="planned-guests"
    >
      {guests.map((g) => (
        <li key={g.id} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
          <span className="min-w-0 grow wrap-anywhere text-body-md">
            {g.name}
            {g.household && <span className="text-body-sm text-ink-muted"> · {g.household}</span>}
          </span>
          <TakeOff workspaceId={workspaceId} eventId={eventId} guest={g} eventName={eventName} />
        </li>
      ))}
    </ul>
  );
}

function TakeOff({
  workspaceId,
  eventId,
  guest,
  eventName,
}: {
  workspaceId: string;
  eventId: string;
  guest: PlannedGuest;
  eventName: string;
}) {
  const { toast } = useToast();
  // The confirmation is raised from the action itself: the row is gone once the page refreshes,
  // so an effect here would never run. The toast lives above the page.
  const [state, formAction, pending] = useActionState(
    async (prev: EventListState, form: FormData) => {
      const next = await takeGuestsOffEvent(prev, form);
      if (next.status === "ok") toast({ message: `${guest.name} is off the ${eventName} list.` });
      return next;
    },
    idle,
  );
  return (
    <form action={formAction} className="flex items-center gap-2">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="guests" value={JSON.stringify([guest.id])} />
      {state.status === "error" && (
        <span role="alert" className="text-body-sm text-danger">
          {state.message}
        </span>
      )}
      <Button type="submit" variant="quiet" size="sm" disabled={pending}>
        {/* The visible words start the spoken name (WCAG 2.5.3), so "Take off" works by voice. */}
        {pending ? "Taking off…" : "Take off"}
        <span className="sr-only">
          {" "}
          {guest.name}, from the {eventName} list
        </span>
      </Button>
    </form>
  );
}

/**
 * "Prepare invitations for N guests" on an event's guest list (ADR-078): opens Prepare invitations
 * with this event chosen, so inviting is one deliberate step everywhere. Nothing is made here.
 */
export function PrepareForEventLink({
  workspaceId,
  eventId,
  eventName,
  count,
}: {
  workspaceId: string;
  eventId: string;
  eventName: string;
  count: number;
}) {
  if (count === 0) return null;
  return (
    <ButtonLink
      href={`/app/${workspaceId}/guests/invitations/bulk?event=${eventId}`}
      variant="outline"
      size="sm"
    >
      Prepare invitations for {count} {count === 1 ? "guest" : "guests"}
      <span className="sr-only">, {eventName}</span>
    </ButtonLink>
  );
}
