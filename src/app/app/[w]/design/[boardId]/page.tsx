import { RichNoteContent } from "@/components/ui/rich-note-content";
import { Heart } from "lucide-react";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { CollectionPhoto } from "@/components/ui/collection-photo";
import { categoryOptions } from "@/domain/collections/categories";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { RIGHTS_SHORT, displayHost, type Rights } from "@/domain/design/board";
import { AddInspiration } from "@/features/design/add-inspiration";
import { BoardMenu } from "@/features/design/board-menu";
import { ArchiveBoardForm, EditBoardForm, FavoriteButton } from "@/features/design/design-forms";
import { ItemMenu } from "@/features/design/item-menu";
import { CommentsSection } from "@/features/comments/comments-section";
import { Swatches } from "@/features/design/swatches";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadBoard, loadBoardCategories, loadVendorOptions } from "@/server/design/queries";
import { unscannedDownloadsAllowed } from "@/server/supabase/admin";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";

export const metadata: Metadata = { title: "Mood board" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BoardPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string; boardId: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const { w, boardId } = await params;
  const { view } = await searchParams;
  const access = await requireWorkspace(w);
  const wid = access.wedding.id;
  const base = `/app/${wid}/design`;
  if (!UUID.test(boardId)) notFound();
  const canEdit = hasCapability(access, "plan.edit");
  const [board, vendorRows, rawCategories] = await Promise.all([
    loadBoard(wid, boardId),
    loadVendorOptions(wid),
    canEdit ? loadBoardCategories(wid) : Promise.resolve([]),
  ]);
  if (!board) notFound();
  const categories = categoryOptions(rawCategories).map(({ label }) => label);
  const previews = unscannedDownloadsAllowed();
  const vendors = vendorRows.map((v) => ({ id: v.id, label: `${v.name} (${v.category})` }));
  const vendorName = new Map(vendorRows.map((v) => [v.id, v.name]));
  const favoritesOnly = view === "favorites";
  const favoriteCount = board.items.filter((i) => i.favorite).length;
  const shown = favoritesOnly ? board.items.filter((i) => i.favorite) : board.items;

  const cover = previews && board.previewItemId ? board.previewItemId : null;

  return (
    <PageTemplate
      kind="reading"
      header={
        <>
          {cover && (
            <CollectionPhoto
              src={`${base}/${board.id}/image/${cover}`}
              loading="eager"
              collapseWhenMissing
              className="aspect-[16/9] rounded-card sm:aspect-[2/1] md:aspect-[3/1]"
            />
          )}
          <PageHeader
            title={board.title}
            detail={
              board.description ? (
                <span className="wrap-anywhere">{board.description}</span>
              ) : undefined
            }
            meta={
              <>
                {(board.category || !canEdit) && (
                  <div className="flex flex-wrap gap-2">
                    {board.category && <Badge tone="neutral">{board.category}</Badge>}
                    {!canEdit && <Badge tone="neutral">View only</Badge>}
                  </div>
                )}
                <Swatches colors={board.palette} />
              </>
            }
            action={
              canEdit && (
                <div className="flex items-center gap-1">
                  <AddInspiration workspaceId={wid} boardId={board.id} vendors={vendors} />
                  <BoardMenu
                    name={board.title}
                    editForm={
                      <EditBoardForm
                        workspaceId={wid}
                        boardId={board.id}
                        version={board.version}
                        title={board.title}
                        description={board.description ?? ""}
                        palette={board.palette.join(" ")}
                        category={board.category ?? ""}
                        categories={categories}
                        coverItemId={board.coverItemId ?? ""}
                        images={board.items.filter((item) => item.kind === "image")}
                      />
                    }
                    archiveForm={
                      <ArchiveBoardForm
                        workspaceId={wid}
                        boardId={board.id}
                        version={board.version}
                        basePath={base}
                      />
                    }
                  />
                </div>
              )
            }
          />
        </>
      }
    >
      <nav aria-label="Board view" className="flex flex-wrap gap-4">
        <Link
          href={`${base}/${board.id}`}
          aria-current={favoritesOnly ? undefined : "page"}
          className={`${link} inline-flex min-h-11 items-center`}
        >
          All ({board.items.length})
        </Link>
        <Link
          href={`${base}/${board.id}?view=favorites`}
          aria-current={favoritesOnly ? "page" : undefined}
          className={`${link} inline-flex min-h-11 items-center`}
        >
          Favourites ({favoriteCount})
        </Link>
      </nav>

      {!previews && board.items.some((i) => i.kind === "image") && (
        <p className="rounded-control border border-border-hairline bg-surface p-4 text-body-md text-ink-muted">
          Image previews are off until a malware scanner is configured on this server. Your images
          are stored privately and listed below.
        </p>
      )}

      {shown.length === 0 && (
        <CollectionEmpty
          kind="none"
          title={favoritesOnly ? "No favourites yet" : "Nothing saved yet"}
          help={
            favoritesOnly
              ? "Tap the heart on an item and it will show up here."
              : canEdit
                ? "Use Add inspiration for a photo, a link or a note."
                : "Photos, links and notes appear here once someone adds them."
          }
        />
      )}

      {/* Image-first masonry (RF-07F): CSS columns keep each photo's shape and the reading order
          of the board (top to bottom, then the next column), so Move earlier/later still match. */}
      <ul
        aria-label="Board items"
        data-testid="board-items"
        className="columns-1 gap-4 min-[480px]:columns-2 lg:columns-3"
      >
        {shown.map((item) => {
          const index = board.items.findIndex((i) => i.id === item.id);
          const host = item.url ? displayHost(item.url) : "";
          const image = item.kind === "image";
          const vendor = item.candidateId ? vendorName.get(item.candidateId) : undefined;
          const heart = canEdit ? (
            <FavoriteButton
              workspaceId={wid}
              itemId={item.id}
              version={item.version}
              favorite={item.favorite}
              title={item.title}
            />
          ) : item.favorite ? (
            <span
              role="img"
              aria-label="Favourite"
              className="inline-flex size-11 items-center justify-center rounded-full bg-surface/90 text-action-emphasis shadow-sm ring-1 ring-border-hairline"
            >
              <Heart aria-hidden="true" className="size-5 fill-current" />
            </span>
          ) : null;
          const details = itemDetails({
            note: item.kind === "note" ? null : item.note,
            rights: image ? item.rights : null,
            vendor,
            cover: board.previewItemId === item.id,
          });
          return (
            <li key={item.id} className="mb-4 break-inside-avoid">
              <article
                className={
                  image
                    ? "space-y-2"
                    : "space-y-2 rounded-card border border-border-hairline bg-surface p-4"
                }
              >
                {image && (
                  <div className="relative">
                    {previews ? (
                      <CollectionPhoto
                        natural
                        src={`${base}/${board.id}/image/${item.id}`}
                        alt={item.title}
                        className="rounded-card"
                      />
                    ) : (
                      <div className="flex aspect-[4/3] items-center justify-center rounded-card bg-status-neutral-bg p-3 text-center text-body-sm text-status-neutral-fg">
                        Preview off · {item.title}
                      </div>
                    )}
                    {heart && <div className="absolute top-2 right-2">{heart}</div>}
                  </div>
                )}
                <div className="flex items-start gap-1">
                  <div className="min-w-0 flex-1 space-y-1 pt-2.5">
                    <h2 className="text-body-md font-semibold wrap-anywhere text-ink">
                      {item.title}
                    </h2>
                    {item.kind === "link" && item.url && (
                      <p className="text-body-md break-words">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          referrerPolicy="no-referrer"
                          className={link}
                        >
                          Open {host || "link"}
                          <span className="sr-only"> (opens in a new tab): {item.title}</span>
                        </a>
                      </p>
                    )}
                    {item.kind === "note" && item.note && (
                      <RichNoteContent value={item.note} className="text-body-md text-ink-muted" />
                    )}
                  </div>
                  {!image && heart}
                  <ItemMenu
                    workspaceId={wid}
                    vendors={vendors}
                    canEdit={canEdit}
                    details={details}
                    position={
                      favoritesOnly
                        ? null
                        : { first: index === 0, last: index === board.items.length - 1 }
                    }
                    item={{
                      id: item.id,
                      kind: item.kind,
                      version: item.version,
                      title: item.title,
                      note: item.note ?? "",
                      url: item.url ?? "",
                      candidateId: item.candidateId ?? "",
                      rights: item.rights,
                    }}
                  />
                </div>
              </article>
            </li>
          );
        })}
      </ul>

      <CommentsSection
        workspaceId={wid}
        role={access.membership.role}
        kind="design_board"
        subjectId={board.id}
      />
    </PageTemplate>
  );
}

/**
 * What an item's Details tray shows (RF-07F): the facts that are not the item itself. A note's text
 * is the note, so it stays on the card; an image's or a link's note is why it was saved. Returns
 * undefined when there is nothing to add, and the menu then offers no Details.
 */
function itemDetails({
  note,
  rights,
  vendor,
  cover,
}: {
  note: string | null;
  rights: Rights | null;
  vendor: string | undefined;
  cover: boolean;
}): ReactNode {
  const rows: { term: string; value: ReactNode }[] = [];
  if (note) rows.push({ term: "Why you saved it", value: <RichNoteContent value={note} /> });
  if (rights) rows.push({ term: "Use", value: RIGHTS_SHORT[rights] });
  if (vendor) rows.push({ term: "Vendor", value: `For ${vendor}` });
  if (cover) rows.push({ term: "Cover", value: "This is the board's cover photo." });
  if (rows.length === 0) return undefined;
  return (
    <dl className="space-y-4 text-body-md">
      {rows.map(({ term, value }) => (
        <div key={term} className="space-y-1">
          <dt className="text-label-lg text-ink-muted">{term}</dt>
          <dd className="wrap-anywhere text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
