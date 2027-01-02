import { chooseColumns } from "@/server/display/columns";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { Badge } from "@/components/ui/badge";
import { CardTitle } from "@/components/ui/card";
import { CollectionPhoto } from "@/components/ui/collection-photo";
import { Palette } from "lucide-react";
import { type CollectionColumn, CollectionView, IconTile } from "@/components/ui/collection-view";
import { ViewMenu } from "@/components/ui/view-menu";
import { SelectFilter } from "@/components/ui/select-filter";
import { TrayButton } from "@/components/ui/tray";
import { categoryOptions } from "@/domain/collections/categories";
import { NewBoardForm } from "@/features/design/design-forms";
import { Swatches } from "@/features/design/swatches";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadBoards } from "@/server/design/queries";
import { unscannedDownloadsAllowed } from "@/server/supabase/admin";
import { pageView } from "@/server/display/view";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { ButtonLink } from "@/components/ui/button";
import { VendorsTabs } from "@/features/vendors/vendors-tabs";

export const metadata: Metadata = { title: "Mood boards" };

export default async function DesignIndexPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<{ category?: string; layout?: string }>;
}) {
  const access = await requireWorkspace((await params).w);
  const wid = access.wedding.id;
  const base = `/app/${wid}/design`;
  const canEdit = hasCapability(access, "plan.edit");
  const [boards, query] = await Promise.all([loadBoards(wid), searchParams]);
  const categories = categoryOptions(boards.map((board) => board.category));
  const selected = categories.find(({ key }) => key === query.category)?.key;
  const shown = selected ? boards.filter((b) => b.category?.toLowerCase() === selected) : boards;
  const previews = unscannedDownloadsAllowed();
  const view = await pageView(wid, query, "grid");

  const boardColumns: CollectionColumn[] = [
    { key: "category", label: "Category" },
    { key: "palette", label: "Palette", sortable: false },
    { key: "items", label: "Items", numeric: true },
  ];
  const boardColumnsMenu = await chooseColumns(wid, "design", boardColumns);
  return (
    <PageTemplate
      kind={view === "table" ? "canvas" : "list"}
      header={
        <>
          {/* Mood boards are part of Vendors (ADR-080): the section's tab row on a phone. */}
          <VendorsTabs base={`/app/${wid}`} active="boards" />
          <PageHeader
            title="Mood boards"
            detail="Save photos, links, notes and palettes as your wedding style takes shape."
            action={
              canEdit && (
                <TrayButton label="New board" title="New board" openOnParam="new">
                  <NewBoardForm
                    workspaceId={wid}
                    categories={categories.map(({ label }) => label)}
                  />
                </TrayButton>
              )
            }
          />
        </>
      }
    >
      {(categories.length > 0 || boards.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          {categories.length > 0 ? (
            <SelectFilter
              path={base}
              query={query}
              name="category"
              label="Category"
              value={selected ?? ""}
            >
              <option value="">All categories</option>
              {categories.map(({ key, label }) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </SelectFilter>
          ) : (
            <span />
          )}
          {boards.length > 0 && (
            <div className="relative">
              <ViewMenu
                placement="auto"
                label="Mood boards view"
                path={base}
                query={query}
                view={view}
                columns={boardColumnsMenu}
                titleLabel="Board"
              />
            </div>
          )}
        </div>
      )}

      {boards.length === 0 ? (
        <CollectionEmpty
          kind="none"
          title="No boards yet"
          help={
            canEdit
              ? "Start with a board for the ceremony, attire or the overall feel."
              : "Boards of photos, links, notes and palettes appear here once someone adds them."
          }
          action={
            canEdit && (
              <ButtonLink href={`${base}?new=1`} variant="outline">
                Start your first board
              </ButtonLink>
            )
          }
        />
      ) : view !== "grid" ? (
        <CollectionView
          view={view}
          label="Mood boards"
          titleLabel="Board"
          testId="boards-collection"
          sorting={{ path: base, query }}
          columns={boardColumns}
          hiddenColumns={boardColumnsMenu.hidden}
          items={shown.map((b) => ({
            key: b.id,
            title: b.title,
            href: `${base}/${b.id}`,
            visual: <IconTile icon={Palette} />,
            subtitle: b.description ? <span className="line-clamp-2">{b.description}</span> : null,
            fields: [
              { key: "category", value: b.category ?? null },
              {
                key: "palette",
                value: b.palette.length > 0 ? <Swatches colors={b.palette} size="sm" /> : null,
                labelled: false,
              },
              {
                key: "items",
                sort: b.itemCount,
                value: `${b.itemCount} ${b.itemCount === 1 ? "item" : "items"}`,
                labelled: false,
              },
            ],
          }))}
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((b) => (
            <li
              key={b.id}
              className="relative min-w-0 overflow-hidden rounded-card border border-border-hairline bg-surface"
            >
              <CollectionPhoto
                src={
                  previews && b.previewItemId
                    ? `${base}/${b.id}/image/${b.previewItemId}`
                    : undefined
                }
                className="aspect-[16/9]"
              />
              <div className="space-y-2 p-4 wrap-anywhere">
                {b.category && <Badge tone="neutral">{b.category}</Badge>}
                <CardTitle>
                  <Link
                    href={`${base}/${b.id}`}
                    className="underline-offset-4 hover:underline after:absolute after:inset-0"
                  >
                    {b.title}
                  </Link>
                </CardTitle>
                {b.description && (
                  <p className="line-clamp-2 text-body-sm text-ink-muted">{b.description}</p>
                )}
                <Swatches colors={b.palette} size="sm" />
                <p className="text-body-sm text-ink-muted">
                  {b.itemCount} {b.itemCount === 1 ? "item" : "items"}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </PageTemplate>
  );
}
