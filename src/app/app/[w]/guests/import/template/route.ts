import { GUEST_SAMPLE_SHEET, IMPORT_FIELD_LABELS } from "@/domain/guests/import";
import { sampleSheetRows } from "@/domain/imports/guide";
import { requireWorkspace } from "@/server/auth/workspace-guard";
import { sampleSheetResponse } from "@/server/imports/sample-sheet";

/**
 * The sample guest list (ADR-079): every column the guest import reads, with fictional example
 * guests labelled "Example:". No guest data is read or sent.
 */
export async function GET(_: Request, { params }: { params: Promise<{ w: string }> }) {
  await requireWorkspace((await params).w);
  return sampleSheetResponse(
    sampleSheetRows(GUEST_SAMPLE_SHEET, IMPORT_FIELD_LABELS),
    GUEST_SAMPLE_SHEET.fileName,
  );
}
