import { chooseColumns } from "@/server/display/columns";
import type { Metadata } from "next";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { ButtonLink } from "@/components/ui/button";
import { FileText, Scale, Users } from "lucide-react";
import { type CollectionColumn, CollectionView, IconTile } from "@/components/ui/collection-view";
import { ViewMenu } from "@/components/ui/view-menu";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadComparisons } from "@/server/comparisons/queries";
import { pageView } from "@/server/display/view";
import { VendorsTabs } from "@/features/vendors/vendors-tabs";
import { CollectionEmpty } from "@/components/ui/collection-empty";

export const metadata: Metadata = { title: "Compare quotes" };

export default async function ComparePage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requireWorkspace((await params).w);
  const query = await searchParams;
  const view = await pageView(access.wedding.id, query, "list");
  const base = `/app/${access.wedding.id}`;
  const canManage = hasCapability(access, "vendors.manage");
  const comparisons = await loadComparisons(access.wedding.id);
  const comparisonColumns: CollectionColumn[] = [
    { key: "quotes", label: "Quotes", numeric: true },
    { key: "guests", label: "Priced for", numeric: true },
  ];
  const comparisonColumnsMenu = await chooseColumns(
    access.wedding.id,
    "compare",
    comparisonColumns,
  );
  return (
    <PageTemplate
      kind={view === "table" ? "canvas" : "list"}
      header={
        <>
          <VendorsTabs base={base} active="compare" />
          <PageHeader
            title="Compare quotes"
            detail="Compare two to four quotes using the same guest count."
            action={
              canManage && (
                <ButtonLink href={`${base}/discover/compare/new`}>New comparison</ButtonLink>
              )
            }
          />
        </>
      }
    >
      {comparisons.length === 0 ? (
        <CollectionEmpty
          kind="none"
          title="No comparisons yet"
          help={
            canManage
              ? "Add quotes to at least two venues or vendors first, then compare them here."
              : "Comparisons of quotes on the same guest count appear here once someone makes one."
          }
          action={
            canManage && (
              <ButtonLink href={`${base}/discover/venues`} variant="outline">
                Go to venues
              </ButtonLink>
            )
          }
        />
      ) : (
        <>
          <div className="flex justify-end">
            <div className="relative">
              <ViewMenu
                placement="auto"
                label="Comparisons view"
                path={`${base}/discover/compare`}
                query={query}
                view={view}
                columns={comparisonColumnsMenu}
                titleLabel="Comparison"
              />
            </div>
          </div>
          <CollectionView
            view={view}
            label="Comparisons"
            titleLabel="Comparison"
            testId="comparisons-collection"
            sorting={{ path: `${base}/discover/compare`, query }}
            columns={comparisonColumns}
            hiddenColumns={comparisonColumnsMenu.hidden}
            items={comparisons.map((c) => ({
              key: c.id,
              title: c.title,
              href: `${base}/discover/compare/${c.id}`,
              visual: <IconTile icon={Scale} />,
              status: c.decided ? [{ tone: "confirmed" as const, label: "Decided" }] : [],
              fields: [
                {
                  key: "quotes",
                  icon: FileText,
                  value: `${c.optionCount} quotes`,
                  sort: c.optionCount,
                },
                { key: "guests", icon: Users, value: `${c.guestCount} guests`, sort: c.guestCount },
              ],
            }))}
          />
        </>
      )}
    </PageTemplate>
  );
}
