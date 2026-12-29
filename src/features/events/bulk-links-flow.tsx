"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { StepHeading } from "@/components/ui/stepper";
import { TextField } from "@/components/ui/text-field";
import {
  BULK_FILTERS,
  BULK_FILTER_LABEL,
  BULK_LINK_LIMIT,
  BULK_STATUS_LABEL,
  bulkCounts,
  bulkCreateLabel,
  bulkEventLine,
  bulkFilterOf,
  bulkPeopleLines,
  bulkPreviewLines,
  bulkResultPeople,
  bulkRowEvents,
  bulkSelectionTotals,
  bulkSkipLines,
  defaultBulkSelection,
  parseBulkDates,
  type BulkFilter,
  type BulkPreviewRow,
  type PrepareState,
} from "@/domain/events/bulk-links";
import { cn } from "@/lib/cn";
import { prepareInvitations, previewBulkLinks } from "@/server/events/bulk-link-actions";
import { Hidden } from "./event-forms";

const idle: PrepareState = { status: "idle" };
/** Rows drawn at once; "Show more" adds this many. A long guest list stays quick on a phone. */
const PAGE = 100;

export type BulkEventChoice = {
  id: string;
  name: string;
  date: string | null;
  /** People on this event's guest list who have no link yet and can be given one here (EVT-4). */
  waiting: number;
  /** More people on its list who can't get one here: a household's link, one that ended or was revoked. */
  blocked: number;
};

type Step = "choose" | "check";

/**
 * "Prepare invitations" (RF-03D, EVT-4, ADR-078 INV-2), on its own page. Two steps, then the
 * result: choose the events and dates; check who is invited, with the couple ticking exactly the
 * households to cover; prepare. Each household or guest gets an invitation to exactly the events
 * they are on (their place on each event's guest list). No link is made and nothing is sent: the
 * invitations are Not sent yet until their links are made. The database decides who may be
 * invited; the ticks only narrow it.
 */
