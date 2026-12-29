"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ProgressBar } from "@/components/ui/progress-bar";
import { SelectField } from "@/components/ui/select-field";
import { VENDOR_CATEGORIES, type CandidateCategory } from "@/domain/candidates/categories";
import {
  candidateImportGuide,
  candidateImportTemplate,
  countByKind,
  kindCountText,
  type CandidateImportField,
} from "@/domain/candidates/import";
import {
  DoneMark,
  ImportResult,
  SpreadsheetImport,
  type ImportChoices,
  type MappingControlsProps,
} from "@/features/imports/spreadsheet-import";
import {
  commitCandidateImport,
  findImportedPhoto,
  previewCandidateImport,
  type CandidateImportCommitResult,
  type CandidateImportRowView,
  type ImportedPhotoJob,
  type ImportedPhotoResult,
} from "@/server/candidates/import-actions";

/** Records whose photos are looked for at once. The server also limits each member's pace. */
const PHOTO_WORKERS = 3;
const SHOWN_MISSING = 50;

/** The photo search after an import: progress, and the new records still without a photo. */
type PhotoRun = {
  total: number;
  done: number;
  added: number;
  missing: { index: number; id: string; name: string }[];
  /** At least one request is waiting for the member's photo budget to free up. */
  waiting: boolean;
  /** "idle": the search was not started (the box was unticked); the person can start it. */
  phase: "idle" | "running" | "stopping" | "stopped" | "finished";
  error?: string;
};

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const photosText = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;

const TYPE_OPTIONS: { value: CandidateCategory; label: string }[] = [
  { value: "venue", label: "Venue" },
  ...VENDOR_CATEGORIES.map((c) => ({ value: c.value, label: c.label })),
];

/** The import's own setting: a type for rows that don't say (or for every row). */
type Options = { defaultType: CandidateCategory | null };
type Choices = ImportChoices<CandidateImportField, Options>;
type Done = Extract<CandidateImportCommitResult, { ok: true }>;

