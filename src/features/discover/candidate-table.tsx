import { Star } from "lucide-react";
import { availabilityRank, displayHost } from "@/domain/candidates/input";
import { candidateHref, candidateRowId } from "@/domain/candidates/list-return";
import { fitSummary, planningFit, type PlanningFitTargets } from "@/domain/candidates/planning-fit";
import { stageLabel, stageTone } from "@/domain/proposals/stages";
import { formatTenths, type VenueRank, type WeightedScore } from "@/domain/venues/scorecard";
import type { CollectionColumn, CollectionItem } from "@/components/ui/collection-view";
import type { CandidateRecord } from "@/server/candidates/queries";
import { shortDate } from "@/features/plan/format";
import { AvailabilityBadge } from "./availability-badge";
import { FavoriteButton } from "./candidate-actions";
import { SelectCheckbox } from "./candidate-selection";
import { priceLabel } from "./format";

/** The columns of the venues and vendors table, in the shared table's terms. */
export function candidateColumns(kind: "venue" | "vendor" | undefined): CollectionColumn[] {
  return [
    { key: "availability", label: "Availability" },
    { key: "price", label: "Price" },
    ...(kind === "vendor" ? [] : [{ key: "capacity", label: "Capacity", numeric: true }]),
    { key: "score", label: kind === "vendor" ? "Fit" : "Score and fit" },
    { key: "source", label: "Source", sortable: false },
  ];
}

/**
 * Venues and vendors as rows of the shared table (the one Events, the Checklist and the guest list
 * use): the name and place first, a dot for the stage, then one short cell per fact. The fit checks,
 * pricing note and everything else are on the record.
 */
export function candidateTableItems({
  candidates,
  workspaceId,
  base,
  currency,
  canManage,
  targetsFor,
  scorecards,
  comparable,
  back,
  labels,
}: {
  candidates: readonly CandidateRecord[];
  workspaceId: string;
  base: string;
  currency: string;
  canManage: boolean;
  /** What each record is checked against: a venue's own headcount (ADR-076). */
  targetsFor: (c: CandidateRecord) => PlanningFitTargets;
  scorecards: ReadonlyMap<string, { score: WeightedScore; rank: VenueRank | null }>;
  comparable: boolean;
  back: string | null;
  labels: ReadonlyMap<string, string>;
}): CollectionItem[] {
  const muted = (text: string) => <span className="text-ink-muted">{text}</span>;
  return candidates.map((c) => {
    const controlName = labels.get(c.id) ?? c.name;
    const fitLine = fitSummary(planningFit(c, targetsFor(c)));
    const scorecard = scorecards.get(c.id);
    const price = priceLabel(c.priceMinor, c.priceBasis, c.priceCurrency ?? currency);
    const capacity = [
      c.seatedCapacity !== null ? `Seats ${c.seatedCapacity}` : null,
      c.ceremonyCapacity !== null ? `Ceremony ${c.ceremonyCapacity}` : null,
    ].filter((x): x is string => x !== null);
    return {
      key: c.id,
      id: candidateRowId(c.id),
      testId: "candidate-row",
      // A repeated name is told apart for assistive technology, as in the list ("Rose Hall (Napa)").
      title:
        controlName !== c.name ? (
          <>
            {c.name}
            <span className="sr-only">{controlName.slice(c.name.length)}</span>
          </>
        ) : (
          c.name
        ),
      sortTitle: c.name,
      href: candidateHref(base, c.id, back),
      leading: (
        <div className="flex items-center">
          {comparable && <SelectCheckbox id={c.id} name={controlName} />}
          <FavoriteButton
            workspaceId={workspaceId}
            candidateId={c.id}
            name={controlName}
            favorite={c.isFavorite}
            disabled={!canManage}
          />
        </div>
      ),
      status: [
        {
          tone: c.stage === "saved" ? "neutral" : stageTone(c.stage),
          label: stageLabel(c.stage),
        },
      ],
      fields: [
        {
          key: "availability",
          value:
            c.availability !== null ? (
              <AvailabilityBadge value={c.availability} />
            ) : (
              muted("Not checked")
            ),
          sort: availabilityRank(c.availability),
        },
        {
          key: "price",
          value: price ? <span className="font-semibold">{price}</span> : muted("Not entered yet"),
          // "$12,000.00 total" or "$95.00 per guest": the same facts as the list, in a narrower cell.
          tableValue: price ? (
            <span className="font-semibold">{price.replace(" for the whole event", " total")}</span>
          ) : undefined,
          // Another currency can't be compared with the rest, so it sorts last.
          sort: c.priceCurrency && c.priceCurrency !== currency ? null : c.priceMinor,
        },
        {
          key: "capacity",
          value: capacity.length > 0 ? capacity.join(" · ") : muted("Not entered yet"),
          sort: c.seatedCapacity,
        },
        {
          key: "score",
          value:
            scorecard || fitLine ? (
              <span className="inline-flex items-center gap-x-2">
                {scorecard && <TableScore score={scorecard.score} rank={scorecard.rank} />}
                {fitLine && <span className="text-ink-muted">{fitLine}</span>}
              </span>
            ) : (
              muted("—")
            ),
          sort: scorecard ? scorecard.score.tenths : null,
        },
        {
          key: "source",
          value: c.sourceUrl ? (
            <span className="relative z-10 inline-flex items-center gap-x-1">
              <a
                href={c.sourceUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                title={c.sourceUrl}
                className="inline-flex min-h-11 items-center rounded-hairline text-action-emphasis underline underline-offset-4"
              >
                {displayHost(c.sourceUrl)}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              <span className="text-ink-muted">
                · {c.sourceCheckedOn ? `checked ${shortDate(c.sourceCheckedOn)}` : "not checked"}
              </span>
            </span>
          ) : (
            muted("—")
          ),
        },
      ],
    };
  });
}

/** "★ 4.1 / 5 · #1", or what is still missing; the long form is on the record. */
function TableScore({ score, rank }: { score: WeightedScore; rank: VenueRank | null }) {
  if (!score.complete || score.tenths === null || !rank) {
    return (
      <span className="text-ink-muted" data-testid="venue-score">
        {score.rated === 0 ? "Needs rating" : `Rated ${score.rated} of ${score.counted}`}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 font-semibold" data-testid="venue-score">
      <Star aria-hidden="true" className="size-3.5" />
      {formatTenths(score.tenths)} / 5{rank.of > 1 && <> · #{rank.rank}</>}
    </span>
  );
}
