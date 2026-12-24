"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useActionState, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { StepHeading } from "@/components/ui/stepper";
import { TextField } from "@/components/ui/text-field";
import {
  BULK_CSV_FILENAME,
  BULK_FILTERS,
  BULK_FILTER_LABEL,
  BULK_LINK_LIMIT,
  BULK_STATUS_LABEL,
  bulkCounts,
  bulkCreateLabel,
  bulkFilterOf,
  bulkPreviewLines,
  bulkSelectionTotals,
  defaultBulkSelection,
  parseBulkDates,
  type BulkFilter,
  type BulkLinkResult,
  type BulkLinksState,
  type BulkPreviewRow,
} from "@/domain/events/bulk-links";
import { cn } from "@/lib/cn";
import { createBulkLinks, previewBulkLinks } from "@/server/events/bulk-link-actions";
import { Hidden } from "./event-forms";

const idle: BulkLinksState = { status: "idle" };

// The QR encoder loads only when the couple asks for the printable sheet.
const QrSheet = dynamic(() => import("./qr-sheet"), {
  ssr: false,
  loading: () => <p className="text-body-md text-ink-muted">Making QR codes…</p>,
});
/** Rows drawn at once; "Show more" adds this many. A long guest list stays quick on a phone. */
const PAGE = 100;

export type BulkEventChoice = { id: string; name: string; date: string | null };

type Step = "choose" | "check";

/**
 * "Create links for everyone not yet invited" (RF-03D, D4), on its own page. Two steps, then the
 * result: choose the events and dates; check who gets a link, with the couple ticking exactly the
 * households to cover; create. Nothing is sent. The new links appear once, with a mail-merge file;
 * leaving the page forgets them. The database decides who may get a link; the ticks only narrow it.
 */
export function BulkLinksFlow({
  workspaceId,
  events,
  defaultExpires,
  zoneLabel,
  timeZone,
  allEventsLink,
  backHref,
}: {
  workspaceId: string;
  events: readonly BulkEventChoice[];
  defaultExpires: string;
  zoneLabel: string;
  /** The wedding's IANA zone, to read the dates as the end of that day. */
  timeZone: string;
  /** Whether one link can cover several events. Off, only one event can be chosen at a time. */
  allEventsLink: boolean;
  backHref: string;
}) {
  const [step, setStep] = useState<Step>("choose");
  const [focusKey, setFocusKey] = useState(0);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(allEventsLink ? events.map((e) => e.id) : events.slice(0, 1).map((e) => e.id)),
  );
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
    async (prev: BulkLinksState, form: FormData) => {
      const next = await createBulkLinks(prev, form);
      if (next.status === "ok") setKeyBase(crypto.randomUUID());
      return next;
    },
    idle,
  );

  if (state.status === "ok") return <BulkLinksResult state={state} backHref={backHref} />;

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
          prompt="You'll check who gets a link before anything is created."
          focusKey={focusKey}
        />
        <fieldset className="space-y-2">
          <legend className="text-label-lg font-semibold">Which events</legend>
          <p className="text-body-sm text-ink-muted">
            {allEventsLink
              ? "Each household or guest gets one link that covers every event you tick. Untick an event to leave it out."
              : "Choose the event to create links for."}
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
            {loading ? "Checking your guest list…" : "Next: Check who gets a link"}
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
        title="Check who gets a link"
        prompt="Only the people you tick get a link."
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
                      {r.guests} {r.guests === 1 ? "person" : "people"}
                      {r.plusOne && <Badge tone="pending">Includes a plus-one a guest named</Badge>}
                    </span>
                  </span>
                </label>
              ) : (
                <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-2">
                  <span className="font-semibold wrap-anywhere">{r.label}</span>
                  <span className="text-body-sm text-ink-muted">{BULK_STATUS_LABEL[r.status]}</span>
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
            ? "Creating…"
            : totals.households > 0
              ? bulkCreateLabel(totals.households, totals.people)
              : "Tick someone to create links"}
        </Button>
        <Button type="button" variant="quiet" onClick={backToChoose}>
          Back to events and dates
        </Button>
      </div>
      <p className="text-body-sm text-ink-muted">
        Creating links sends nothing. You share them yourself, and each link is shown only once.
      </p>
    </form>
  );
}

/** Downloads text without sending it anywhere: the file is made here, from the links on screen. */
function saveText(text: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function BulkLinksResult({
  state,
  backHref,
}: {
  state: Extract<BulkLinksState, { status: "ok" }>;
  backHref: string;
}) {
  const [copied, setCopied] = useState<number | null>(null);
  const [copyFailed, setCopyFailed] = useState<number | null>(null);
  const [qr, setQr] = useState(false);
  const shown = state.links.some((l) => l.url !== null);
  const copy = async (i: number, link: BulkLinkResult) => {
    try {
      await navigator.clipboard.writeText(link.url ?? "");
      setCopied(i);
      setCopyFailed(null);
    } catch {
      setCopyFailed(i);
    }
  };
  return (
    <div className="space-y-8">
      <div className="space-y-4 print:hidden">
        <p role="status" className="text-body-md font-semibold text-action-secondary">
          {state.message}
        </p>
        {shown && (
          <div
            role="note"
            className="space-y-1 rounded-card border border-border-strong bg-surface-raised p-3 text-body-md"
          >
            <p className="font-semibold">Keep these links private</p>
            <p>
              Anyone who has a link, in the file or on a printed sheet, can answer for those guests.
              For privacy the links are shown only now. Leaving this page forgets them, and the file
              is not kept anywhere else. Delete it once you have used it.
            </p>
          </div>
        )}
        {state.leftOut > 0 && (
          <p className="text-body-md">
            {state.leftOut}{" "}
            {state.leftOut === 1 ? "household or guest was" : "households and guests were"} not
            ticked and still {state.leftOut === 1 ? "has" : "have"} no link. Come back to this page
            when you are ready for them.
          </p>
        )}
        {state.csv !== null && (
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="primary"
              onClick={() => saveText(state.csv ?? "", BULK_CSV_FILENAME, "text/csv;charset=utf-8")}
            >
              Download spreadsheet (CSV)
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-pressed={qr}
              onClick={() => setQr((v) => !v)}
            >
              QR codes to print
            </Button>
          </div>
        )}
        <ul className="space-y-2">
          {state.links.map((l, i) => (
            <li
              key={`${l.label}-${i}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border-hairline p-3"
            >
              <div className="min-w-0">
                <p className="text-label-lg font-semibold wrap-anywhere">{l.label}</p>
                <p className="text-body-sm text-ink-muted wrap-anywhere">
                  {l.household ? `${l.guests.join(", ")} · ` : ""}
                  {l.events.join(", ")}
                </p>
              </div>
              {l.url !== null && (
                <div className="text-right">
                  <Button type="button" variant="outline" onClick={() => void copy(i, l)}>
                    {copied === i ? "Copied" : "Copy link"}
                    <span className="sr-only"> for {l.label}</span>
                  </Button>
                  {copyFailed === i && (
                    <p role="status" className="mt-1 text-body-sm text-danger">
                      Your browser wouldn&apos;t copy it. Use the spreadsheet instead.
                    </p>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        <Link href={backHref} className={buttonClasses({ variant: "outline" })}>
          Back to events and invitations
        </Link>
      </div>
      {qr && shown && <QrSheet links={state.links} />}
    </div>
  );
}
