import "server-only";
import { toCsv } from "@/domain/guests/csv";

/**
 * A spreadsheet import's sample sheet as a CSV download (ADR-079). It holds only fictional example
 * rows, never wedding data; the routes that serve it still sit under the workspace so only
 * signed-in members get it. A BOM makes Excel read it as UTF-8, and every cell is written as text.
 */
export function sampleSheetResponse(rows: readonly (readonly string[])[], fileName: string) {
  return new Response(`﻿${toCsv(rows)}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${fileName.replace(/[^a-z0-9._-]/gi, "")}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
