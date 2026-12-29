import { chooseColumns } from "@/server/display/columns";
import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { Card } from "@/components/ui/card";
import { Clock, FileText, UserRound } from "lucide-react";
import { type CollectionColumn, CollectionView, IconTile } from "@/components/ui/collection-view";
import { ViewMenu } from "@/components/ui/view-menu";
import { presetDef } from "@/domain/packages/catalog";
import { downloadHref, freshCopyHref, madeOn } from "@/features/packages/links";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadPackages, packageFreshness } from "@/server/packages/queries";
import { pageView } from "@/server/display/view";
import { CollectionEmpty } from "@/components/ui/collection-empty";

export const metadata: Metadata = { title: "Packages" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";

export default async function PackagesPage({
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
  const allowed = hasCapability(access, "exports.create");
  const packages = allowed ? await loadPackages(access.wedding.id) : [];
  const freshness = allowed ? await packageFreshness(access.wedding.id, packages) : new Map();

  const packageColumns: CollectionColumn[] = [
    { key: "kind", label: "Kind" },
    { key: "recipient", label: "For" },
    { key: "made", label: "Made" },
    { key: "revision", label: "Plan revision", numeric: true },
  ];
  const packageColumnsMenu = await chooseColumns(access.wedding.id, "packages", packageColumns);
  return (
    <PageTemplate
      kind={view === "table" ? "canvas" : "list"}
      header={
        <PageHeader
          title="Packages"
          detail="Dated PDF and CSV copies of your plan for family, vendors and planners."
          action={
            allowed && <ButtonLink href={`${base}/plan/packages/new`}>Create a package</ButtonLink>
          }
        />
      }
    >
      {!allowed ? (
        <Card>
          <p className="text-body-md">Only the workspace owner or a partner can see packages.</p>
        </Card>
      ) : (
        <>
          {packages.length === 0 ? (
            <CollectionEmpty
              kind="none"
              title="No packages yet"
              help="Create one to hand a caterer their headcount, or keep a dated copy of your budget."
              action={
                <ButtonLink href={`${base}/plan/packages/new`} variant="outline">
                  Choose who it’s for
                </ButtonLink>
              }
            />
          ) : (
            <>
              <div className="flex justify-end">
                <div className="relative">
                  <ViewMenu
                    placement="auto"
                    label="Packages view"
                    path={`${base}/plan/packages`}
                    query={query}
                    view={view}
                    columns={packageColumnsMenu}
                    titleLabel="Package"
                  />
                </div>
              </div>
              <CollectionView
                view={view}
                label="Packages"
                titleLabel="Package"
                testId="packages-collection"
                sorting={{ path: `${base}/plan/packages`, query }}
                columns={packageColumns}
                hiddenColumns={packageColumnsMenu.hidden}
                items={packages.map((p) => {
                  const state = freshness.get(p.id) ?? "unknown";
                  return {
                    key: p.id,
                    title: p.title,
                    href: `${base}/plan/packages/${p.id}`,
                    visual: <IconTile icon={FileText} />,
                    status: [
                      state === "current"
                        ? { tone: "confirmed" as const, label: "Current" }
                        : state === "stale"
                          ? { tone: "pending" as const, label: "Out of date" }
                          : { tone: "neutral" as const, label: "Not checked" },
                    ],
                    fields: [
                      { key: "kind", value: presetDef(p.preset).label, labelled: false },
                      { key: "recipient", icon: UserRound, value: p.recipient ?? null },
                      {
                        key: "made",
                        icon: Clock,
                        value: madeOn(p.createdAt),
                        sort: p.createdAt,
                      },
                      { key: "revision", value: p.revision },
                    ],
                    actions: [
                      ...p.artifacts.map((a) => (
                        <a
                          key={a.format}
                          href={downloadHref(base, p.id, a.format)}
                          className={`${link} inline-flex min-h-11 items-center px-1`}
                        >
                          Download {a.format.toUpperCase()}
                          <span className="sr-only"> of {p.title}</span>
                        </a>
                      )),
                      ...(state === "stale"
                        ? [
                            <Link
                              key="fresh"
                              href={freshCopyHref(base, p)}
                              className={`${link} inline-flex min-h-11 items-center px-1`}
                            >
                              Make a fresh copy
                              <span className="sr-only"> of {p.title}</span>
                            </Link>,
                          ]
                        : []),
                    ],
                  };
                })}
              />
            </>
          )}
        </>
      )}
    </PageTemplate>
  );
}
