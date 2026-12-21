import type { Metadata } from "next";
import { Card } from "@/components/ui/card";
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
  const heading = (
    <h1 className="font-serif text-headline-mobile wrap-anywhere md:text-headline-lg">
      Import venues and vendors
    </h1>
  );
  if (!hasCapability(access, "vendors.manage")) {
    return (
      <div className="max-w-3xl space-y-4">
        {heading}
        <Card>
          <p className="text-body-md">
            Importing venues and vendors is limited to people who can change them. Ask the workspace
            owner.
          </p>
        </Card>
      </div>
    );
  }
  const settings = await loadWeddingSettings(wid);
  return (
    <div className="max-w-4xl space-y-8">
      <header className="workspace-page-summary space-y-2">
        {heading}
        <p className="max-w-2xl text-body-lg text-ink-muted">
          Bring in your shortlist from a spreadsheet. You’ll match its columns and check every row
          before anything is saved.
        </p>
      </header>
      <CandidateImportWizard
        workspaceId={wid}
        kind={kind === "venue" || kind === "vendor" ? kind : null}
        currency={settings.baseCurrency}
        templateHref={`${base}/discover/import/template`}
        venuesHref={`${base}/discover/venues`}
        vendorsHref={`${base}/discover/vendors`}
      />
    </div>
  );
}
