"use client";

import { Check, Download, FileSpreadsheet, RotateCcw } from "lucide-react";
import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type DragEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink, buttonClasses } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ProgressBar } from "@/components/ui/progress-bar";
import { SelectField } from "@/components/ui/select-field";
import { TextAreaField } from "@/components/ui/text-area-field";
import { VENDOR_CATEGORIES, type CandidateCategory } from "@/domain/candidates/categories";
import {
  CANDIDATE_IMPORT_FIELD_LABELS,
  CANDIDATE_IMPORT_GROUPS,
  CANDIDATE_IMPORT_FIELDS,
  countByKind,
  kindCountText,
  TEMPLATE_HELP,
  type CandidateColumnMapping,
  type CandidateImportField,
  type CandidateImportOptions,
  type CandidateRowStatus,
} from "@/domain/candidates/import";
import { cn } from "@/lib/cn";
import {
  commitCandidateImport,
  findImportedPhoto,
  previewCandidateImport,
  type CandidateImportCommitResult,
  type CandidateImportPreviewResult,
  type ImportedPhotoJob,
  type ImportedPhotoResult,
} from "@/server/candidates/import-actions";

const MAX_BYTES = 256 * 1024;
const SHOWN_ROWS = 100;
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

const statusLabel: Record<CandidateRowStatus, string> = {
  ready: "Ready",
  duplicate: "Possible duplicate",
  invalid: "Needs fixing",
};
const statusTone = { ready: "confirmed", duplicate: "pending", invalid: "danger" } as const;

type Filter = "all" | CandidateRowStatus;
const filterLabel: Record<Filter, string> = {
  all: "All rows",
  ready: "Ready",
  duplicate: "Possible duplicates",
  invalid: "Need fixing",
};

/** What a column of the file is imported as. */
type Destination = CandidateImportField | "notes-extra" | "skip";

const TYPE_OPTIONS: { value: CandidateCategory; label: string }[] = [
  { value: "venue", label: "Venue" },
  ...VENDOR_CATEGORIES.map((c) => ({ value: c.value, label: c.label })),
];

function destinationOf(
  index: number,
  mapping: CandidateColumnMapping,
  options: CandidateImportOptions,
): Destination {
  const field = CANDIDATE_IMPORT_FIELDS.find((f) => mapping[f] === index);
  if (field) return field;
  return options.keepInNotes.includes(index) ? "notes-extra" : "skip";
}

