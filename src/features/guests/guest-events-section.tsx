"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  noEventChanges,
  planGuestEventChanges,
  type GuestEventChanges,
  type GuestEventsInput,
} from "@/domain/guests/event-lists";
import { loadGuestEventLink, type GuestEventLink } from "@/server/guests/event-lists";
import { RemovalPreview } from "./removal-preview";

type LinkState = GuestEventLink | { status: "loading" };

/**
 * Edit guest's Events boxes (ADR-077 amendment): ticked is on the event's guest list. Nothing
 * changes until Save changes, which saves the fields and the events together
 * (`update_guest_and_events`). Unticking an event the guest has a link to reads the link now, for
 * the removal's preview and the version the save is checked against.
 */
export function useGuestEvents(
  input: GuestEventsInput | undefined,
  workspaceId: string,
  guestId: string,
) {
  const all = useMemo(() => input?.all ?? [], [input]);
  const on = useMemo(() => input?.on ?? {}, [input]);
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(Object.keys(input?.on ?? {})));
  const [links, setLinks] = useState<Record<string, LinkState>>({});

  const changes: GuestEventChanges = planGuestEventChanges(
    on,
    ticked,
    all.map((e) => e.id),
  );

  function toggle(eventId: string, next: boolean) {
    setTicked((current) => {
      const copy = new Set(current);
      if (next) copy.add(eventId);
      else copy.delete(eventId);
      return copy;
    });
    const known = links[eventId];
    if (!next && on[eventId] === true && (!known || known.status === "error")) {
      setLinks((l) => ({ ...l, [eventId]: { status: "loading" } }));
      loadGuestEventLink(workspaceId, guestId, eventId)
        .then((link) => setLinks((l) => ({ ...l, [eventId]: link })))
        .catch(() =>
          setLinks((l) => ({
            ...l,
            [eventId]: { status: "error", message: "Could not check their link. Try again." },
          })),
        );
    }
  }

  // A link removal saves only with its link read and removable here.
  const blocked = changes.removeLinked.some((id) => {
    const link = links[id];
    return !link || link.status !== "ok" || link.sharedLink;
  });

  const payload = noEventChanges(changes)
    ? ""
    : JSON.stringify({
        add: changes.add,
        remove: changes.remove,
        links: changes.removeLinked.flatMap((id) => {
          const link = links[id];
          return link?.status === "ok"
            ? [{ event: id, member: link.memberId, version: link.version }]
            : [];
        }),
      });

  const names = all.filter((e) => ticked.has(e.id)).map((e) => e.name);
  const summary =
    names.length === 0
      ? "Not on any event yet"
      : `On ${names.length === 1 ? "1 event" : `${names.length} events`}: ${names.join(", ")}`;

  return {
    all,
    on,
    labels: input?.labels,
    ticked,
    toggle,
    links,
    changes,
    blocked,
    payload,
    summary,
  };
}

export type GuestEventsState = ReturnType<typeof useGuestEvents>;

/** The boxes, what Save will change, and each link removal's preview in place. */
export function GuestEventsField({
  workspaceId,
  guestId,
  guestName,
  state,
  problemId,
  problem,
}: {
  workspaceId: string;
  guestId: string;
  guestName: string;
  state: GuestEventsState;
  /** Where focus goes when Save is refused for the events. */
  problemId: string;
  /** Shown when Save was pressed while a link removal could not be saved yet. */
  problem: string | null;
}) {
  const { all, on, labels, ticked, toggle, links, changes } = state;
  const who = guestName || "This guest";
  const name = (id: string) => all.find((e) => e.id === id)?.name ?? "an event";
  return (
    <div className="space-y-3">
      <input type="hidden" name="eventChanges" value={state.payload} />
      <fieldset className="min-w-0">
        <legend className="sr-only">Events {who} is on</legend>
        <ul className="divide-y divide-border-hairline">
          {all.map((e) => {
            const linked = on[e.id] === true;
            const removing = changes.removeLinked.includes(e.id);
            const link = links[e.id];
            const statusId = `${guestId}-${e.id}-status`;
            const status = linked
              ? `Has an invitation link${labels?.[e.id] ? ` · ${labels[e.id]}` : ""}`
              : Object.hasOwn(on, e.id)
                ? "On the list · No link yet"
                : null;
            return (
              <li key={e.id} className="space-y-2 py-1.5">
                <label className="flex min-h-11 cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    data-event-box=""
                    checked={ticked.has(e.id)}
                    onChange={(ev) => toggle(e.id, ev.currentTarget.checked)}
                    aria-describedby={status ? statusId : undefined}
                    className="size-5 shrink-0 accent-action-secondary"
                  />
                  <span className="min-w-0">
                    <span className="block text-body-md font-semibold wrap-anywhere">{e.name}</span>
                    {status && (
                      <span id={statusId} className="block text-body-sm text-ink-muted">
                        {status}
                      </span>
                    )}
                  </span>
                </label>
                {removing && (
                  <div
                    className="ml-8 space-y-2 rounded-card border border-border-hairline bg-surface-sunken p-3"
                    data-testid="event-removal"
                  >
                    {link?.status === "ok" && link.sharedLink ? (
                      <p className="text-body-sm text-danger">
                        They’re on a multi-event link, which has to be revoked before their events
                        change. Tick {e.name} again to save everything else.{" "}
                        <Link
                          href={`/app/${workspaceId}/guests/invitations?tab=party-links`}
                          className="font-semibold underline underline-offset-4"
                        >
                          Manage multi-event links
                        </Link>
                      </p>
                    ) : (
                      <>
                        <p className="text-body-sm font-semibold">
                          When you save, {who} is removed from {e.name}. They stay on your guest
                          list.
                        </p>
                        <RemovalPreview
                          workspaceId={workspaceId}
                          guestId={guestId}
                          eventId={e.id}
                          fallback={`${
                            link?.status === "ok" && link.closesInvitation
                              ? link.plusOnesRemoved > 0
                                ? `Their invitation will close and its ${link.plusOnesRemoved === 1 ? "plus-one" : `${link.plusOnesRemoved} plus-ones`} will also be removed from this event. `
                                : "Their invitation link for this event will close. "
                              : ""
                          }Any seat at this event will be released.`}
                        />
                      </>
                    )}
                    {link?.status === "error" && (
                      <p role="alert" className="text-body-sm text-danger">
                        {link.message} Untick and tick {e.name} again to retry.
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </fieldset>
      <div aria-live="polite" className="space-y-1 text-body-sm" data-testid="event-changes">
        {noEventChanges(changes) ? (
          <p className="text-ink-muted">
            Tick an event to put them on its guest list. Nothing is sent.
          </p>
        ) : (
          <>
            <p className="font-semibold text-ink">When you save</p>
            <ul className="list-disc space-y-0.5 pl-5 text-ink-muted">
              {changes.add.map((id) => (
                <li key={id}>Added to {name(id)}. No invitation is created.</li>
              ))}
              {changes.remove.map((id) => (
                <li key={id}>Taken off {name(id)}.</li>
              ))}
              {changes.removeLinked.map((id) => (
                <li key={id}>Removed from {name(id)}, as shown above.</li>
              ))}
            </ul>
          </>
        )}
      </div>
      {problem && (
        <p id={problemId} role="alert" tabIndex={-1} className="text-body-sm text-danger">
          {problem}
        </p>
      )}
    </div>
  );
}