export function BulkLinksFlow({
  workspaceId,
  events,
  unlisted,
  guestsHref,
  defaultExpires,
  zoneLabel,
  timeZone,
  allEventsLink,
  initialEvent = null,
  backHref,
}: {
  workspaceId: string;
  events: readonly BulkEventChoice[];
  /** Guests on no event's list: they can't get a link here until they are put on one. */
  unlisted: number;
  guestsHref: string;
  defaultExpires: string;
  zoneLabel: string;
  /** The wedding's IANA zone, to read the dates as the end of that day. */
  timeZone: string;
  /** Whether one link can cover several events. Off, only one event can be chosen at a time. */
  allEventsLink: boolean;
  /** Start with only this event chosen (from an event's own page). */
  initialEvent?: string | null;
  backHref: string;
}) {
  const [step, setStep] = useState<Step>("choose");
  const [focusKey, setFocusKey] = useState(0);
  // Start with the events somebody is waiting on; with none, all of them, so the page can say why
  // there is nobody (or the first, when one link can't cover several events).
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => {
    if (initialEvent && events.some((e) => e.id === initialEvent)) return new Set([initialEvent]);
    const waiting = events.filter((e) => e.waiting > 0);
    const start = waiting.length > 0 ? waiting : events;
    return new Set((allEventsLink ? start : start.slice(0, 1)).map((e) => e.id));
  });
  const eventNames = new Map(events.map((e) => [e.id, e.name]));
  const anyWaiting = events.some((e) => e.waiting > 0);
  // Kept in state and sent as hidden fields, so a refused attempt never clears what was typed.
  const [plusOnes, setPlusOnes] = useState("0");
  const [deadline, setDeadline] = useState("");
  const [expires, setExpires] = useState(defaultExpires);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  const [rows, setRows] = useState<readonly BulkPreviewRow[]>([]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState<BulkFilter>("new");
  const [shown, setShown] = useState(PAGE);

  // A new key for every different request, so a changed selection is never "the same request with
  // other details". A retry of an unchanged one keeps its key, and the database answers a repeat.
  const [keyBase, setKeyBase] = useState(() => crypto.randomUUID());
  const [state, formAction, pending] = useActionState(
    async (prev: PrepareState, form: FormData) => {
      const next = await prepareInvitations(prev, form);
      if (next.status === "ok") setKeyBase(crypto.randomUUID());
      return next;
    },
    idle,
  );

  if (state.status === "ok") return <PreparedResult state={state} backHref={backHref} />;

  const toggleEvent = (id: string, on: boolean) => {
    const next = new Set(allEventsLink ? chosen : []);
    if (on) next.add(id);
    else next.delete(id);
    setChosen(next);
  };

  const goCheck = async () => {
    const found: Record<string, string> = {};
    if (chosen.size === 0) found.events = "Choose at least one event.";
    const dates = parseBulkDates({ deadline, expires, timeZone, now: new Date() });
    if (!dates.ok) Object.assign(found, dates.errors);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setLoading(true);
    const result = await previewBulkLinks(workspaceId, [...chosen]);
    setLoading(false);
    if (result.status === "error") {
      setErrors({ events: result.message });
      return;
    }
    setRows(result.rows);
    setSelected(defaultBulkSelection(result.rows));
    setFilter(result.rows.some((r) => r.status === "new") ? "new" : "has_link");
    setShown(PAGE);
    setKeyBase(crypto.randomUUID());
    setStep("check");
    setFocusKey((k) => k + 1);
  };

  const backToChoose = () => {
    setStep("choose");
    setFocusKey((k) => k + 1);
  };

  const pick = (next: ReadonlySet<string>) => {
    setSelected(next);
    setKeyBase(crypto.randomUUID());
  };

  if (step === "choose") {
    return (
      <div className="space-y-6">
        <StepHeading
          compactPrompt
          title="Choose events and dates"
          prompt="Each household or guest is invited to the events they are on. You'll check who before anything is prepared."
          focusKey={focusKey}
        />
        <fieldset className="space-y-2">
          <legend className="text-label-lg font-semibold">Which events</legend>
          <p className="text-body-sm text-ink-muted">
            {allEventsLink
              ? "Someone on the guest lists of several events you tick gets one invitation that covers them. Untick an event to leave it out."
              : "Choose the event to prepare invitations for."}
          </p>
          <ul className="space-y-1">
            {events.map((e) => (
              <li key={e.id}>
                <label className="flex min-h-11 items-center gap-3">
                  <input
                    type={allEventsLink ? "checkbox" : "radio"}
                    name="eventChoice"
                    value={e.id}
                    checked={chosen.has(e.id)}
                    onChange={(event) => toggleEvent(e.id, event.target.checked)}
                    className="size-5 shrink-0 accent-action-secondary"
                  />
                  <span className="wrap-anywhere">
                    {e.name}
                    {e.date && <span className="text-body-sm text-ink-muted"> · {e.date}</span>}
                    <span className="block text-body-sm text-ink-muted">
                      {bulkEventLine({ people: e.waiting, blocked: e.blocked })}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {errors.events && (
            <p role="alert" className="text-body-sm text-danger">
              {errors.events}
            </p>
          )}
        </fieldset>

        {(!anyWaiting || unlisted > 0) && (
          <div
            role="note"
            data-testid="bulk-lists-note"
            className="space-y-2 rounded-card border border-border-hairline p-3 text-body-md"
          >
            {!anyWaiting && (
              <p>
                Nobody is waiting for an invitation. Invitations are prepared for the people on an
                event&apos;s guest list, so put your guests on the events they&apos;re coming to
                first.
              </p>
            )}
            {unlisted > 0 && (
              <p>
                {unlisted} {unlisted === 1 ? "guest isn't" : "guests aren't"} on any event&apos;s
                list, so they won&apos;t be invited here.
              </p>
            )}
            <Link
              href={`${guestsHref}${unlisted > 0 ? "?on=none" : ""}`}
              className="font-semibold text-action-emphasis underline underline-offset-4"
            >
              {unlisted > 0 ? "See them on the guest list" : "Go to the guest list"}
            </Link>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          <SelectField
            label="Plus-ones allowed"
            value={plusOnes}
            onChange={(e) => setPlusOnes(e.target.value)}
          >
            {[0, 1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Reply by"
            hint={`Optional. Closes at the end of that day, ${zoneLabel}. After that only you can change answers.`}
            type="date"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
            error={errors.deadline}
          />
          <TextField
            label="Links work until"
            type="date"
            required
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
            error={errors.expires}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" disabled={loading} onClick={() => void goCheck()}>
            {loading ? "Checking your guest list…" : "Next: Check who is invited"}
          </Button>
          <Link href={backHref} className={buttonClasses({ variant: "quiet" })}>
            Cancel
          </Link>
        </div>
      </div>
    );
  }

  const counts = bulkCounts(rows);
  const totals = bulkSelectionTotals(rows, selected);
  const filterCounts: Record<BulkFilter, number> = {
    new: counts.eligible,
    has_link: counts.hasLink,
    blocked: counts.expired + counts.revokedBefore + counts.tooLarge,
  };
  const visible = rows.filter((r) => bulkFilterOf(r.status) === filter);
  const eligibleRows = rows.filter((r) => r.status === "new");
  const overLimit = totals.households > BULK_LINK_LIMIT;
  const canCreate = totals.households > 0 && !overLimit && !pending;
  const toggleRow = (key: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(key);
    else next.delete(key);
    pick(next);
  };

  return (
    <form action={formAction} className="space-y-6" noValidate>
      <Hidden values={{ workspaceId, idempotencyKey: keyBase, plusOnes, deadline, expires }} />
      {[...chosen].map((id) => (
        <input key={id} type="hidden" name="eventId" value={id} />
      ))}
      {[...selected].map((key) => (
        <input key={key} type="hidden" name="includeKey" value={key} />
      ))}

      <StepHeading
        compactPrompt
        title="Check who is invited"
        prompt="Only the people you tick get an invitation."
        focusKey={focusKey}
      />
      <div className="space-y-2 rounded-card border border-border-hairline p-3 text-body-md">
        {bulkPreviewLines(counts, chosen.size).map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>

      <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
        {BULK_FILTERS.filter((f) => f === "new" || filterCounts[f] > 0).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => {
              setFilter(f);
              setShown(PAGE);
            }}
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-label-lg font-semibold transition-colors",
              filter === f
                ? "border-selected bg-selected text-on-selected"
                : "border-border-control bg-surface text-ink hover:border-action-primary",
            )}
          >
            {BULK_FILTER_LABEL[f]}
            <span
              className={cn(
                "rounded-full px-2 text-label-md",
                filter === f ? "bg-surface/20" : "bg-surface-sunken",
              )}
            >
              {filterCounts[f]}
            </span>
          </button>
        ))}
      </div>

      {filter === "new" && eligibleRows.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p role="status" className="text-body-md font-semibold">
            {totals.households} of {eligibleRows.length} ticked
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => pick(new Set(eligibleRows.slice(0, BULK_LINK_LIMIT).map((r) => r.key)))}
          >
            Tick all
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => pick(new Set())}>
            Untick all
          </Button>
        </div>
      )}
      {filter === "new" && eligibleRows.length > BULK_LINK_LIMIT && (
        <p className="text-body-sm text-ink-muted">
          One round covers {BULK_LINK_LIMIT} at most. Create those, then run this again for the
          rest.
        </p>
      )}

      {visible.length === 0 ? (
        <p className="text-body-md text-ink-muted">Nobody here.</p>
      ) : (
        <ul
          className="divide-y divide-border-hairline rounded-card border border-border-hairline"
          aria-label={`${BULK_FILTER_LABEL[filter]} (${visible.length})`}
        >
          {visible.slice(0, shown).map((r) => (
            <li key={r.key} className="px-3">
              {r.status === "new" ? (
                <label className="flex min-h-11 items-start gap-3 py-2">
                  <input
                    type="checkbox"
                    checked={selected.has(r.key)}
                    onChange={(e) => toggleRow(r.key, e.target.checked)}
                    className="mt-0.5 size-5 shrink-0 accent-action-secondary"
                  />
                  <span className="min-w-0 space-y-1">
                    <span className="block font-semibold wrap-anywhere">{r.label}</span>
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-ink-muted">
                      {r.guests} {r.guests === 1 ? "person" : "people"} ·{" "}
                      {bulkRowEvents(r, eventNames)}
                      {r.plusOne && <Badge tone="pending">Includes a plus-one a guest named</Badge>}
                    </span>
                    <RowNotes row={r} names={eventNames} />
                  </span>
                </label>
              ) : (
                <div className="space-y-1 py-2">
                  <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3">
                    <span className="font-semibold wrap-anywhere">{r.label}</span>
                    <span className="text-body-sm text-ink-muted">
                      {BULK_STATUS_LABEL[r.status]}
                    </span>
                  </div>
                  <RowNotes row={r} names={eventNames} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {visible.length > shown && (
        <Button type="button" variant="outline" onClick={() => setShown((n) => n + PAGE)}>
          Show more ({visible.length - shown} left)
        </Button>
      )}

      <div aria-live="polite" className="min-h-6">
        {overLimit && (
          <p role="alert" className="text-body-md text-danger">
            {totals.households} are ticked. Untick some: {BULK_LINK_LIMIT} at most at a time.
          </p>
        )}
        {state.status === "error" && (
          <p role="alert" className="text-body-md text-danger">
            {state.message}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!canCreate}>
          {pending
            ? "Preparing…"
            : totals.households > 0
              ? bulkCreateLabel(totals.households, totals.people)
              : "Tick someone to invite"}
        </Button>
        <Button type="button" variant="quiet" onClick={backToChoose}>
          Back to events and dates
        </Button>
      </div>
      <p className="text-body-sm text-ink-muted">
        Preparing sends nothing and makes no links. Each invitation is Not sent yet until it&apos;s
        sent.
      </p>
    </form>
  );
}

/**
 * What a row says beyond its name: who goes to which event when a household is mixed, and each
 * event on its lists that gets no link and why (EVT-4). Plain text, so nothing rests on colour.
 */
function RowNotes({ row, names }: { row: BulkPreviewRow; names: ReadonlyMap<string, string> }) {
  const people = row.status === "new" ? bulkPeopleLines(row, names) : null;
  const skipped = bulkSkipLines(row, names);
  if (!people && skipped.length === 0) return null;
  return (
    <span className="block space-y-0.5 text-body-sm text-ink-muted" data-testid="bulk-row-notes">
      {people?.map((line) => (
        <span key={line} className="block wrap-anywhere">
          {line}
        </span>
      ))}
      {skipped.map((line) => (
        <span key={line} className="block wrap-anywhere">
          {line}
        </span>
      ))}
    </span>
  );
}

function PreparedResult({
  state,
  backHref,
}: {
  state: Extract<PrepareState, { status: "ok" }>;
  backHref: string;
}) {
  return (
    <div className="space-y-4" data-testid="prepared-result">
      <p role="status" className="text-body-md font-semibold text-action-secondary">
        {state.message}
      </p>
      <div
        role="note"
        className="space-y-1 rounded-card border border-border-hairline bg-surface-raised p-3 text-body-md"
      >
        <p className="font-semibold">Ready to send, not sent</p>
        <p>
          Each invitation shows as Not sent yet in Invitations &amp; replies, and in your counts,
          until it&apos;s sent. Nobody can open one until its link is made: Send invitations emails
          each guest a link of their own, and Share by hand makes links for you to give out in
          person, by message or on paper.
        </p>
      </div>
      {state.leftOut > 0 && (
        <p className="text-body-md">
          {state.leftOut}{" "}
          {state.leftOut === 1 ? "household or guest was" : "households and guests were"} not ticked
          and {state.leftOut === 1 ? "has" : "have"} no invitation yet. Come back to this page when
          you are ready for them.
        </p>
      )}
      <ul className="space-y-2">
        {state.prepared.map((inv, i) => (
          <li key={`${inv.label}-${i}`} className="rounded-card border border-border-hairline p-3">
            <p className="text-label-lg font-semibold wrap-anywhere">{inv.label}</p>
            <p className="text-body-sm text-ink-muted wrap-anywhere">
              {inv.household ? `${bulkResultPeople(inv)} · ` : ""}
              {inv.events.join(", ")}
            </p>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <Link href={`${backHref}/send`} className={buttonClasses({ variant: "primary" })}>
          Send invitations
        </Link>
        <Link href={`${backHref}/share`} className={buttonClasses({ variant: "outline" })}>
          Share by hand
        </Link>
        <Link href={backHref} className={buttonClasses({ variant: "outline" })}>
          Back to invitations and replies
        </Link>
      </div>
    </div>
  );
}
