"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import {
  GUEST_SAMPLE_SHEET,
  guestImportGuide,
  IMPORT_FIELD_LABELS,
  planImportHouseholds,
  type ImportField,
} from "@/domain/guests/import";
import { sampleSheetRows } from "@/domain/imports/guide";
import {
  DoneMark,
  ImportResult,
  SpreadsheetImport,
  type ImportChoices,
} from "@/features/imports/spreadsheet-import";
import {
  commitGuestImport,
  previewGuestImport,
  type ImportCommitResult,
  type PreviewRowView,
} from "@/server/guests/actions";

const guestsText = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

/** Guest list import (ADR-021) on the shared spreadsheet import (ADR-079). */
export function ImportWizard({
  workspaceId,
  listHref,
  templateHref,
  sides,
}: {
  workspaceId: string;
  listHref: string;
  templateHref: string;
  /** The wedding's side names, for the field guide. */
  sides: string[];
}) {
  const guide = useMemo(() => guestImportGuide(sides), [sides]);
  const sampleRows = useMemo(() => sampleSheetRows(GUEST_SAMPLE_SHEET, IMPORT_FIELD_LABELS), []);
  // Active household names from the last preview, for "Joins … / Creates …".
  const [existingHouseholds, setExistingHouseholds] = useState<string[]>([]);
  const [done, setDone] = useState<Extract<ImportCommitResult, { ok: true }> | null>(null);
  // Counts the files imported, so "Import another file" starts a fresh wizard on its file picker.
  const [runs, setRuns] = useState(0);

  async function preview(text: string, choices: ImportChoices<ImportField, null> | null) {
    const res = await previewGuestImport({
      workspaceId,
      csv: text,
      ...(choices && { mapping: choices.mapping }),
    });
    if (!res.ok) return res;
    setExistingHouseholds(res.existingHouseholds ?? []);
    return {
      ok: true as const,
      headers: res.headers,
      rowCount: res.rowCount,
      samples: res.samples,
      choices: { mapping: res.mapping, extraColumns: [], options: null },
      mappingError: res.mappingError,
      rows: res.rows,
      counts: res.counts,
    };
  }

  if (done) {
    return (
      <ImportResult>
        <Card className="space-y-4">
          <div className="flex items-center gap-3">
            <DoneMark />
            <CardTitle>Import complete</CardTitle>
          </div>
          <p className="text-body-lg">
            Added {guestsText(done.imported)}.
            {done.skipped.duplicates > 0 &&
              ` Left out ${done.skipped.duplicates} possible ${done.skipped.duplicates === 1 ? "duplicate" : "duplicates"}.`}
            {done.skipped.invalid > 0 &&
              ` Left out ${done.skipped.invalid} ${done.skipped.invalid === 1 ? "row" : "rows"} that needed fixing.`}
          </p>
          <p className="text-body-md text-ink-muted">
            Nothing was sent to anyone. Add them to events from each event’s guest list.
          </p>
          <div className="flex flex-wrap gap-3">
            <a
              href={listHref}
              className="inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4"
            >
              View your guest list
            </a>
            <Button
              variant="quiet"
              onClick={() => {
                setDone(null);
                setRuns((n) => n + 1);
              }}
            >
              Import another file
            </Button>
          </div>
        </Card>
      </ImportResult>
    );
  }

  return (
    <SpreadsheetImport<ImportField, PreviewRowView, null, ImportCommitResult>
      key={runs}
      focusFile={runs > 0}
      rowNoun={{ one: "guest", many: "guests" }}
      guide={guide}
      sample={{ href: templateHref, rows: sampleRows }}
      sampleIntro={
        <p>
          One row per person. Only a <strong>name</strong> is needed; leave anything you don’t know
          blank. Give people who share an invitation the same <strong>Household</strong>.
        </p>
      }
      existingPhrase="someone already on your list"
      duplicateNote="Two different guests can share a name or an email."
      preview={preview}
      commit={({ text, choices, includeDuplicates, consented, idempotencyKey }) =>
        commitGuestImport({
          workspaceId,
          csv: text,
          mapping: choices.mapping,
          includeDuplicates,
          acknowledged: consented,
          idempotencyKey,
        })
      }
      changes={(rows) => {
        const households = planImportHouseholds(
          rows.map((r) => r.household),
          existingHouseholds,
        );
        return (
          <>
            <li>
              Adds {rows.length} {rows.length === 1 ? "person" : "people"} to your master guest
              list.
            </li>
            {households.joining.length > 0 && (
              <li className="break-words">
                Joins{" "}
                {households.joining.length === 1 ? "an existing household" : "existing households"}:{" "}
                {households.joining.map((h) => `${h.name} (${h.people})`).join(", ")}.
              </li>
            )}
            {households.creating.length > 0 && (
              <li className="break-words">
                Creates {households.creating.length}{" "}
                {households.creating.length === 1 ? "household" : "households"}:{" "}
                {households.creating
                  .slice(0, 8)
                  .map((h) => `${h.name} (${h.people})`)
                  .join(", ")}
                {households.creating.length > 8
                  ? ` and ${households.creating.length - 8} more`
                  : ""}
                .
              </li>
            )}
            {households.withoutHousehold > 0 && (
              <li>
                {households.withoutHousehold}{" "}
                {households.withoutHousehold === 1 ? "person has" : "people have"} no household.
              </li>
            )}
            <li>
              No event changes. Imported people aren’t invited to anything yet: add them from each
              event’s guest list.
            </li>
          </>
        );
      }}
      consent={
        <>
          I have these guests&apos; contact details for wedding planning and will only share them as
          needed. Nothing is emailed or sent to them by importing.
        </>
      }
      commitLabel={(rows) => `Import ${guestsText(rows.length)}`}
      onCommitted={(result) => setDone(result)}
    />
  );
}
