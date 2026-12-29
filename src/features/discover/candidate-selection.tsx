"use client";

import Link from "next/link";
import { Columns3 } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import type { BulkItem } from "@/domain/candidates/bulk";
import type { CandidateKind } from "@/domain/candidates/categories";
import { summarizeSelection } from "@/domain/candidates/selection";
import { sideBySideHref } from "@/domain/candidates/side-by-side";
import { BulkActions } from "./bulk-actions";
import {
  SelectCheckbox,
  SelectionBarFrame,
  SelectionProvider,
  useSelection,
} from "@/components/ui/selection";

export { SelectCheckbox, SelectionProvider };

/*
 * One selection for the Venues and Vendors lists, used two ways: compare 2 to 4 side by side,
 * or change many at once (ADR-039, ADR-040). Picks live in this tab's session storage, so a
 * filter, a view switch or a trip to the comparison keeps them. Without storage (private mode,
 * blocked site data) they last until the page reloads.
 */

/** Compare's narrow face (icon and count, below 360px): a 44px square or a little wider. */
const COMPARE_NARROW = "max-[359px]:min-w-11 max-[359px]:px-3";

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

/**
 * The bar pinned to the bottom of the list, shown only once something is picked: the shared
 * SelectionBarFrame, as on the guest list (ADR-071). Compare works with 2 to 4; people who can
 * manage vendors also get the one Change menu for everything picked (up to the bulk limit).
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
  const { ids } = useSelection();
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

  return (
    <SelectionBarFrame
      label={`Selected ${kind}s`}
      count={picked.length}
      status={summary.status ?? ""}
      hint={summary.hint}
      names={picked.map((p) => p.name)}
      shownIds={shownIds}
      trailing={
        summary.canCompare ? (
          <Link
            href={sideBySideHref(comparePath, ids, listQuery)}
            className={buttonClasses({ variant: "primary", size: "sm", className: COMPARE_NARROW })}
            data-testid="compare-button"
          >
            <Columns3 aria-hidden="true" className="size-4" />
            {/* Below 360px the icon and count stand beside the count line; the name stays whole. */}
            <span className="max-[359px]:sr-only">Compare </span>
            {ids.length}
          </Link>
        ) : (
          <button
            type="button"
            disabled
            aria-describedby={summary.hint ? "selection-bar-hint" : undefined}
            data-testid="compare-button"
            // Grey, not faded blush, so "not ready yet" reads at a glance.
            className={`inline-flex min-h-11 cursor-not-allowed items-center justify-center gap-2 rounded-control border border-border-hairline bg-surface-sunken px-4 py-2 font-sans text-label-lg font-semibold tracking-[0.02em] text-ink-muted select-none ${COMPARE_NARROW}`}
          >
            <Columns3 aria-hidden="true" className="size-4" />
            <span className="max-[359px]:sr-only">Compare</span>
          </button>
        )
      }
    >
      {summary.showBulk && (
        <BulkActions
          kind={kind}
          workspaceId={workspaceId}
          items={picked}
          venueCategories={venueCategories}
        />
      )}
    </SelectionBarFrame>
  );
}
