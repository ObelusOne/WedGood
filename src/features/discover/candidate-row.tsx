import { RichNoteContent } from "@/components/ui/rich-note-content";
import Link from "next/link";
import { CollectionPhoto } from "@/components/ui/collection-photo";
import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";
import { categoryLabel } from "@/domain/candidates/categories";
import { stageLabel, stageTone } from "@/domain/proposals/stages";
import { displayHost } from "@/domain/candidates/input";
import { AvailabilityBadge } from "./availability-badge";
import { planningFit, type PlanningFitTargets } from "@/domain/candidates/planning-fit";
import type { CandidateRecord } from "@/server/candidates/queries";
import { formatTenths, type VenueRank, type WeightedScore } from "@/domain/venues/scorecard";
import { FavoriteButton } from "./candidate-actions";
import { SelectCheckbox } from "./candidate-selection";
import { displayLocation, priceLabel } from "./format";
import { shortDate } from "@/features/plan/format";
import { candidateHref, candidateRowId } from "@/domain/candidates/list-return";

export function CandidateRow({
  candidate: c,
  workspaceId,
  base,
  currency,
  canManage,
  targets,
  layout = "list",
  photoPreviews,
  scorecard,
  showKind = true,
  comparable = false,
  back = null,
  label,
  spacing = "comfortable",
}: {
  candidate: CandidateRecord;
  workspaceId: string;
  base: string;
  currency: string;
  canManage: boolean;
  targets: PlanningFitTargets;
  layout?: "table" | "list" | "grid";
  photoPreviews: boolean;
  /** Venues only: weighted score and rank among fully rated venues (ADR-036). */
  scorecard?: { score: WeightedScore; rank: VenueRank | null } | undefined;
  /** False on a single-kind tab, where a plain "Venue" label only repeats the page title. */
  showKind?: boolean;
  /** Show the selection tick box for compare and bulk edits (needs a SelectionProvider above). */
  comparable?: boolean;
  /** The list and its query, so the record's back link returns here (RD-04A). */
  back?: string | null;
  /** Names the row's controls; differs from the name only when another row shares it (RD-04B). */
  label?: string | undefined;
  /**
   * List rows only. Compact keeps the name, status, place, price and fit; the pricing note and
   * the source line stay on the record (RD-04B, "reveal extra details on demand").
   */
  spacing?: "comfortable" | "compact";
}) {
  const controlName = label ?? c.name;
  // A repeated name's link says which one too; the visible name still starts it.
  const linkLabel = controlName !== c.name ? controlName : undefined;
  const compact = layout === "list" && spacing === "compact";
  const grid = layout === "grid";
  const href = candidateHref(base, c.id, back);
  const rowId = candidateRowId(c.id);
  const photo =
    photoPreviews && c.photoId ? `${base}/discover/${c.id}/photo/${c.photoId}` : undefined;
  const fit = planningFit(c, targets);
  const price = priceLabel(c.priceMinor, c.priceBasis, c.priceCurrency ?? currency);
  const capacity = [
    c.seatedCapacity !== null ? `Seats ${c.seatedCapacity}` : null,
    c.ceremonyCapacity !== null ? `Ceremony ${c.ceremonyCapacity}` : null,
  ].filter((x): x is string => x !== null);
  const kindLabel =
    c.venueCategory ?? (showKind || c.kind !== "venue" ? categoryLabel(c.category) : null);
  const meta = [kindLabel, c.location ? displayLocation(c.location) : null].filter(
    (x): x is string => x !== null,
  );
  const favorite = (
    <div className="relative z-10 -my-1 shrink-0 sm:mt-2.5">
      <FavoriteButton
        workspaceId={workspaceId}
        candidateId={c.id}
        name={controlName}
        favorite={c.isFavorite}
        disabled={!canManage}
      />
    </div>
  );

  // In the desktop list the body is two columns: details on the left, price and capacity in a
  // fixed-width right column so it lines up across rows.
  const left = grid ? "" : "lg:col-start-1";

  const titleRow = (
    <div className={cn("flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1", left)}>
      <h3 className="min-w-[min(100%,12rem)] flex-1 font-serif text-headline-sm wrap-anywhere">
        <Link
          href={href}
          aria-label={linkLabel}
          className="rounded-hairline text-ink decoration-action-emphasis underline-offset-4 after:absolute after:inset-0 hover:underline focus-visible:underline"
        >
          {c.name}
        </Link>
      </h3>
      {c.stage !== "saved" && (
        <Badge tone={stageTone(c.stage)} className="mt-0.5 shrink-0">
          {stageLabel(c.stage)}
        </Badge>
      )}
      <AvailabilityBadge value={c.availability} className="mt-0.5 shrink-0" />
    </div>
  );

  // Price and capacity together; unknowns are stated once and never shown as $0.
  const secondary =
    capacity.length > 0
      ? capacity.join(" · ")
      : c.kind === "venue" && price
        ? "Capacity not entered yet"
        : null;
  const facts = (
    <div
      className={cn(
        "mt-1.5 min-w-0 space-y-0.5 text-body-sm wrap-anywhere",
        !grid && "lg:col-start-2 lg:row-span-4 lg:row-start-1 lg:mt-0.5",
      )}
    >
      <p>
        {price ? (
          <span className="font-semibold tabular-nums">{price}</span>
        ) : (
          <span className="text-ink-muted">
            {c.kind === "venue" && capacity.length === 0
              ? "Price and capacity not entered yet"
              : "Price not entered yet"}
          </span>
        )}
        {secondary && (
          <span className="text-ink-muted">
            <span className={cn(!grid && "lg:hidden")}> · </span>
            {!grid && <br className="hidden lg:block" />}
            {secondary}
          </span>
        )}
      </p>
      {c.pricingDisplay && !compact && (
        <RichNoteContent value={c.pricingDisplay} className="line-clamp-2 text-ink-muted" />
      )}
    </div>
  );

  const signals = (scorecard !== undefined || fit.checks.length > 0) && (
    <div className={cn("mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 text-body-sm", left)}>
      {scorecard && <ScoreLine {...scorecard} />}
      {scorecard && fit.checks.length > 0 && (
        <span aria-hidden="true" className="text-ink-muted">
          ·
        </span>
      )}
      {fit.checks.length > 0 && (
        <details className="relative z-10 min-w-0 open:basis-full">
          <summary className="-my-3 inline-flex min-h-11 cursor-pointer items-center font-semibold text-action-emphasis">
            {fit.capacityShort
              ? "Below guest target"
              : fit.score === null
                ? "Fit unknown"
                : `${fit.score}% match · ${fit.known} of ${fit.checks.length} checks known`}
          </summary>
          <ul className="mt-1 space-y-1 text-ink-muted">
            {fit.checks.map(({ label, reason }) => (
              <li key={label}>
                <strong>{label}</strong> · {reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );

  // Where it came from; "entered by you" provenance and the full date live on the detail page.
  const source = c.sourceUrl && !compact && (
    <p
      className={cn(
        "mt-1.5 flex min-w-0 flex-wrap items-center gap-x-1 text-body-sm text-ink-muted",
        left,
      )}
    >
      <a
        href={c.sourceUrl}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="relative z-10 -my-3 inline-flex min-h-11 min-w-0 items-center rounded-hairline text-action-emphasis underline underline-offset-4"
      >
        <span className="min-w-0 wrap-anywhere">{displayHost(c.sourceUrl)}</span>
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      <span>
        · {c.sourceCheckedOn ? `checked ${shortDate(c.sourceCheckedOn)}` : "not checked yet"}
      </span>
    </p>
  );

  const body = (
    <>
      {titleRow}
      {meta.length > 0 && (
        <p className={cn("mt-0.5 text-body-sm wrap-anywhere text-ink-muted", left)}>
          {meta.join(" · ")}
        </p>
      )}
      {facts}
      {signals}
      {source}
    </>
  );

  if (layout === "table") {
    return (
      <tr
        id={rowId}
        className="scroll-mt-24 border-t border-border-hairline align-middle hover:bg-surface-sunken"
        data-testid="candidate-row"
      >
        {comparable && (
          <td className="w-14 py-2 pl-3">
            <SelectCheckbox id={c.id} name={controlName} />
          </td>
        )}
        <th scope="row" className="px-4 py-2 text-left font-normal">
          <div className="flex min-w-60 items-center gap-1">
            <FavoriteButton
              workspaceId={workspaceId}
              candidateId={c.id}
              name={controlName}
              favorite={c.isFavorite}
              disabled={!canManage}
            />
            <CollectionPhoto src={photo} className="mr-2 size-11 shrink-0 rounded-control" />
            <div className="min-w-0">
              <Link
                href={href}
                aria-label={linkLabel}
                className="inline-flex min-h-11 items-center rounded-hairline font-semibold wrap-anywhere text-action-emphasis decoration-1 underline-offset-4 hover:underline focus-visible:underline"
              >
                {c.name}
              </Link>
              {meta.length > 0 && (
                <p className="text-body-sm wrap-anywhere text-ink-muted">{meta.join(" · ")}</p>
              )}
            </div>
          </div>
        </th>
        <td className="px-3 py-3">
          {c.stage !== "saved" ? (
            <Badge tone={stageTone(c.stage)}>{stageLabel(c.stage)}</Badge>
          ) : (
            <span className="text-body-sm text-ink-muted">Saved</span>
          )}
        </td>
        <td className="px-3 py-3">
          {c.availability !== null ? (
            <AvailabilityBadge value={c.availability} />
          ) : (
            <span className="text-body-sm text-ink-muted">Not checked</span>
          )}
        </td>
        <td className="px-3 py-2">{facts}</td>
        <td className="px-3 py-2">{signals || <span className="text-ink-muted">—</span>}</td>
        <td className="px-3 py-2">
          {c.sourceUrl ? (
            // In a narrow column the host stays on one line (shortened, full address on hover) and
            // the checked date sits on its own line, so nothing overlaps.
            <div className="w-44 text-body-sm">
              <a
                href={c.sourceUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                title={c.sourceUrl}
                className="flex min-h-11 max-w-full items-center rounded-hairline text-action-emphasis underline underline-offset-4"
              >
                <span className="truncate">{displayHost(c.sourceUrl)}</span>
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              <p className="-mt-2 text-ink-muted whitespace-nowrap">
                {c.sourceCheckedOn ? `Checked ${shortDate(c.sourceCheckedOn)}` : "Not checked yet"}
              </p>
            </div>
          ) : (
            <span className="text-ink-muted">—</span>
          )}
        </td>
      </tr>
    );
  }

  if (grid) {
    return (
      <li
        id={rowId}
        className="relative flex min-w-0 scroll-mt-24 flex-col overflow-hidden rounded-card border border-border-hairline bg-surface transition-colors hover:border-border-control"
      >
        <div className="relative">
          <CollectionPhoto src={photo} className={photo ? "aspect-[16/9]" : "h-16"} />
          {comparable && (
            <div className="absolute top-2 left-2 z-10">
              <SelectCheckbox id={c.id} name={controlName} variant="overlay" />
            </div>
          )}
          <div className="absolute top-2 right-2 z-10 rounded-full bg-surface/90 shadow-ambient-sm">
            <FavoriteButton
              workspaceId={workspaceId}
              candidateId={c.id}
              name={controlName}
              favorite={c.isFavorite}
              disabled={!canManage}
            />
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col p-4">{body}</div>
      </li>
    );
  }

  // Phones stack the star under the tick box, so the name and facts get the width; from 640px the
  // star sits at the row's end. One star either way (grid placement, not a second copy).
  return (
    <li
      id={rowId}
      className={cn(
        "relative grid min-w-0 scroll-mt-24 grid-cols-[auto_auto_minmax(0,1fr)] grid-rows-[auto_1fr] content-start items-start gap-x-3 pr-1 pl-3 transition-colors hover:bg-surface-sunken/60 sm:grid-cols-[auto_auto_minmax(0,1fr)_auto] sm:gap-x-4 sm:pl-4",
        compact ? "py-1.5" : "py-4",
        comparable && "pl-1 sm:pl-2",
      )}
      data-spacing={spacing}
    >
      {comparable && (
        <div className="col-start-1 row-start-1 -my-1 sm:mt-2.5">
          <SelectCheckbox id={c.id} name={controlName} />
        </div>
      )}
      <div
        className={cn(
          "col-start-1 sm:col-start-4 sm:row-start-1",
          comparable ? "row-start-2 mt-1 sm:mt-0" : "row-start-1",
        )}
      >
        {favorite}
      </div>
      <CollectionPhoto
        src={photo}
        className={cn(
          "col-start-2 row-span-2 row-start-1 shrink-0 rounded-control",
          // Compact phones give the thumbnail's width to the name and facts.
          compact ? "hidden sm:block sm:size-12" : "size-14 sm:size-16",
        )}
      />
      <div className="col-start-3 row-span-2 row-start-1 flex min-w-0 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_15rem] lg:content-start lg:gap-x-6">
        {body}
      </div>
    </li>
  );
}

/**
 * "Score 4.1 / 5 · #1 of 3 rated" once every category is rated; otherwise a note to finish
 * rating. The rank only appears once there is something to rank against.
 */
function ScoreLine({ score, rank }: { score: WeightedScore; rank: VenueRank | null }) {
  if (!score.complete || score.tenths === null || !rank) {
    return (
      <span className="text-ink-muted" data-testid="venue-score">
        {score.rated === 0
          ? "Needs rating"
          : `Needs rating · ${score.rated} of ${score.counted} categories rated`}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2" data-testid="venue-score">
      <span className="font-semibold text-ink tabular-nums">
        Score {formatTenths(score.tenths)}
        <span className="font-normal text-ink-muted"> / 5</span>
      </span>
      {rank.of > 1 && (
        <span className="font-semibold text-action-secondary">
          #{rank.rank}
          <span className="font-normal text-ink-muted"> of {rank.of} rated</span>
        </span>
      )}
    </span>
  );
}
