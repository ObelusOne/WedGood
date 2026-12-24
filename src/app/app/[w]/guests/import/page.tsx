import type { Metadata } from "next";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { ImportWizard } from "@/features/guests/import-wizard";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";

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
  return (
    <PageTemplate
      kind="reading"
      header={
        <PageHeader
          title="Import guests"
          detail="Choose a CSV file, match its columns, and review every row before anything is saved. Spreadsheet formulas are treated as plain text."
        />
      }
    >
      <ImportWizard workspaceId={wid} listHref={`${base}/guests`} />
    </PageTemplate>
  );
}
