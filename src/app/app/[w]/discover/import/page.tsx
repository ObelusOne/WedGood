import type { Metadata } from "next";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { CandidateImportWizard } from "@/features/discover/import-wizard";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadWeddingSettings } from "@/server/workspace/queries";

export const metadata: Metadata = { title: "Import venues and vendors" };

/** Bulk import of venues and vendors from a spreadsheet (ADR-053). `?kind=` is the list it came from. */
export default async function ImportCandidatesPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<{ kind?: string }>;
}) {
  const access = await requireWorkspace((await params).w);
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  const { kind } = await searchParams;
  if (!hasCapability(access, "vendors.manage")) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title="Import venues and vendors" />}>
        <p className="text-body-md">
          Importing venues and vendors is limited to people who can change them. Ask the workspace
          owner.
        </p>
      </PageTemplate>
    );
  }
  const settings = await loadWeddingSettings(wid);
  return (
    <PageTemplate
      kind="reading"
      header={
        <PageHeader
          title="Import venues and vendors"
          detail="Bring in your shortlist from a spreadsheet. You’ll match its columns and check every row before anything is saved."
        />
      }
    >
      <CandidateImportWizard
        workspaceId={wid}
        kind={kind === "venue" || kind === "vendor" ? kind : null}
        currency={settings.baseCurrency}
        templateHref={`${base}/discover/import/template`}
        venuesHref={`${base}/discover/venues`}
        vendorsHref={`${base}/discover/vendors`}
      />
    </PageTemplate>
  );
}
