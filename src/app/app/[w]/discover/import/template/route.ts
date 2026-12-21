import { candidateImportTemplate } from "@/domain/candidates/import";
import { toCsv } from "@/domain/guests/csv";
import { requireWorkspace } from "@/server/auth/workspace-guard";

/**
 * The sample spreadsheet for importing venues and vendors (ADR-053): the columns the import
 * reads, with fictional example rows labelled "Example:". It holds no wedding data; it sits under
 * the workspace so it is served only to signed-in members, like the rest of the app.
 */
export async function GET(_: Request, { params }: { params: Promise<{ w: string }> }) {
  await requireWorkspace((await params).w);
  return new Response(`﻿${toCsv(candidateImportTemplate())}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="venues-and-vendors-template.csv"',
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
