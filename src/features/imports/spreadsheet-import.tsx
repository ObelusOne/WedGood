"use client";

import { Check, Download, FileSpreadsheet, RotateCcw } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type ComponentType,
  type DragEvent,
  type ReactNode,
} from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { TextAreaField } from "@/components/ui/text-area-field";
import { MAX_CSV_BYTES, MAX_CSV_ROWS, parseCsv, toCsv } from "@/domain/guests/csv";
import {
  EXAMPLE_ROW_WARNING,
  guideGroups,
  guideLabels,
  type ImportFieldGuide,
} from "@/domain/imports/guide";
import {
  fixListFileName,
  fixListSheet,
  importTally,
  isImported,
  leftOutPhrase,
  type ImportCounts,
  type ImportRowStatus,
  type ImportRowView,
} from "@/domain/imports/review";
import { cn } from "@/lib/cn";
import { FieldGuide, SamplePreview, StepTitle } from "./import-parts";

/**
 * The spreadsheet import every bulk upload uses (ADR-079): choose a file (with a sample sheet to
 * download or preview and a guide to each column), match its columns, then check every row and
 * confirm one save. Each import supplies its own fields, server preview and commit, and what the
 * review says the import changes. The browser sends only the file text and the person's choices;
 * the server re-reads and re-checks both for the preview and the save.
 */

/** What the person chose in the column step. */
export type ImportChoices<F extends string, O> = {
  /** Column index per field; a field without one is not imported. */
  mapping: Partial<Record<F, number>>;
  /** Columns kept in notes as "Column: value", for imports that offer `extraColumnsLabel`. */
  extraColumns: number[];
  /** The import's own settings, such as a type for every row. */
  options: O;
};

export type ImportPreviewView<F extends string, R extends ImportRowView<F>, O> =
  | {
      ok: true;
      headers: string[];
      rowCount: number;
      samples: string[];
      /** The choices the server read the rows with (its suggestion, the first time). */
      choices: ImportChoices<F, O>;
      /** Set when the choices can't be used yet; rows is then empty. */
      mappingError?: string | undefined;
      rows: R[];
      counts: ImportCounts;
    }
  | { ok: false; error: string };

export type ImportCommitView = { ok: true } | { ok: false; error: string };

export type MappingControlsProps<F extends string, O> = {
  options: O;
  mapping: Partial<Record<F, number>>;
  change: (options: O) => void;
};

type Done<C> = Extract<C, { ok: true }>;

export type SpreadsheetImportProps<
  F extends string,
  R extends ImportRowView<F>,
  O,
  C extends ImportCommitView,
> = {
  /** What one row of the file is: "guest", "venue or vendor". */
  rowNoun: { one: string; many: string };
  /** Every field, in the guide's order and groups. */
  guide: readonly ImportFieldGuide<F>[];
  /** The sample sheet: its download link and its rows (header first), for the preview. */
  sample: { href: string; rows: readonly (readonly string[])[] };
  /** One or two sentences above the sample sheet download. */
  sampleIntro: ReactNode;
  /** Offers "Add to notes" for columns with no field of their own. */
  extraColumnsLabel?: string | undefined;
  /** "someone already on your list": what a possible duplicate looks like. */
  existingPhrase: string;
  /** Why possible duplicates can be real: "Two different guests can share a name." */
  duplicateNote: string;
  /** Reads the file with these choices, or with suggested ones when `choices` is null. */
  preview: (
    text: string,
    choices: ImportChoices<F, O> | null,
  ) => Promise<ImportPreviewView<F, R, O>>;
  commit: (input: {
    text: string;
    choices: ImportChoices<F, O>;
    includeDuplicates: boolean;
    consented: boolean;
    idempotencyKey: string;
  }) => Promise<C>;
  /** Extra controls at the top of the column step. `change` re-reads the file. */
  MappingControls?: ComponentType<MappingControlsProps<F, O>> | undefined;
  /** The import's own lines in "What this import adds", as `<li>` items. */
  changes: (toImport: R[]) => ReactNode;
  /** Extra choices in the confirm card, such as looking for photos. */
  reviewOptions?: (toImport: R[]) => ReactNode;
  /** A box the person must tick before importing. */
  consent?: ReactNode;
  /** The import button: "Import 3 guests". */
  commitLabel: (toImport: R[]) => string;
  /**
   * Called once a save succeeds. The import then shows its own result in place of the wizard
   * (inside `ImportResult`), and remounts the wizard with `focusFile` to import another file.
   */
  onCommitted: (result: Done<C>, toImport: R[]) => void;
  /** Moves focus to the file picker on mount, after "Import another file". */
  focusFile?: boolean | undefined;
};

