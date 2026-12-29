"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { useTrayActionState, useTrayClose } from "@/components/ui/tray";
import { addGuestsToEvents, type EventListState } from "@/server/guests/event-lists";

const idle: EventListState = { status: "idle" };
const PREVIEW_NAMES = 6;

export type ListCandidate = {
  id: string;
  name: string;
  household: string | null;
  householdId: string | null;
};

/**
 * "Add guests" on an event's guest list (ADR-078, INV-1): puts the chosen people on the event's
 * guest list, and nothing else. No invitation or link is created and nothing is sent; inviting is
 * the separate step, Create links. Only people not on the list yet are offered. A household tick
 * chooses everyone in it who is not on the list. Saved through `add_event_guests`, as the guest
 * list's Events tray, so there is one way to write.
 */
export function AddToEventListForm({
  workspaceId,
  eventId,
  eventName,
  candidates,
}: {
  workspaceId: string;
  eventId: string;
  eventName: string;
  /** Guests on the wedding who are not on this event's list. */
  candidates: readonly ListCandidate[];
}) {
  const [state, formAction, pending] = useTrayActionState(addGuestsToEvents, idle);
  const close = useTrayClose();
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());

  if (candidates.length === 0) {
    return (
      <p className="text-body-md text-ink-muted">
        Everyone on your guest list is already on the {eventName} list.
      </p>
    );
  }

  const term = search.trim().toLowerCase();
  const matches = (c: ListCandidate) =>
    `${c.name} ${c.household ?? ""}`.toLowerCase().includes(term);
  const households = new Map<string, { name: string; ids: string[] }>();
  for (const c of candidates) {
    if (!c.householdId || !c.household) continue;
    const h = households.get(c.householdId) ?? { name: c.household, ids: [] };
    h.ids.push(c.id);
    households.set(c.householdId, h);
  }
  const groups = [...households.entries()]
    .filter(([, h]) => h.ids.length > 1)
    .sort((a, b) => a[1].name.localeCompare(b[1].name));

  const set = (ids: readonly string[], on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const picked = candidates.filter((c) => chosen.has(c.id));
  const names = picked.slice(0, PREVIEW_NAMES).map((c) => c.name);
  const more = picked.length - names.length;

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="event" value={eventId} />
      <input type="hidden" name="guests" value={JSON.stringify(picked.map((c) => c.id))} />
      <TextField
        label="Search your guest list"
        type="search"
        value={search}
        onChange={(e) => setSearch(e.currentTarget.value)}
      />
      <p role="status" className="text-body-sm text-ink-muted">
        {chosen.size} selected
      </p>
      <fieldset className="min-w-0 space-y-1">
        <legend className="sr-only">Who to add to {eventName}</legend>
        <ul className="max-h-72 space-y-1 overflow-y-auto rounded-card border border-border-hairline p-2">
          {groups.map(([id, h]) => {
            const all = h.ids.every((g) => chosen.has(g));
            const some = !all && h.ids.some((g) => chosen.has(g));
            return (
              <li key={id} hidden={!h.name.toLowerCase().includes(term)}>
                <label className="flex min-h-11 items-center gap-3 px-1">
                  <input
                    type="checkbox"
                    checked={all}
                    ref={(el) => {
                      if (el) el.indeterminate = some;
                    }}
                    onChange={(e) => set(h.ids, e.currentTarget.checked)}
                    className="size-5 shrink-0 accent-action-secondary"
                  />
                  <span className="wrap-anywhere">
                    {h.name}{" "}
                    <span className="text-body-sm text-ink-muted">
                      (everyone not on the list: {h.ids.length})
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
          {candidates.map((c) => (
            <li key={c.id} hidden={!matches(c)}>
              <label className="flex min-h-11 items-center gap-3 px-1">
                <input
                  type="checkbox"
                  checked={chosen.has(c.id)}
                  onChange={(e) => set([c.id], e.currentTarget.checked)}
                  className="size-5 shrink-0 accent-action-secondary"
                />
                <span className="wrap-anywhere">
                  {c.name}
                  {c.household && (
                    <span className="text-body-sm text-ink-muted"> · {c.household}</span>
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {candidates.every((c) => !matches(c)) &&
          groups.every(([, h]) => !h.name.toLowerCase().includes(term)) && (
            <p className="text-body-sm text-ink-muted">Nobody matches your search.</p>
          )}
      </fieldset>
      <section
        aria-label="What will happen"
        aria-live="polite"
        className="space-y-1 rounded-card border border-border-hairline bg-surface-sunken p-4 text-body-sm"
        data-testid="add-to-list-preview"
      >
        <p className="text-body-md font-semibold text-ink">
          {picked.length === 0
            ? "Choose who to add."
            : `${picked.length} ${picked.length === 1 ? "guest" : "guests"} will be added to the ${eventName} list.`}
        </p>
        {picked.length > 0 && (
          <p className="text-ink-muted">
            {names.join(", ")}
            {more > 0 && ` and ${more} more`}
          </p>
        )}
        <p className="text-ink-muted">
          No invitations are created and nothing is sent. Prepare invitations when you’re ready to
          invite.
        </p>
      </section>
      {state.status === "error" && (
        <p role="alert" className="rounded-control bg-danger-bg p-3 text-body-sm text-on-danger-bg">
          {state.message}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="quiet" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={pending || picked.length === 0}>
          {pending ? "Adding…" : `Add to the list (${picked.length})`}
        </Button>
      </div>
    </form>
  );
}
