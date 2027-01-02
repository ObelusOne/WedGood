"use client";

import Link from "next/link";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { ActionMenu } from "@/components/ui/action-menu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { TrayButton, useTrayActionState, useTrayClose } from "@/components/ui/tray";
import { ANSWER_LABELS } from "@/domain/guests/replies";
import { RemovalPreview } from "@/features/guests/removal-preview";
import { removeEventGuest, type EventActionState } from "@/server/events/actions";
import type { RosterGuest } from "@/server/events/roster";

const idle: EventActionState = { status: "idle" };
/** The reply filter's order: who's coming first, then who to chase, then the rest. */
const ANSWER_ORDER: RosterGuest["answer"][] = ["yes", "waiting", "not_sent", "no"];
const pageSize = 30;
const link =
  "inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4";

/**
 * "Remove from [event]" (RD-05B): ends this guest's place at one event only. Says so, names the
 * other way (Remove from wedding, on the guest list), and previews the seats, meals and finalized
 * plan it changes before the removal is confirmed.
 */
function RemoveGuestForm({
  workspaceId,
  eventId,
  eventName,
  guest,
}: {
  workspaceId: string;
  eventId: string;
  eventName: string;
  guest: RosterGuest;
}) {
  const [state, action, pending] = useTrayActionState(removeEventGuest, idle);
  const close = useTrayClose();
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="memberId" value={guest.memberId} />
      <input type="hidden" name="version" value={guest.version} />
      <p className="text-body-md">
        {guest.name} is no longer invited to {eventName}. This doesn’t remove them from the wedding.
      </p>
      <RemovalPreview
        workspaceId={workspaceId}
        guestId={guest.id}
        eventId={eventId}
        fallback={`${
          guest.closesInvitation
            ? guest.plusOnesRemoved > 0
              ? `This invitation will close and its ${guest.plusOnesRemoved === 1 ? "plus-one will" : `${guest.plusOnesRemoved} plus-ones will`} also be removed from this event. `
              : "Their invitation link for this event will close. "
            : ""
        }Any seat at this event will be released. Their record stays on the master guest list.`}
      />
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Removing…" : `Remove from ${eventName}`}
        </Button>
        <Button type="button" variant="outline" onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * "More actions for [guest]" on a roster row (RD-01C pattern): Manage invitation, then, set apart
 * last, Remove from [event]. A guest on a live multi-event link is explained instead of removed.
 */
function RosterRowMenu({
  workspaceId,
  eventId,
  eventName,
  guest,
  invitations,
}: {
  workspaceId: string;
  eventId: string;
  eventName: string;
  guest: RosterGuest;
  invitations: string;
}) {
  const [removing, setRemoving] = useState(false);
  return (
    <>
      <ActionMenu
        name={guest.name}
        groups={[
          [
            {
              key: "invitation",
              label: "Manage invitation",
              href: `${invitations}?tab=event-${eventId}#invitation-${guest.invitationId}`,
            },
          ],
          [
            {
              key: "remove",
              label: `Remove from ${eventName}`,
              tone: "danger",
              onSelect: () => setRemoving(true),
            },
          ],
        ]}
      />
      {/* The tray returns focus to the element focused before it: the menu button. */}
      <TrayButton
        trigger={() => null}
        title={`Remove ${guest.name} from ${eventName}?`}
        isOpen={removing}
        onClosed={() => setRemoving(false)}
      >
        {guest.sharedLink ? (
          <p className="text-body-md">
            This guest uses a shared multi-event link. Revoke that link before changing this guest’s
            event list.{" "}
            <Link href={`${invitations}?tab=party-links`} className={link}>
              Manage multi-event links
            </Link>
          </p>
        ) : (
          <RemoveGuestForm
            workspaceId={workspaceId}
            eventId={eventId}
            eventName={eventName}
            guest={guest}
          />
        )}
      </TrayButton>
    </>
  );
}

export function EventRosterList({
  workspaceId,
  eventId,
  eventName,
  guests,
}: {
  workspaceId: string;
  eventId: string;
  eventName: string;
  guests: RosterGuest[];
}) {
  const [search, setSearch] = useState("");
  const [answer, setAnswer] = useState<RosterGuest["answer"] | "all">("all");
  const [limit, setLimit] = useState(pageSize);
  const term = search.trim().toLowerCase();
  const matches = guests.filter(
    (guest) =>
      (answer === "all" || guest.answer === answer) &&
      `${guest.name} ${guest.household ?? ""}`.toLowerCase().includes(term),
  );
  // One choice per answer anyone on the list has, with its count (a filter that finds nobody
  // isn't offered).
  const answers = ANSWER_ORDER.flatMap((a) => {
    const n = guests.filter((g) => g.answer === a).length;
    return n > 0 ? [{ key: a, label: ANSWER_LABELS[a], n }] : [];
  });
  const base = `/app/${workspaceId}/guests`;
  const invitations = `${base}/invitations`;

  return (
    <section aria-label="Guests invited to this event" className="space-y-3">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="w-full max-w-sm">
          <SearchField
            label="Search this event’s guests"
            placeholder="Search this event’s guests"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setLimit(pageSize);
            }}
          />
        </div>
        {answers.length > 1 && (
          <div role="group" aria-label="Show by answer" className="flex flex-wrap gap-2">
            {[{ key: "all" as const, label: "All", n: guests.length }, ...answers].map((a) => (
              <button
                key={a.key}
                type="button"
                aria-pressed={answer === a.key}
                onClick={() => {
                  setAnswer(a.key);
                  setLimit(pageSize);
                }}
                className={cn(
                  "inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-label-lg font-semibold",
                  answer === a.key
                    ? "border-action-emphasis bg-selected-subtle text-ink"
                    : "border-border-control bg-surface text-ink-muted hover:bg-surface-sunken hover:text-ink",
                )}
              >
                {a.label}
                <span className="tabular-nums">{a.n}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <p role="status" className="text-body-sm text-ink-muted">
        {term || answer !== "all" ? `${matches.length} of ` : ""}
        {guests.length} {guests.length === 1 ? "guest" : "guests"}
      </p>
      {matches.length === 0 ? (
        <p className="rounded-card border border-border-hairline bg-surface p-4 text-body-md">
          {answer !== "all" && !term
            ? `No guests are ${ANSWER_LABELS[answer].toLowerCase()}.`
            : "No guests match your search."}
        </p>
      ) : (
        <ul className="divide-y divide-border-hairline rounded-card border border-border-hairline bg-surface">
          {matches.slice(0, limit).map((guest) => {
            const reply = (
              <Badge
                tone={
                  guest.answer === "yes"
                    ? "confirmed"
                    : guest.answer === "waiting"
                      ? "pending"
                      : "neutral"
                }
              >
                {ANSWER_LABELS[guest.answer]}
              </Badge>
            );
            const about = [guest.household, guest.isPlusOne ? "Plus-one" : null]
              .filter(Boolean)
              .join(" · ");
            return (
              <li
                key={guest.memberId}
                // Phones: the name, then the reply beside the household, the menu at the right.
                // From tablet width: name and household on one line, the reply by the menu.
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-1 sm:gap-x-5"
              >
                <div className="min-w-0 wrap-anywhere sm:flex sm:items-baseline sm:gap-x-3">
                  <Link href={`${base}/${guest.id}`} className={link}>
                    {guest.name}
                  </Link>
                  <p className="-mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 pb-1 text-body-sm text-ink-muted sm:mt-0 sm:pb-0">
                    <span className="sm:hidden">{reply}</span>
                    {about && <span className="min-w-0">{about}</span>}
                  </p>
                </div>
                <div className="flex items-center gap-x-3">
                  <span className="hidden sm:inline-flex">{reply}</span>
                  <RosterRowMenu
                    workspaceId={workspaceId}
                    eventId={eventId}
                    eventName={eventName}
                    guest={guest}
                    invitations={invitations}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {matches.length > limit && (
        <Button variant="outline" onClick={() => setLimit(limit + pageSize)}>
          Show more guests
        </Button>
      )}
    </section>
  );
}