const statusLabel: Record<ImportRowStatus, string> = {
  ready: "Ready",
  duplicate: "Possible duplicate",
  invalid: "Needs fixing",
};
const statusTone = { ready: "confirmed", duplicate: "pending", invalid: "danger" } as const;

type Filter = "all" | ImportRowStatus;
const filterLabel: Record<Filter, string> = {
  all: "All rows",
  ready: "Ready",
  duplicate: "Possible duplicates",
  invalid: "Need fixing",
};

const SHOWN_ROWS = 100;
const SKIP = "skip";
const EXTRA = "notes-extra";
const KB = Math.round(MAX_CSV_BYTES / 1024);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function SpreadsheetImport<
  F extends string,
  R extends ImportRowView<F>,
  O,
  C extends ImportCommitView,
>(props: SpreadsheetImportProps<F, R, O, C>) {
  const { rowNoun, guide, MappingControls } = props;
  const [source, setSource] = useState<{ text: string; name: string } | null>(null);
  const [fileError, setFileError] = useState<string | undefined>();
  const [pasted, setPasted] = useState("");
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<ImportPreviewView<F, R, O> | null>(null);
  const [choices, setChoices] = useState<ImportChoices<F, O> | null>(null);
  const [showColumns, setShowColumns] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [includeDuplicates, setIncludeDuplicates] = useState(false);
  const [consented, setConsented] = useState(false);
  const [result, setResult] = useState<Extract<C, { ok: false }> | null>(null);
  const [pending, startTransition] = useTransition();
  // One key per file and set of choices: a retried or double-pressed import cannot save twice.
  const keyRef = useRef(crypto.randomUUID());
  // Only the latest preview request may update the page.
  const requestRef = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const matchHeading = useRef<HTMLHeadingElement>(null);
  const ids = useId();
  const hintId = `${ids}-file-hint`;
  const labels = guideLabels(guide);
  const fields = guide.map((g) => g.field);
  const groups = guideGroups(guide);

  // Where focus goes once the next render is on screen. Updates made inside a transition can
  // land after the next animation frame, so focus is moved after the commit, never on a timer.
  const focusNext = useRef<"match" | "file" | null>(props.focusFile ? "file" : null);
  useEffect(() => {
    const next = focusNext.current;
    if (!next) return;
    const target = next === "match" ? matchHeading.current : fileInput.current;
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  function destinationOf(index: number, c: ImportChoices<F, O>): string {
    const field = fields.find((f) => c.mapping[f] === index);
    if (field) return field;
    return c.extraColumns.includes(index) ? EXTRA : SKIP;
  }

  function runPreview(text: string, next: ImportChoices<F, O> | null, fresh = false) {
    const request = ++requestRef.current;
    keyRef.current = crypto.randomUUID();
    startTransition(async () => {
      const res = await props.preview(text, next);
      if (request !== requestRef.current) return;
      setPreview(res);
      if (!res.ok) return;
      setChoices(res.choices);
      if (fresh) {
        const unmatched = res.headers.some((_, i) => destinationOf(i, res.choices) === SKIP);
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
    setConsented(false);
    setSource({ text, name });
    runPreview(text, null, true);
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_CSV_BYTES) {
      setFileError(`That file is larger than ${KB} KB. Split it into smaller files.`);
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
    setSource(null);
    setPreview(null);
    setChoices(null);
    setResult(null);
    setPasted("");
    setFileError(undefined);
    if (fileInput.current) fileInput.current.value = "";
    focusNext.current = "file";
  }

  function changeColumn(index: number, dest: string) {
    if (!source || !choices) return;
    const mapping: Partial<Record<F, number>> = {};
    for (const f of fields) {
      const at = choices.mapping[f];
      // A field moves to the column just chosen for it; the column it leaves is no longer used.
      if (at !== undefined && at !== index && f !== dest) mapping[f] = at;
    }
    let extraColumns = choices.extraColumns.filter((i) => i !== index);
    if (dest === EXTRA) extraColumns = [...extraColumns, index];
    else if (dest !== SKIP) mapping[dest as F] = index;
    // A column that lost its field (taken by this one) is left out rather than guessed.
    const next = { ...choices, mapping, extraColumns };
    setChoices(next);
    runPreview(source.text, next);
  }

  function changeOptions(options: O) {
    if (!source || !choices) return;
    const next = { ...choices, options };
    setChoices(next);
    runPreview(source.text, next);
  }

  const ok = preview?.ok ? preview : null;
  const toImport = ok ? ok.rows.filter((r) => isImported(r.status, includeDuplicates)) : [];

  function commit() {
    if (!source || !choices) return;
    const rows = toImport;
    startTransition(async () => {
      const res = await props.commit({
        text: source.text,
        choices,
        includeDuplicates,
        consented,
        idempotencyKey: keyRef.current,
      });
      if (res.ok) props.onCommitted(res as Done<C>, rows);
      else setResult(res as Extract<C, { ok: false }>);
    });
  }

  /** The rows that need fixing, with what to fix, as a CSV to correct and import again. */
  function downloadFixList() {
    if (!source || !ok) return;
    const parsed = parseCsv(source.text, "rows");
    if (!parsed.ok) return;
    const sheet = fixListSheet(parsed.headers, parsed.rows, ok.rows, labels);
    const blob = new Blob([`﻿${toCsv(sheet)}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fixListFileName(source.name, rowNoun.many.replace(/\s+/g, "-"));
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  // ---------------------------------------------------------------- steps

  const usable = ok && choices && !ok.mappingError;
  const matched =
    ok && choices ? ok.headers.filter((_, i) => destinationOf(i, choices) !== SKIP).length : 0;
  const shown = ok ? ok.rows.filter((r) => filter === "all" || r.status === filter) : [];
  const tally = ok ? importTally(ok.counts, includeDuplicates) : null;
  const leftOut = tally ? leftOutPhrase(tally) : null;
  const examples = toImport.filter((r) => r.warnings.includes(EXAMPLE_ROW_WARNING)).length;
  const blocked = pending || toImport.length === 0 || (props.consent !== undefined && !consented);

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
                  · {plural(ok.rowCount, "row", "rows")} ·{" "}
                  {plural(ok.headers.length, "column", "columns")}
                </span>
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={startOver}>
              <RotateCcw aria-hidden="true" className="size-4" />
              Choose another file
            </Button>
          </Card>
        ) : (
          <>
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
                    Save your spreadsheet as CSV from Excel, Google Sheets or Numbers. Up to{" "}
                    {MAX_CSV_ROWS} rows and {KB} KB. Nothing is saved until you confirm.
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
                <details className="rounded-card border border-border-hairline bg-surface">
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

              <Card
                as="section"
                aria-labelledby={`${ids}-template`}
                className="space-y-4 self-start"
              >
                <CardTitle as="h3" id={`${ids}-template`}>
                  Start from our sample sheet
                </CardTitle>
                <div className="text-body-md">{props.sampleIntro}</div>
                <a
                  href={props.sample.href}
                  download
                  className={buttonClasses({ variant: "outline", size: "sm", className: "w-full" })}
                >
                  <Download aria-hidden="true" className="size-4" />
                  Download the sample sheet
                </a>
                <p className="text-body-sm text-ink-muted">
                  Already keep a list? Use it as it is. You’ll match its columns next. Preview the
                  sample or see what goes in each column below.
                </p>
              </Card>
            </div>

            <SamplePreview rows={props.sample.rows} rowNoun={rowNoun} />
            <FieldGuide guide={guide} />
          </>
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
      {ok && choices && (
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
            {MappingControls && (
              <MappingControls
                options={choices.options}
                mapping={choices.mapping}
                change={changeOptions}
              />
            )}

            <div
              className={cn(
                "flex flex-wrap items-center justify-between gap-2",
                MappingControls && "border-t border-border-hairline pt-4",
              )}
            >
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
                  const dest = destinationOf(i, choices);
                  const name = header || `Column ${i + 1}`;
                  const chosen = guide.find((g) => g.field === dest);
                  return (
                    <li
                      key={i}
                      className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,17rem)] sm:items-start sm:gap-4"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold break-words">{name}</p>
                        <p className="text-body-sm break-words text-ink-muted">
                          {ok.samples[i] ? `e.g. ${ok.samples[i]}` : "Empty in every row"}
                        </p>
                      </div>
                      <div className="min-w-0 space-y-1">
                        <select
                          aria-label={`Import “${name}” as`}
                          aria-describedby={chosen ? `${ids}-accepts-${i}` : undefined}
                          value={dest}
                          onChange={(e) => changeColumn(i, e.target.value)}
                          className={cn(
                            "block min-h-12 w-full rounded-control border bg-surface-sunken px-4 py-2 text-body-md text-ink focus-visible:border-focus",
                            dest === SKIP
                              ? "border-border-control text-ink-muted"
                              : "border-action-secondary",
                          )}
                        >
                          <option value={SKIP}>Don’t import</option>
                          {props.extraColumnsLabel && (
                            <option value={EXTRA}>{props.extraColumnsLabel}</option>
                          )}
                          {groups.map((group) => {
                            const options = group.fields.map((g) => (
                              <option key={g.field} value={g.field}>
                                {g.label}
                                {g.required === "Required" ? " (required)" : ""}
                              </option>
                            ));
                            return group.label ? (
                              <optgroup key={group.label} label={group.label}>
                                {options}
                              </optgroup>
                            ) : (
                              options
                            );
                          })}
                        </select>
                        {chosen && (
                          <p
                            id={`${ids}-accepts-${i}`}
                            className="text-body-sm break-words text-ink-muted"
                          >
                            {chosen.accepts}
                          </p>
                        )}
                      </div>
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

          <FieldGuide guide={guide} />
        </section>
      )}

      {/* ------------------------------------------------ 3. review */}
      {usable && tally && (
        <section aria-labelledby={`${ids}-review`} className="space-y-4">
          <StepTitle number={3} done={false} id={`${ids}-review`}>
            Check and import
          </StepTitle>

          <dl
            className="grid grid-cols-2 gap-3 md:grid-cols-4"
            data-testid="import-summary"
            aria-label="This file at a glance"
          >
            {[
              { label: "Rows in your file", value: tally.total, tone: "text-ink" },
              { label: "Ready to import", value: tally.toImport, tone: "text-status-confirmed-fg" },
              {
                label: includeDuplicates ? "Duplicates included" : "Possible duplicates",
                value: ok.counts.duplicate,
                tone: "text-ink",
              },
              {
                label: "Need fixing",
                value: ok.counts.invalid,
                tone: ok.counts.invalid > 0 ? "text-danger" : "text-ink",
              },
            ].map((s) => (
              <div
                key={s.label}
                className="flex flex-col-reverse justify-end rounded-card border border-border-hairline bg-surface px-4 py-3"
              >
                <dt className="text-body-sm text-ink-muted">{s.label}</dt>
                <dd className={cn("font-serif text-headline-md tabular-nums", s.tone)}>
                  {s.value}
                </dd>
              </div>
            ))}
          </dl>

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

          {ok.counts.invalid > 0 && filter !== "ready" && filter !== "duplicate" && (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <p className="text-body-md text-ink-muted">
                Rows that need fixing are left out. Download them with what to fix, correct them and
                import that file, or import the rest now and add those later.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="justify-self-start"
                onClick={downloadFixList}
              >
                <Download aria-hidden="true" className="size-4" />
                Download rows to fix ({ok.counts.invalid})
              </Button>
            </div>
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
                      {(Object.entries(r.errors) as [F, string][]).map(([f, msg]) => (
                        <li key={f} className="break-words">
                          <span className="font-semibold">{labels[f] ?? f}:</span> {msg}
                        </li>
                      ))}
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
              <p className="text-body-md" data-testid="import-nothing-new">
                {ok.counts.ready === 0 && ok.counts.duplicate > 0 && !includeDuplicates
                  ? `Every row looks like ${props.existingPhrase}, so nothing new would be added. If you imported this file before, those ${rowNoun.many} are already there. To add them anyway, include the possible duplicates below.`
                  : "No row is ready to import. Fix the rows marked “Needs fixing” in your spreadsheet, then choose the file again."}
              </p>
            ) : (
              <ul className="list-disc space-y-1 pl-5 text-body-md" data-testid="import-changes">
                {props.changes(toImport)}
                {leftOut && <li>Leaves out {leftOut}.</li>}
                {examples > 0 && (
                  <li>
                    Includes {plural(examples, "example row", "example rows")} from the sample
                    sheet. Delete {examples === 1 ? "it" : "them"} from your file if you don’t want{" "}
                    {examples === 1 ? "it" : "them"}.
                  </li>
                )}
              </ul>
            )}

            {props.reviewOptions?.(toImport)}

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
                  Also add the{" "}
                  {plural(ok.counts.duplicate, "possible duplicate", "possible duplicates")} as new.{" "}
                  {props.duplicateNote}
                </span>
              </label>
            )}

            {props.consent !== undefined && (
              <label className="flex min-h-11 items-start gap-3 text-body-md">
                <input
                  type="checkbox"
                  className="mt-1 size-5 shrink-0 accent-action-secondary"
                  checked={consented}
                  onChange={(e) => setConsented(e.target.checked)}
                />
                <span>{props.consent}</span>
              </label>
            )}

            {result && (
              <p role="alert" className="text-body-md text-danger">
                {result.error}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={commit} disabled={blocked}>
                {pending
                  ? "Importing…"
                  : toImport.length === 0
                    ? "Nothing to import"
                    : props.commitLabel(toImport)}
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

/**
 * Where an import shows its result in place of the wizard: announced, and focused once shown so
 * keyboard and screen reader users land on it. `after` follows outside the announcement.
 */
export function ImportResult({ children, after }: { children: ReactNode; after?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="space-y-4">
      <div ref={ref} tabIndex={-1} role="status" className="outline-none">
        {children}
      </div>
      {after}
    </div>
  );
}

/** A tick in a circle, for a result card's heading. */
export function DoneMark() {
  return (
    <span
      aria-hidden="true"
      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-status-confirmed-bg text-status-confirmed-fg"
    >
      <Check className="size-5" strokeWidth={2.5} />
    </span>
  );
}
