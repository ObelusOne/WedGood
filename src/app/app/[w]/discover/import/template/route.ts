import { CANDIDATE_SAMPLE_SHEET, candidateImportTemplate } from "@/domain/candidates/import";
import { requireWorkspace } from "@/server/auth/workspace-guard";
import { sampleSheetResponse } from "@/server/imports/sample-sheet";

/**
 * The sample spreadsheet for importing venues and vendors (ADR-053, ADR-079): the columns the
 * import reads, with fictional example rows labelled "Example:".
 */
export async function GET(_: Request, { params }: { params: Promise<{ w: string }> }) {
  await requireWorkspace((await params).w);
  return sampleSheetResponse(candidateImportTemplate(), CANDIDATE_SAMPLE_SHEET.fileName);
}