/** Venue and vendor import (ADR-053) on the shared spreadsheet import (ADR-079). */
export function CandidateImportWizard({
  workspaceId,
  kind,
  currency,
  templateHref,
  venuesHref,
  vendorsHref,
}: {
  workspaceId: string;
  /** The list the person came from; a venue list makes Venue the type for rows that don't say. */
  kind: "venue" | "vendor" | null;
  currency: string;
  templateHref: string;
  venuesHref: string;
  vendorsHref: string;
}) {
  const guide = useMemo(() => candidateImportGuide(currency), [currency]);
  const sampleRows = useMemo(() => candidateImportTemplate(), []);
  const [findPhotos, setFindPhotos] = useState(true);
  const [photos, setPhotos] = useState<PhotoRun | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  // Counts the files imported, so "Import another file" starts a fresh wizard on its file picker.
  const [runs, setRuns] = useState(0);
  // The running photo search, so Stop, Start over and leaving the page can end it.
  const photoRun = useRef<{ stopping: boolean; cancelled: boolean } | null>(null);

  useEffect(
    () => () => {
      if (photoRun.current) photoRun.current.cancelled = true;
    },
    [],
  );

  async function preview(text: string, choices: Choices | null) {
    const res = await previewCandidateImport({
      workspaceId,
      csv: text,
      ...(choices
        ? {
            mapping: choices.mapping,
            options: {
              defaultType: choices.options.defaultType,
              keepInNotes: choices.extraColumns,
            },
          }
        : { initialType: kind === "venue" ? "venue" : null }),
    });
    if (!res.ok) return res;
    return {
      ok: true as const,
      headers: res.headers,
      rowCount: res.rowCount,
      samples: res.samples,
      choices: {
        mapping: res.mapping,
        extraColumns: res.options.keepInNotes,
        options: { defaultType: res.options.defaultType },
      },
      mappingError: res.mappingError,
      rows: res.rows,
      counts: res.counts,
    };
  }

  function onCommitted(res: Done, toImport: CandidateImportRowView[]) {
    setDone(res);
    // The search runs only when the review offered it: some row to import has somewhere to look.
    const lookForPhotos = findPhotos && toImport.some((r) => r.canFindPhoto);
    // Not awaited: the import is done, and the search reports its own progress.
    if (lookForPhotos && res.photoJobs.length + res.withoutPhotoSource.length > 0) {
      void searchPhotos(res.photoJobs);
    } else if (res.photoJobs.length > 0) {
      // Not started (unticked): offer it from the result instead.
      setPhotos({
        total: 0,
        done: 0,
        added: 0,
        missing: res.photoJobs.map((job, index) => ({ index, id: job.id, name: job.name })),
        waiting: false,
        phase: "idle",
      });
    }
  }

  function importAnother() {
    if (photoRun.current) photoRun.current.cancelled = true;
    photoRun.current = null;
    setPhotos(null);
    setDone(null);
    setRuns((n) => n + 1);
  }

  /**
   * Looks for each new record's photo, a few at a time, one request per record. Each request is
   * checked and paced by the server; a stop ends the search after the requests in flight.
   */
  async function searchPhotos(jobs: ImportedPhotoJob[], alreadyAdded = 0) {
    const run = { stopping: false, cancelled: false };
    photoRun.current = run;
    let next = 0;
    let waiting = 0;
    // Records with an answer; any other was never asked about (after a stop).
    const settled = new Set<number>();
    setPhotos({
      total: jobs.length,
      done: 0,
      added: alreadyAdded,
      missing: [],
      waiting: false,
      phase: "running",
    });

    const ask = async (job: ImportedPhotoJob): Promise<ImportedPhotoResult | null> => {
      for (;;) {
        let res: ImportedPhotoResult;
        try {
          res = await findImportedPhoto({ workspaceId, candidateId: job.id });
        } catch {
          // The request itself failed (offline, server restart): the record keeps no photo and
          // is listed as still needing one.
          return { status: "none" };
        }
        if (res.status !== "wait") return res;
        if (run.stopping || run.cancelled) return null;
        waiting++;
        setPhotos((p) => p && { ...p, waiting: true });
        await pause(Math.min(Math.max(res.retryInMs, 500), 20_000));
        waiting--;
        if (waiting === 0) setPhotos((p) => p && { ...p, waiting: false });
        if (run.stopping || run.cancelled) return null;
      }
    };

    const worker = async () => {
      while (!run.stopping && !run.cancelled) {
        const index = next++;
        const job = jobs[index];
        if (!job) return;
        const res = await ask(job);
        if (run.cancelled || res === null) return;
        if (res.status === "stop") {
          run.stopping = true;
          setPhotos((p) => p && { ...p, error: res.error });
          return;
        }
        settled.add(index);
        setPhotos(
          (p) =>
            p && {
              ...p,
              done: p.done + 1,
              added: p.added + (res.status === "added" ? 1 : 0),
              missing:
                res.status === "none"
                  ? [...p.missing, { index, id: job.id, name: job.name }]
                  : p.missing,
            },
        );
      }
    };

    await Promise.all(Array.from({ length: Math.min(PHOTO_WORKERS, jobs.length) }, worker));
    if (run.cancelled) return;
    photoRun.current = null;
    // Records never asked about (after a stop) still have no photo.
    const untried = jobs.flatMap((job, index) =>
      settled.has(index) ? [] : [{ index, id: job.id, name: job.name }],
    );
    setPhotos(
      (p) =>
        p && {
          ...p,
          waiting: false,
          missing: [...p.missing, ...untried].sort((a, b) => a.index - b.index),
          phase: run.stopping ? "stopped" : "finished",
        },
    );
  }

  /** Starts the search, or tries again for the records a search left without a photo. */
  function lookForPhotosNow() {
    if (!photos || photoRun.current) return;
    const jobs = photos.missing.map((m) => ({ id: m.id, name: m.name }));
    void searchPhotos(jobs, photos.added);
  }

  function stopPhotos() {
    if (!photoRun.current) return;
    photoRun.current.stopping = true;
    setPhotos((p) => p && { ...p, phase: "stopping" });
  }

  if (done) {
    const added = done.venues + done.vendors;
    const left = [
      done.skipped.invalid > 0 &&
        `${done.skipped.invalid} ${done.skipped.invalid === 1 ? "row that needed" : "rows that needed"} fixing`,
      done.skipped.duplicates > 0 &&
        `${done.skipped.duplicates} possible ${done.skipped.duplicates === 1 ? "duplicate" : "duplicates"}`,
    ].filter(Boolean);
    return (
      <ImportResult
        after={
          photos && (
            <ImportPhotos
              run={photos}
              noSource={done.withoutPhotoSource}
              recordHref={(id) => `/app/${workspaceId}/discover/${id}`}
              onStop={stopPhotos}
              onLook={lookForPhotosNow}
            />
          )
        }
      >
        <Card className="space-y-4">
          <div className="flex items-center gap-3">
            <DoneMark />
            <CardTitle>Import complete</CardTitle>
          </div>
          <p className="text-body-lg">
            Added {kindCountText(done)} to your lists.
            {left.length > 0 && ` Left out ${left.join(" and ")}.`}
          </p>
          {done.placesToCheck > 0 && (
            <p className="text-body-md text-ink-muted">
              {done.placesToCheck === 1
                ? "1 location was saved as written and is marked to check on its record."
                : `${done.placesToCheck} locations were saved as written and are marked to check on their records.`}
            </p>
          )}
          {added > 0 && (
            <p className="text-body-md text-ink-muted">
              {photos
                ? "Nothing was booked, contacted or sent. Add quotes and dates from each record."
                : "Nothing was booked, contacted or sent. Add photos, quotes and dates from each record."}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            {done.venues > 0 && (
              <ButtonLink
                href={venuesHref}
                variant={done.venues >= done.vendors ? "primary" : "outline"}
              >
                View venues
              </ButtonLink>
            )}
            {done.vendors > 0 && (
              <ButtonLink
                href={vendorsHref}
                variant={done.vendors > done.venues ? "primary" : "outline"}
              >
                View vendors
              </ButtonLink>
            )}
            <Button variant="quiet" onClick={importAnother}>
              Import another file
            </Button>
          </div>
        </Card>
      </ImportResult>
    );
  }

  return (
    <SpreadsheetImport<
      CandidateImportField,
      CandidateImportRowView,
      Options,
      CandidateImportCommitResult
    >
      key={runs}
      focusFile={runs > 0}
      rowNoun={{ one: "venue or vendor", many: "venues and vendors" }}
      guide={guide}
      sample={{ href: templateHref, rows: sampleRows }}
      sampleIntro={
        <p>
          One row per venue or vendor. Only <strong>Name</strong> and <strong>Type</strong> are
          needed; leave anything you don’t know blank. Columns we don’t have a place for can go into
          notes.
        </p>
      }
      extraColumnsLabel="Add to notes"
      existingPhrase="something already on your lists"
      duplicateNote="Two businesses can share a name."
      preview={preview}
      commit={({ text, choices, includeDuplicates, idempotencyKey }) =>
        commitCandidateImport({
          workspaceId,
          csv: text,
          mapping: choices.mapping,
          options: { defaultType: choices.options.defaultType, keepInNotes: choices.extraColumns },
          includeDuplicates,
          idempotencyKey,
        })
      }
      MappingControls={TypeControl}
      changes={(toImport) => {
        const placesToCheck = toImport.filter((r) => r.placeToCheck).length;
        const withPhotoSource = toImport.filter((r) => r.canFindPhoto).length;
        return (
          <>
            <li>Adds {kindCountText(countByKind(toImport))} to your lists.</li>
            {placesToCheck > 0 && (
              <li>
                {placesToCheck === 1
                  ? "1 location is saved as written and marked to check."
                  : `${placesToCheck} locations are saved as written and marked to check.`}
              </li>
            )}
            {findPhotos && withPhotoSource > 0 ? (
              <li>
                Then looks for a photo for{" "}
                {withPhotoSource === toImport.length
                  ? toImport.length === 1
                    ? "it"
                    : `each of the ${toImport.length}`
                  : `${withPhotoSource} of the ${toImport.length}`}{" "}
                from {withPhotoSource === 1 ? "its" : "their"} website or listing. Nothing is
                booked, contacted or sent.
              </li>
            ) : (
              <li>
                Nothing is booked, contacted or sent. Websites are saved as links and not visited,
                so you can add photos later from each record.
              </li>
            )}
          </>
        );
      }}
      reviewOptions={(toImport) => {
        const withPhotoSource = toImport.filter((r) => r.canFindPhoto).length;
        if (withPhotoSource === 0) return null;
        return (
          <label className="flex min-h-11 items-start gap-3 text-body-md">
            <input
              type="checkbox"
              className="mt-1 size-5 shrink-0 accent-action-secondary"
              checked={findPhotos}
              onChange={(e) => setFindPhotos(e.target.checked)}
            />
            <span>
              Look for photos after the import
              <span className="block text-body-sm text-ink-muted">
                We use the preview image on their website or listing.{" "}
                {withPhotoSource === toImport.length
                  ? "Every row has one to look at."
                  : `${withPhotoSource} of ${toImport.length} rows have one to look at.`}{" "}
                You can stop at any time and upload your own later.
              </span>
            </span>
          </label>
        );
      }}
      commitLabel={(toImport) => `Add ${kindCountText(countByKind(toImport))}`}
      onCommitted={onCommitted}
    />
  );
}

/** The type for rows that don't say, or for every row when the file has no Type column. */
function TypeControl({
  options,
  mapping,
  change,
}: MappingControlsProps<CandidateImportField, Options>) {
  const hasTypeColumn = mapping.type !== undefined;
  return (
    <SelectField
      label={hasTypeColumn ? "Type for rows that leave it blank" : "Type for every row"}
      hint={
        hasTypeColumn
          ? "Used when a row’s Type cell is blank."
          : "Your file has no Type column, so every row gets the type you choose."
      }
      value={options.defaultType ?? ""}
      onChange={(e) =>
        change({
          defaultType: TYPE_OPTIONS.find((o) => o.value === e.target.value)?.value ?? null,
        })
      }
      required={!hasTypeColumn}
      className="max-w-md"
    >
      <option value="">{hasTypeColumn ? "Mark them to fix" : "Choose a type…"}</option>
      {TYPE_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </SelectField>
  );
}

/** Progress of the photo search, then what it found and which new records still need a photo. */
function ImportPhotos({
  run,
  noSource,
  recordHref,
  onStop,
  onLook,
}: {
  run: PhotoRun;
  noSource: readonly { id: string; name: string }[];
  recordHref: (id: string) => string;
  onStop: () => void;
  onLook: () => void;
}) {
  const titleId = useId();
  const active = run.phase === "running" || run.phase === "stopping";
  const idle = run.phase === "idle";
  const missing = active || idle ? [] : [...run.missing, ...noSource];
  const notFound = run.missing.length;

  let summary: string;
  if (idle) {
    const n = run.missing.length;
    summary = `${n} new ${n === 1 ? "record has" : "records have"} a website or listing we can read a photo from. Nothing was visited.`;
  } else if (active) {
    summary = `Looking for photos for ${run.total} new ${run.total === 1 ? "record" : "records"}.`;
  } else if (run.error) {
    summary = `${run.error} Added ${photosText(run.added)} before that.`;
  } else if (run.phase === "stopped") {
    summary = `Stopped looking. Added ${photosText(run.added)}.`;
  } else if (run.total === 0) {
    summary = "None of the new records had a website or listing to look at.";
  } else {
    summary = [
      `Added ${photosText(run.added)}.`,
      notFound > 0 &&
        `No usable photo was found for ${notFound} ${notFound === 1 ? "record" : "records"}.`,
      noSource.length > 0 &&
        `${noSource.length} ${noSource.length === 1 ? "record had" : "records had"} no website or listing.`,
    ]
      .filter(Boolean)
      .join(" ");
  }

  return (
    <Card as="section" aria-labelledby={titleId} className="space-y-4" data-testid="import-photos">
      <CardTitle as="h3" id={titleId}>
        Photos
      </CardTitle>
      {/* Announces the start and the outcome; the bar's numbers are read on demand. */}
      <p aria-live="polite" className="text-body-md">
        {summary}
      </p>
      {active ? (
        <>
          <ProgressBar
            label="Checked"
            value={run.done}
            max={run.total}
            valueText={`${run.done} of ${run.total} · ${photosText(run.added)} added`}
          />
          <p className="text-body-sm text-ink-muted">
            {run.waiting
              ? "Pausing for a moment between websites…"
              : "From the preview image on each website or listing. Your import is already saved, so you can leave this page at any time."}
          </p>
          <Button variant="outline" onClick={onStop} disabled={run.phase === "stopping"}>
            {run.phase === "stopping" ? "Stopping…" : "Stop looking"}
          </Button>
        </>
      ) : idle ? (
        <Button variant="outline" onClick={onLook}>
          Look for photos
        </Button>
      ) : (
        <>
          {run.missing.length > 0 && (
            <Button variant="outline" onClick={onLook}>
              Look again ({run.missing.length})
            </Button>
          )}
          {missing.length > 0 && (
            <details className="group">
              <summary className="flex min-h-11 cursor-pointer items-center text-body-md font-semibold text-action-emphasis">
                Still without a photo ({missing.length})
              </summary>
              <p className="mt-1 text-body-sm text-ink-muted">
                Open one and choose Edit to upload a photo or use Fill from website.
              </p>
              <ul className="mt-2 space-y-1">
                {missing.slice(0, SHOWN_MISSING).map((m) => (
                  <li key={m.id}>
                    <Link
                      href={recordHref(m.id)}
                      className="inline-flex min-h-11 items-center text-body-md break-words text-action-emphasis underline underline-offset-4"
                    >
                      {m.name}
                    </Link>
                  </li>
                ))}
              </ul>
              {missing.length > SHOWN_MISSING && (
                <p className="text-body-sm text-ink-muted">
                  And {missing.length - SHOWN_MISSING} more on your lists.
                </p>
              )}
            </details>
          )}
        </>
      )}
    </Card>
  );
}
