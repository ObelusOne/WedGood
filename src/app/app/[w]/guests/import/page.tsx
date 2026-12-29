import type { Metadata } from "next";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { ImportWizard } from "@/features/guests/import-wizard";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadGuestSides } from "@/server/guests/queries";

export const metadata: Metadata = { title: "Import guests" };

export default async function ImportGuestsPage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  if (!hasCapability(access, "guests.manage")) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title="Import guests" />}>
        <p className="text-body-md">
          Importing guests is limited to the workspace owner and partner.
        </p>
      </PageTemplate>
    );
  }
  // The field guide names the wedding's sides; without them it still explains the column.
  const sides = await loadGuestSides(wid).catch(() => []);
  return (
    <PageTemplate
      kind="reading"
      header={
        <PageHeader
          title="Import guests"
          detail="Bring in your guest list from a spreadsheet. You’ll match its columns and check every row before anything is saved. Spreadsheet formulas are treated as plain text."
        />
      }
    >
      <ImportWizard
        workspaceId={wid}
        listHref={`${base}/guests`}
        templateHref={`${base}/guests/import/template`}
        sides={sides.map((s) => s.name)}
      />
    </PageTemplate>
  );
}
