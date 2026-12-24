"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Columns3, X } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import type { BulkItem } from "@/domain/candidates/bulk";
import type { CandidateKind } from "@/domain/candidates/categories";
import { summarizeSelection } from "@/domain/candidates/selection";
import { SIDE_BY_SIDE_MAX, sideBySideHref } from "@/domain/candidates/side-by-side";
import { BulkActions } from "./bulk-actions";
import {
  SelectAllCheckbox,
  SelectCheckbox,
  SelectionProvider,
  useSelection,
} from "@/components/ui/selection";

export { SelectAllCheckbox, SelectCheckbox, SelectionProvider };

/*
 * One selection for the Venues and Vendors lists, used two ways: compare 2 to 4 side by side,
 * or change many at once (ADR-039, ADR-040). Picks live in this tab's session storage, so a
 * filter, a view switch or a trip to the comparison keeps them. Without storage (private mode,
 * blocked site data) they last until the page reloads.
 */

/** What the selection needs per record: the bulk rules' facts plus its version. */
export type SelectableCandidate = BulkItem & { version: number };

/**
 * The short line beside the tick boxes while nothing is picked, so the feature is discoverable
 * without an empty bar pinned over the list (RD-02B).
 */
export function SelectionHint({
  kind,
  saved,
  canManage,
}: {
  kind: CandidateKind;
  saved: number;
  canManage: boolean;
}) {
  const { ids } = useSelection();
  if (ids.length > 0) return null;
  const { hint } = summarizeSelection({ kind, picked: 0, hidden: 0, saved, canManage });
  return (
    <p className="text-body-sm text-ink-muted" data-testid="selection-hint">
      {hint}
    </p>
  );
}

/** Where focus goes when the bar disappears under it (Clear, or a Remove that took every pick). */
function focusAfterBarCloses() {
  const active = document.activeElement;
  if (active && active !== document.body) return;
  const selectAll = [...document.querySelectorAll<HTMLElement>('[data-testid="select-all"]')].find(
    (el) => el.offsetParent !== null,
  );
  if (selectAll) {
    selectAll.focus();
    return;
  }
  const heading = document.getElementById("results-heading");
  if (heading) {
    heading.tabIndex = -1;
    heading.focus();
  }
}

/**
 * The bar pinned to the bottom of the list, shown only once something is picked. Compare works
 * with 2 to 4; people who can manage vendors also get Status, Type, Favorite and Remove for
 * everything picked (up to the bulk limit).
 */
export function SelectionBar({
  options,
  shownIds,
  comparePath,
  listQuery = "",
  kind,
  workspaceId,
  canManage,
  venueCategories,
}: {
  options: readonly SelectableCandidate[];
  shownIds: readonly string[];
  comparePath: string;
  /** The list's kept query, carried to the comparison so it can lead back here. */
  listQuery?: string;
  kind: CandidateKind;
  workspaceId: string;
  canManage: boolean;
  /** Existing venue types, offered as suggestions when setting one. */
  venueCategories: readonly string[];
}) {
  const { ids, clear } = useSelection();
  const byId = new Map(options.map((o) => [o.id, o]));
  const picked = ids.flatMap((id) => byId.get(id) ?? []);
  const hidden = picked.filter((p) => !shownIds.includes(p.id)).length;
  const summary = summarizeSelection({
    kind,
    picked: picked.length,
    hidden,
    saved: options.length,
    canManage,
  });

  // Announce from a region that is always on the page: one that mounts with its text is often
  // not read, and the bar itself comes and goes.
  const [prevCount, setPrevCount] = useState(picked.length);
  const [cleared, setCleared] = useState(false);
  if (picked.length !== prevCount) {
    setPrevCount(picked.length);
    setCleared(picked.length === 0 && prevCount > 0);
  }
  useEffect(() => {
    if (cleared) focusAfterBarCloses();
  }, [cleared]);

  const announcement = summary.status
    ? [summary.status, summary.hint].filter(Boolean).join(" ")
    : cleared
      ? "Selection cleared."
      : "";

  return (
    <>
      <p className="sr-only" aria-live="polite" data-testid="selection-status">
        {announcement}
      </p>
      {summary.showBar && (
        <div
          role="region"
          aria-label={`Selected ${kind}s`}
          data-testid="selection-bar"
          data-sticky-bar
          className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 rounded-card border border-border-hairline bg-surface p-3 shadow-ambient-sm sm:p-4 lg:bottom-4"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1 basis-52">
              <p className="text-body-md font-semibold text-ink">{summary.status}</p>
              {picked.length <= SIDE_BY_SIDE_MAX && (
                <p className="hidden truncate text-body-sm text-ink-muted sm:block">
                  {picked.map((p) => p.name).join(" · ")}
                </p>
              )}
              {summary.hint && (
                <p id="selection-bar-hint" className="text-body-sm text-ink-muted">
                  {summary.hint}
                </p>
              )}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {summary.showBulk && (
                <BulkActions
                  kind={kind}
                  workspaceId={workspaceId}
                  items={picked}
                  venueCategories={venueCategories}
                />
              )}
              <button
                type="button"
                onClick={clear}
                aria-label="Clear selection"
                className={buttonClasses({ variant: "quiet", size: "sm", className: "gap-1 px-3" })}
              >
                <X aria-hidden="true" className="size-4" />
                Clear
              </button>
              {summary.canCompare ? (
                <Link
                  href={sideBySideHref(comparePath, ids, listQuery)}
                  className={buttonClasses({ variant: "primary", size: "sm" })}
                  data-testid="compare-button"
                >
                  <Columns3 aria-hidden="true" className="size-4" />
                  Compare {ids.length}
                </Link>
              ) : (
                <button
                  type="button"
                  disabled
                  aria-describedby={summary.hint ? "selection-bar-hint" : undefined}
                  data-testid="compare-button"
                  // Grey, not faded blush, so "not ready yet" reads at a glance.
                  className="inline-flex min-h-11 cursor-not-allowed items-center justify-center gap-2 rounded-control border border-border-hairline bg-surface-sunken px-4 py-2 font-sans text-label-lg font-semibold tracking-[0.02em] text-ink-muted select-none"
                >
                  <Columns3 aria-hidden="true" className="size-4" />
                  Compare
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