/** A numbered step heading; a finished step shows a tick instead of its number. */
function StepTitle({
  number,
  done,
  id,
  children,
  headingRef,
}: {
  number: number;
  done: boolean;
  id: string;
  children: ReactNode;
  headingRef?: Ref<HTMLHeadingElement> | undefined;
}) {
  return (
    <h2
      id={id}
      ref={headingRef}
      tabIndex={-1}
      className="flex items-center gap-3 font-serif text-headline-sm text-ink"
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-full font-sans text-label-lg font-semibold",
          done
            ? "bg-action-secondary text-on-action-secondary"
            : "border border-action-secondary text-action-secondary",
        )}
      >
        {done ? <Check className="size-4" strokeWidth={2.5} /> : number}
      </span>
      <span className="sr-only">{`Step ${number} of 3: `}</span>
      {children}
    </h2>
  );
}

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
  const [source, setSource] = useState<{ text: string; name: string } | null>(null);
  const [fileError, setFileError] = useState<string | undefined>();
  const [pasted, setPasted] = useState("");
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<CandidateImportPreviewResult | null>(null);
  const [mapping, setMapping] = useState<CandidateColumnMapping>({});
  const [options, setOptions] = useState<CandidateImportOptions>({
    defaultType: null,
    keepInNotes: [],
  });
  const [showColumns, setShowColumns] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [includeDuplicates, setIncludeDuplicates] = useState(false);
  const [result, setResult] = useState<CandidateImportCommitResult | null>(null);
  const [findPhotos, setFindPhotos] = useState(true);
  const [photos, setPhotos] = useState<PhotoRun | null>(null);
  // The running photo search, so Stop, Start over and leaving the page can end it.
  const photoRun = useRef<{ stopping: boolean; cancelled: boolean } | null>(null);
  const [pending, startTransition] = useTransition();
  // One key per file and set of choices: a retried or double-pressed import cannot save twice.
  const keyRef = useRef(crypto.randomUUID());
  // Only the latest preview request may update the page.
  const requestRef = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const matchHeading = useRef<HTMLHeadingElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const ids = useId();
  const hintId = `${ids}-file-hint`;

  useEffect(
    () => () => {
      if (photoRun.current) photoRun.current.cancelled = true;
    },
    [],
  );

  // Where focus goes once the next render is on screen. Updates made inside a transition can
  // land after the next animation frame, so focus is moved after the commit, never on a timer.
  const focusNext = useRef<"match" | "result" | "file" | null>(null);
  useEffect(() => {
    const next = focusNext.current;
    if (!next) return;
    const target =
      next === "match"
        ? matchHeading.current
        : next === "result"
          ? resultRef.current
          : fileInput.current;
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  function runPreview(
    text: string,
    next?: { mapping: CandidateColumnMapping; options: CandidateImportOptions },
    fresh = false,
  ) {
    const request = ++requestRef.current;
    keyRef.current = crypto.randomUUID();
    startTransition(async () => {
      const res = await previewCandidateImport({
        workspaceId,
        csv: text,
        ...(next
          ? { mapping: next.mapping, options: next.options }
          : { initialType: kind === "venue" ? "venue" : null }),
      });
      if (request !== requestRef.current) return;
      setPreview(res);
      if (!res.ok) return;
      setMapping(res.mapping);
      setOptions(res.options);
      if (fresh) {
        const unmatched = res.headers.some(
          (_, i) => destinationOf(i, res.mapping, res.options) === "skip",
        );
        setShowColumns(unmatched || Boolean(res.mappingError));
        setFilter("all");
        focusNext.current = "match";
      }
    });
  }

  function load(text: string, name: string) {
    setResult(null);
    setFileError(undefined);
    setIncludeDuplicates(false);
    setSource({ text, name });
    runPreview(text, undefined, true);
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_BYTES) {
      setFileError("That file is larger than 256 KB. Split it into smaller files.");
      return;
    }
    load(await file.text(), file.name);
  }

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragging(false);
    void onFile(e.dataTransfer.files[0]);
  }

  function startOver() {
    requestRef.current++;
    if (photoRun.current) photoRun.current.cancelled = true;
    photoRun.current = null;
    setPhotos(null);
    setSource(null);
    setPreview(null);
    setResult(null);
    setPasted("");
    setFileError(undefined);
    if (fileInput.current) fileInput.current.value = "";
    focusNext.current = "file";
  }

  function changeColumn(index: number, dest: Destination) {
    if (!source) return;
    const nextMapping: CandidateColumnMapping = {};
    for (const f of CANDIDATE_IMPORT_FIELDS) {
      const at = mapping[f];
      // A field moves to the column just chosen for it; the column it leaves is no longer used.
      if (at !== undefined && at !== index && f !== dest) nextMapping[f] = at;
    }
    let keep = options.keepInNotes.filter((i) => i !== index);
    if (dest === "notes-extra") keep = [...keep, index];
    else if (dest !== "skip") nextMapping[dest] = index;
    // A column that lost its field (taken by this one) is left out rather than guessed.
    const next = { mapping: nextMapping, options: { ...options, keepInNotes: keep } };
    setMapping(next.mapping);
    setOptions(next.options);
    runPreview(source.text, next);
  }

  function changeDefaultType(value: string) {
    if (!source) return;
    const defaultType = TYPE_OPTIONS.find((o) => o.value === value)?.value ?? null;
    const next = { mapping, options: { ...options, defaultType } };
    setOptions(next.options);
    runPreview(source.text, next);
  }

  function commit() {
    if (!source) return;
    // The search runs only when the review offered it: some row to import has somewhere to look.
    const lookForPhotos =
      findPhotos &&
      preview?.ok === true &&
      preview.rows.some(
        (r) =>
          r.canFindPhoto &&
          (r.status === "ready" || (includeDuplicates && r.status === "duplicate")),
      );
    startTransition(async () => {
      const res = await commitCandidateImport({
        workspaceId,
        csv: source.text,
        mapping,
        options,
        includeDuplicates,
        idempotencyKey: keyRef.current,
      });
      setResult(res);
      if (res.ok) focusNext.current = "result";
      // Not awaited: the import is done, and the search reports its own progress.
      if (res.ok && lookForPhotos && res.photoJobs.length + res.withoutPhotoSource.length > 0) {
        void searchPhotos(res.photoJobs);
      } else if (res.ok && res.photoJobs.length > 0) {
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
    });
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

  // ---------------------------------------------------------------- done

  if (result?.ok) {
    const added = result.venues + result.vendors;
    const left = [
      result.skipped.invalid > 0 &&
        `${result.skipped.invalid} ${result.skipped.invalid === 1 ? "row that needed" : "rows that needed"} fixing`,
      result.skipped.duplicates > 0 &&
        `${result.skipped.duplicates} possible ${result.skipped.duplicates === 1 ? "duplicate" : "duplicates"}`,
    ].filter(Boolean);
    return (
      <div className="space-y-4">
        <div ref={resultRef} tabIndex={-1} role="status" className="outline-none">
          <Card className="space-y-4">
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="flex size-10 shrink-0 items-center justify-center rounded-full bg-status-confirmed-bg text-status-confirmed-fg"
              >
                <Check className="size-5" strokeWidth={2.5} />
              </span>
              <CardTitle>Import complete</CardTitle>
            </div>
            <p className="text-body-lg">
              Added {kindCountText(result)} to your lists.
              {left.length > 0 && ` Left out ${left.join(" and ")}.`}
            </p>
            {result.placesToCheck > 0 && (
              <p className="text-body-md text-ink-muted">
                {result.placesToCheck === 1
                  ? "1 location was saved as written and is marked to check on its record."
                  : `${result.placesToCheck} locations were saved as written and are marked to check on their records.`}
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
              {result.venues > 0 && (
                <ButtonLink
                  href={venuesHref}
                  variant={result.venues >= result.vendors ? "primary" : "outline"}
                >
                  View venues
                </ButtonLink>
              )}
              {result.vendors > 0 && (
                <ButtonLink
                  href={vendorsHref}
                  variant={result.vendors > result.venues ? "primary" : "outline"}
                >
                  View vendors
                </ButtonLink>
              )}
              <Button variant="quiet" onClick={startOver}>
                Import another file
              </Button>
            </div>
          </Card>
        </div>
        {photos && (
          <ImportPhotos
            run={photos}
            noSource={result.withoutPhotoSource}
            recordHref={(id) => `/app/${workspaceId}/discover/${id}`}
            onStop={stopPhotos}
            onLook={lookForPhotosNow}
          />
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------- steps

  const ok = preview?.ok ? preview : null;
  const usable = ok && !ok.mappingError;
  const matched = ok
    ? ok.headers.filter((_, i) => destinationOf(i, mapping, options) !== "skip").length
    : 0;
  const shown = ok ? ok.rows.filter((r) => filter === "all" || r.status === filter) : [];
  const toImport = ok
    ? ok.rows.filter((r) => r.status === "ready" || (includeDuplicates && r.status === "duplicate"))
    : [];
  const importCounts = countByKind(toImport);
  const placesToCheck = toImport.filter((r) => r.placeToCheck).length;
  const withPhotoSource = toImport.filter((r) => r.canFindPhoto).length;
  const searchingPhotos = findPhotos && withPhotoSource > 0;
  const hasTypeColumn = mapping.type !== undefined;

  return (
    <div className="space-y-10">
      {/* ------------------------------------------------ 1. the file */}
      <section aria-labelledby={`${ids}-file`} className="space-y-4">
        <StepTitle number={1} done={Boolean(ok)} id={`${ids}-file`}>
          Choose your spreadsheet
        </StepTitle>

        {source && ok ? (
          <Card className="flex flex-wrap items-center justify-between gap-3 py-4 sm:py-4">
            <div className="flex min-w-0 items-center gap-3">
              <FileSpreadsheet
                aria-hidden="true"
                className="size-6 shrink-0 text-action-secondary"
              />
              <p className="min-w-0 text-body-md">
                <span className="font-semibold break-words">{source.name}</span>
                <span className="text-ink-muted">
                  {" "}
                  · {ok.rowCount} {ok.rowCount === 1 ? "row" : "rows"} · {ok.headers.length}{" "}
                  {ok.headers.length === 1 ? "column" : "columns"}
                </span>
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={startOver}>
              <RotateCcw aria-hidden="true" className="size-4" />
              Choose another file
            </Button>
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="space-y-4">
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                data-dragging={dragging || undefined}
                className="flex cursor-pointer flex-col items-center justify-center gap-3 rounded-card border-2 border-dashed border-border-control bg-surface px-5 py-10 text-center transition-colors hover:border-action-secondary has-focus-visible:border-focus has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus data-dragging:border-action-secondary data-dragging:bg-action-secondary-subtle sm:py-12"
              >
                <FileSpreadsheet
                  aria-hidden="true"
                  className="size-10 text-action-secondary"
                  strokeWidth={1.25}
                />
                <span className="font-serif text-headline-sm text-ink">
                  <span className="hidden pointer-fine:inline">Drop your CSV file here</span>
                  <span className="pointer-fine:hidden">Add your CSV file</span>
                </span>
                <span
                  aria-hidden="true"
                  className={buttonClasses({ variant: "primary", size: "sm" })}
                >
                  Choose a file
                </span>
                <span id={hintId} className="max-w-md text-body-sm text-ink-muted">
                  Save your spreadsheet as CSV from Excel, Google Sheets or Numbers. Up to 500 rows
                  and 256 KB. Nothing is saved until you confirm.
                </span>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
                  aria-label="Choose a CSV file"
                  aria-describedby={hintId}
                  className="sr-only"
                  onChange={(e) => void onFile(e.target.files?.[0])}
                />
              </label>
              {fileError && (
                <p role="alert" className="text-body-md text-danger">
                  {fileError}
                </p>
              )}
              <details className="group rounded-card border border-border-hairline bg-surface">
                <summary className="flex min-h-12 cursor-pointer list-none items-center px-5 text-body-md font-semibold text-action-emphasis underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden">
                  Or paste rows from your spreadsheet
                </summary>
                <div className="space-y-3 px-5 pb-5">
                  <TextAreaField
                    label="Rows with their header row"
                    hint="Select the cells in your spreadsheet, including the header row, then copy and paste them here."
                    rows={6}
                    value={pasted}
                    onChange={(e) => setPasted(e.target.value)}
                    spellCheck={false}
                    className="[&_textarea]:font-mono [&_textarea]:text-body-sm"
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={pasted.trim() === "" || pending}
                    onClick={() => load(pasted, "Pasted rows")}
                  >
                    Use these rows
                  </Button>
                </div>
              </details>
            </div>

            <Card as="section" aria-labelledby={`${ids}-template`} className="space-y-4 self-start">
              <CardTitle as="h3" id={`${ids}-template`}>
                Start from our template
              </CardTitle>
              <p className="text-body-md">
                One row per venue or vendor. Only <strong>Name</strong> and <strong>Type</strong>{" "}
                are needed; leave anything you don’t know blank.
              </p>
              <a
                href={templateHref}
                download
                className={buttonClasses({ variant: "outline", size: "sm", className: "w-full" })}
              >
                <Download aria-hidden="true" className="size-4" />
                Download the template
              </a>
              <p className="text-body-sm text-ink-muted">
                Already keep a list? Use it as it is. You’ll match its columns next, and columns we
                don’t have a place for can go into notes.
              </p>
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center text-body-sm font-semibold text-action-emphasis">
                  What goes in each column
                </summary>
                <dl className="mt-2 space-y-2 text-body-sm">
                  {TEMPLATE_HELP.map(({ field, text }) => (
                    <div key={field}>
                      <dt className="font-semibold">{CANDIDATE_IMPORT_FIELD_LABELS[field]}</dt>
                      <dd className="text-ink-muted">
                        {field === "price"
                          ? text.replace("your wedding's currency", currency)
                          : text}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            </Card>
          </div>
        )}

        <div aria-live="polite">
          {pending && !ok && source && (
            <p className="text-body-md text-ink-muted">Reading your file…</p>
          )}
          {preview && !preview.ok && (
            <p role="alert" className="text-body-md text-danger">
              {preview.error}
            </p>
          )}
        </div>
      </section>

      {/* ------------------------------------------------ 2. columns */}
      {ok && (
        <section aria-labelledby={`${ids}-match`} className="space-y-4">
          <StepTitle
            number={2}
            done={Boolean(usable)}
            id={`${ids}-match`}
            headingRef={matchHeading}
          >
            Match your columns
          </StepTitle>

          <Card className="space-y-5">
            <SelectField
              label={hasTypeColumn ? "Type for rows that leave it blank" : "Type for every row"}
              hint={
                hasTypeColumn
                  ? "Used when a row’s Type cell is blank."
                  : "Your file has no Type column, so every row gets the type you choose."
              }
              value={options.defaultType ?? ""}
              onChange={(e) => changeDefaultType(e.target.value)}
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

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline pt-4">
              <p className="text-body-md">
                {matched === ok.headers.length
                  ? `All ${ok.headers.length} columns are matched.`
                  : `${matched} of ${ok.headers.length} columns are matched. Columns set to “Don’t import” are left out.`}
                {pending && <span className="text-ink-muted"> Updating…</span>}
              </p>
              <Button
                variant="quiet"
                aria-expanded={showColumns}
                aria-controls={`${ids}-columns`}
                onClick={() => setShowColumns((v) => !v)}
              >
                {showColumns ? "Hide columns" : "Check or change"}
              </Button>
            </div>

            {showColumns && (
              <ul id={`${ids}-columns`} className="divide-y divide-border-hairline">
                {ok.headers.map((header, i) => {
                  const dest = destinationOf(i, mapping, options);
                  const name = header || `Column ${i + 1}`;
                  return (
                    <li
                      key={i}
                      className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,17rem)] sm:items-center sm:gap-4"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold break-words">{name}</p>
                        <p className="text-body-sm break-words text-ink-muted">
                          {ok.samples[i] ? `e.g. ${ok.samples[i]}` : "Empty in every row"}
                        </p>
                      </div>
                      <select
                        aria-label={`Import “${name}” as`}
                        value={dest}
                        onChange={(e) => changeColumn(i, e.target.value as Destination)}
                        className={cn(
                          "block min-h-12 w-full rounded-control border bg-surface-sunken px-4 py-2 text-body-md text-ink focus-visible:border-focus",
                          dest === "skip"
                            ? "border-border-control text-ink-muted"
                            : "border-action-secondary",
                        )}
                      >
                        <option value="skip">Don’t import</option>
                        <option value="notes-extra">Add to notes</option>
                        {CANDIDATE_IMPORT_GROUPS.map((group) => (
                          <optgroup key={group.label} label={group.label}>
                            {group.fields.map((f) => (
                              <option key={f} value={f}>
                                {CANDIDATE_IMPORT_FIELD_LABELS[f]}
                                {f === "name" ? " (required)" : ""}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </li>
                  );
                })}
              </ul>
            )}

            {ok.mappingError && (
              <p role="alert" className="text-body-md text-danger">
                {ok.mappingError}
              </p>
            )}
          </Card>
        </section>
      )}

      {/* ------------------------------------------------ 3. review */}
      {usable && (
        <section aria-labelledby={`${ids}-review`} className="space-y-4">
          <StepTitle number={3} done={false} id={`${ids}-review`}>
            Check and import
          </StepTitle>

          <div role="group" aria-label="Show rows" className="flex flex-wrap gap-2">
            {(["all", "ready", "duplicate", "invalid"] as const)
              .filter((f) => f === "all" || ok.counts[f] > 0)
              .map((f) => {
                const count = f === "all" ? ok.rows.length : ok.counts[f];
                return (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                    className={cn(
                      "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-label-lg font-semibold transition-colors",
                      filter === f
                        ? "border-selected bg-selected text-on-selected"
                        : "border-border-control bg-surface text-ink hover:border-action-primary",
                    )}
                  >
                    {filterLabel[f]}
                    <span
                      className={cn(
                        "rounded-full px-2 text-label-md",
                        filter === f ? "bg-surface/20" : "bg-surface-sunken",
                      )}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
          </div>

          {ok.counts.invalid > 0 && filter !== "ready" && (
            <p className="text-body-md text-ink-muted">
              Rows that need fixing are left out. Fix them in your spreadsheet and choose the file
              again, or import the rest now and add those later.
            </p>
          )}

          <ul className="space-y-2" aria-label={`${filterLabel[filter]} (${shown.length})`}>
            {shown.slice(0, SHOWN_ROWS).map((r) => (
              <li key={r.line}>
                <Card
                  className={cn(
                    "space-y-1.5 p-4 sm:p-4",
                    r.status === "invalid" && "border-danger/40",
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="min-w-0 font-semibold break-words">
                      {r.name || <span className="text-ink-muted">No name</span>}
                      <span className="font-normal text-ink-muted"> · row {r.line}</span>
                    </p>
                    <Badge tone={statusTone[r.status]}>{statusLabel[r.status]}</Badge>
                  </div>
                  {r.summary && (
                    <p className="text-body-sm break-words text-ink-muted">{r.summary}</p>
                  )}
                  {Object.keys(r.errors).length > 0 && (
                    <ul className="space-y-0.5 text-body-sm text-danger">
                      {(Object.entries(r.errors) as [CandidateImportField, string][]).map(
                        ([f, msg]) => (
                          <li key={f} className="break-words">
                            <span className="font-semibold">
                              {CANDIDATE_IMPORT_FIELD_LABELS[f]}:
                            </span>{" "}
                            {msg}
                          </li>
                        ),
                      )}
                    </ul>
                  )}
                  {r.duplicateOf && (
                    <p className="text-body-sm break-words">
                      Looks like {r.duplicateOf}. Left out unless you include possible duplicates.
                    </p>
                  )}
                  {r.warnings.map((w) => (
                    <p key={w} className="text-body-sm break-words text-ink-muted">
                      {w}
                    </p>
                  ))}
                </Card>
              </li>
            ))}
          </ul>
          {shown.length > SHOWN_ROWS && (
            <p className="text-body-sm text-ink-muted">
              Showing the first {SHOWN_ROWS} of {shown.length}. Every row is checked.
            </p>
          )}

          <Card as="section" aria-labelledby={`${ids}-changes`} className="space-y-4">
            <CardTitle as="h3" id={`${ids}-changes`}>
              What this import adds
            </CardTitle>
            {toImport.length === 0 ? (
              <p className="text-body-md" data-testid="candidate-import-nothing">
                {ok.counts.ready === 0 && ok.counts.duplicate > 0 && !includeDuplicates
                  ? "Every row looks like something already on your lists, so nothing new would be added. If you imported this file before, those records are already there. To add them anyway, include the possible duplicates below."
                  : "No row is ready to import. Fix the rows marked “Needs fixing” in your spreadsheet, then choose the file again."}
              </p>
            ) : (
              <ul
                className="list-disc space-y-1 pl-5 text-body-md"
                data-testid="candidate-import-changes"
              >
                <li>Adds {kindCountText(importCounts)} to your lists.</li>
                {(ok.counts.invalid > 0 || (ok.counts.duplicate > 0 && !includeDuplicates)) && (
                  <li>
                    Leaves out{" "}
                    {[
                      ok.counts.invalid > 0 &&
                        `${ok.counts.invalid} ${ok.counts.invalid === 1 ? "row that needs" : "rows that need"} fixing`,
                      ok.counts.duplicate > 0 &&
                        !includeDuplicates &&
                        `${ok.counts.duplicate} possible ${ok.counts.duplicate === 1 ? "duplicate" : "duplicates"}`,
                    ]
                      .filter(Boolean)
                      .join(" and ")}
                    .
                  </li>
                )}
                {placesToCheck > 0 && (
                  <li>
                    {placesToCheck === 1
                      ? "1 location is saved as written and marked to check."
                      : `${placesToCheck} locations are saved as written and marked to check.`}
                  </li>
                )}
                {searchingPhotos ? (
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
                    Nothing is booked, contacted or sent. Websites are saved as links and not
                    visited, so you can add photos later from each record.
                  </li>
                )}
              </ul>
            )}

            {withPhotoSource > 0 && (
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
            )}

            {ok.counts.duplicate > 0 && (
              <label className="flex min-h-11 items-start gap-3 text-body-md">
                <input
                  type="checkbox"
                  className="mt-1 size-5 shrink-0 accent-action-secondary"
                  checked={includeDuplicates}
                  onChange={(e) => {
                    keyRef.current = crypto.randomUUID();
                    setIncludeDuplicates(e.target.checked);
                  }}
                />
                <span>
                  Also add the {ok.counts.duplicate} possible{" "}
                  {ok.counts.duplicate === 1 ? "duplicate" : "duplicates"} as new records. Two
                  businesses can share a name.
                </span>
              </label>
            )}

            {result && !result.ok && (
              <p role="alert" className="text-body-md text-danger">
                {result.error}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={commit} disabled={pending || toImport.length === 0}>
                {pending
                  ? "Importing…"
                  : toImport.length === 0
                    ? "Nothing to import"
                    : `Add ${kindCountText(importCounts)}`}
              </Button>
              <Button variant="quiet" onClick={startOver} disabled={pending}>
                Start over
              </Button>
            </div>
          </Card>
        </section>
      )}
    </div>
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
