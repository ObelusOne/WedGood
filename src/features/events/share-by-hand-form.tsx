"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import type { BulkLinksState } from "@/domain/events/bulk-links";
import { bulkResultPeople } from "@/domain/events/bulk-links";
import {
  SHARE_LIMIT,
  defaultShareSelection,
  shareButtonLabel,
  shareKey,
  sharePreviewLines,
  type ShareUnit,
} from "@/domain/events/share-by-hand";
import { shareInvitationsByHand } from "@/server/events/share-actions";
import { LinkResults } from "./link-results";

const idle: BulkLinksState = { status: "idle" };

/**
 * Share invitations by hand (ADR-078, INV-4): the prepared invitations with no link yet, people
 * without an email address first and ticked. Making the links marks each one Shared by hand and
 * shows the links once, to copy, download or print. The ticks only narrow the request: the server
 * reads the invitations again and the database refuses anything that changed.
 */
export function ShareByHandForm({
  workspaceId,
  units,
  backHref,
}: {
  workspaceId: string;
  units: readonly ShareUnit[];
  backHref: string;
}) {
  const [state, formAction, pending] = useActionState(shareInvitationsByHand, idle);
  const [chosen, setChosen] = useState<Set<string>>(() => defaultShareSelection(units));
  // One key per visit: a double submit or a retry is the same request, never a second set of links.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  if (state.status === "ok") {
    return (
      <LinkResults state={state} backHref={backHref} backLabel="Back to invitations and replies" />
    );
  }

  const noEmail = units.filter((u) => !u.hasEmail);
  const withEmail = units.filter((u) => u.hasEmail);
  const picked = units.filter((u) => chosen.has(shareKey(u)));
  const people = picked.reduce((n, u) => n + u.guests.length, 0);
  const over = picked.length > SHARE_LIMIT;

  const set = (list: readonly ShareUnit[], on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      for (const u of list) {
        if (on) next.add(shareKey(u));
        else next.delete(shareKey(u));
      }
      return next;
    });

  return (
    <form action={formAction} className="space-y-6" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      {noEmail.length > 0 && (
        <ShareGroup
          id="share-no-email"
          title="No email address"
          hint="Sharing by hand is the only way to reach them, so they are ticked to start."
          units={noEmail}
          chosen={chosen}
          set={set}
        />
      )}
      {withEmail.length > 0 && (
        <ShareGroup
          id="share-with-email"
          title="Have an email address"
          hint="They can be emailed from Send invitations, or shared by hand here."
          units={withEmail}
          chosen={chosen}
          set={set}
        />
      )}
      <section
        aria-label="What will happen"
        aria-live="polite"
        data-testid="share-preview"
        className="space-y-1 rounded-card border border-border-hairline bg-surface-sunken p-4 text-body-sm"
      >
        {sharePreviewLines(picked.length, people).map((line, i) => (
          <p
            key={line}
            className={i === 0 ? "text-body-md font-semibold text-ink" : "text-ink-muted"}
          >
            {line}
          </p>
        ))}
        {over && (
          <p className="font-semibold text-danger">
            Tick {SHARE_LIMIT} at most at a time. Make those links, then come back for the rest.
          </p>
        )}
      </section>
      {state.status === "error" && (
        <p role="alert" className="rounded-control bg-danger-bg p-3 text-body-sm text-on-danger-bg">
          {state.message}
        </p>
      )}
      <div className="flex flex-wrap justify-end">
        <Button type="submit" variant="primary" disabled={pending || picked.length === 0 || over}>
          {pending ? "Making links…" : shareButtonLabel(picked.length, people)}
        </Button>
      </div>
    </form>
  );
}

function ShareGroup({
  id,
  title,
  hint,
  units,
  chosen,
  set,
}: {
  id: string;
  title: string;
  hint: string;
  units: readonly ShareUnit[];
  chosen: ReadonlySet<string>;
  set: (list: readonly ShareUnit[], on: boolean) => void;
}) {
  const ticked = units.filter((u) => chosen.has(shareKey(u))).length;
  const all = ticked === units.length;
  return (
    <fieldset className="min-w-0 space-y-2" aria-describedby={`${id}-hint`}>
      <legend className="font-serif text-headline-sm text-ink">
        {title} <span className="text-body-md text-ink-muted">({units.length})</span>
      </legend>
      <p id={`${id}-hint`} className="text-body-md text-ink-muted">
        {hint}
      </p>
      <label className="flex min-h-11 items-center gap-3 px-1 text-body-md font-semibold">
        <input
          type="checkbox"
          checked={all}
          ref={(el) => {
            if (el) el.indeterminate = ticked > 0 && !all;
          }}
          onChange={(e) => set(units, e.currentTarget.checked)}
          className="size-5 shrink-0 accent-action-secondary"
        />
        Tick all {units.length}
        <span className="sr-only"> · {title}</span>
      </label>
      <ul className="space-y-1 rounded-card border border-border-hairline p-2">
        {units.map((u) => (
          <li key={shareKey(u)} data-testid="share-row">
            <label className="flex min-h-11 items-start gap-3 px-1 py-2">
              <input
                type="checkbox"
                name="share"
                value={shareKey(u)}
                checked={chosen.has(shareKey(u))}
                onChange={(e) => set([u], e.currentTarget.checked)}
                className="mt-0.5 size-5 shrink-0 accent-action-secondary"
              />
              <span className="min-w-0">
                <span className="block text-label-lg font-semibold wrap-anywhere">{u.label}</span>
                <span className="block text-body-sm text-ink-muted wrap-anywhere">
                  {u.household ? `${bulkResultPeople(u)} · ` : ""}
                  {u.events.join(", ")}
                  {u.kind === "party" ? " · one link for all" : ""}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
