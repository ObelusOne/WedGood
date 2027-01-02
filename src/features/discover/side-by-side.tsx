import Link from "next/link";
import { fitTargets } from "./fit-targets";
import type { ReactNode } from "react";
import { ArrowLeft, Award, Info, TriangleAlert, X } from "lucide-react";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { CollectionPhoto } from "@/components/ui/collection-photo";
import { RichNoteContent } from "@/components/ui/rich-note-content";
import { categoryLabel, type CandidateKind } from "@/domain/candidates/categories";
import { availabilityLabel, displayHost } from "@/domain/candidates/input";
import { fitSummary, planningFit } from "@/domain/candidates/planning-fit";
import {
  allSame,
  bestIds,
  lowestPrice,
  cleanSelectionBack,
  parseSideBySideIds,
  selectionReturnHref,
  sideBySideHref,
  SIDE_BY_SIDE_MAX,
  SIDE_BY_SIDE_MIN,
} from "@/domain/candidates/side-by-side";
import { formatMinor } from "@/domain/money/money";
import { guestLimit } from "@/domain/venues/capacity";
import { listFitSentence, venueListGroups } from "@/domain/venues/headcount";
import { plainNote } from "@/domain/notes/rich-notes";
import { stageLabel, stageTone } from "@/domain/proposals/stages";
import {
  formatTenths,
  rankVenues,
  SCORE_CATEGORIES,
  SCORE_LABELS,
  weightedScore,
} from "@/domain/venues/scorecard";
import { shortDate } from "@/features/plan/format";
import { cn } from "@/lib/cn";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadVenueGuestContext } from "@/server/guests/venue-headcount";
import { loadCandidates, type CandidateRecord } from "@/server/candidates/queries";
import { unscannedDownloadsAllowed } from "@/server/supabase/admin";
import { loadWeddingSettings } from "@/server/workspace/queries";
import type { NeedCell, NeedEstimate } from "@/domain/inclusions/compare";
import type { NeedPrice } from "@/domain/inclusions/inclusions";
import { needLabel } from "@/domain/inclusions/needs";
import { loadNeedsComparison } from "@/server/inclusions/comparison";
import { loadGoodToKnowFor } from "@/server/inclusions/queries";
import { DifferencesScope } from "./differences-toggle";
import { displayLocation, priceLabel } from "./format";

export type SideBySidePageProps = {
  params: Promise<{ w: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** One cell: what to show, and plain text used to decide whether a row differs. */
type Cell = { node: ReactNode; text: string };
type Row = {
  key: string;
  label: string;
  hint?: string;
  cells: Cell[];
  /** Picks holding the best known value in this row, and what the mark says. */
  best?: { ids: Set<string>; label: string };
};
type Section = { key: string; title: string; rows: Row[] };

const link =
  "font-semibold text-action-emphasis underline decoration-1 underline-offset-4 hover:decoration-2";
const muted = (text: string): Cell => ({
  node: <span className="text-ink-muted">{text}</span>,
  text,
});
const plain = (text: string): Cell => ({ node: text, text });

export async function SideBySide({
  params,
  searchParams,
  kind,
}: SideBySidePageProps & { kind: CandidateKind }) {
  const access = await requireWorkspace((await params).w);
  const base = `/app/${access.wedding.id}`;
  const listPath = `${base}/discover/${kind}s`;
  const comparePath = `${listPath}/compare`;
  const noun = kind === "venue" ? "venue" : "vendor";
  const [settings, candidates, query] = await Promise.all([
    loadWeddingSettings(access.wedding.id),
    loadCandidates(access.wedding.id),
    searchParams,
  ]);
  // Only this wedding's non-archived candidates of this kind can appear, whatever the URL says.
  const byId = new Map(candidates.filter((c) => c.kind === kind).map((c) => [c.id, c]));
  const picks = parseSideBySideIds(query.ids)
    .map((id) => byId.get(id))
    .filter((c): c is CandidateRecord => c !== undefined);
  const ids = picks.map((c) => c.id);
  // Back to the list as it was left: same search, filters and layout, picks still ticked (RD-04C).
  const listQuery = cleanSelectionBack(query.back);
  const changeHref = selectionReturnHref(listPath, query.back, ids);

  const heading = (
    <PageHeader
      title={kind === "venue" ? "Compare venues" : "Compare vendors"}
      detail="Side by side, from what you've saved. Anything not entered stays unknown."
      action={
        <Link href={changeHref} className={buttonClasses({ variant: "outline", size: "sm" })}>
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to the selection
        </Link>
      }
    />
  );

  if (picks.length < SIDE_BY_SIDE_MIN) {
    return (
      <PageTemplate kind="list" header={heading}>
        <Card>
          <CardTitle>
            {picks.length === 0
              ? `Pick ${noun}s to compare`
              : `Pick one more ${noun} to compare with ${picks[0]!.name}`}
          </CardTitle>
          <p className="mt-2 text-body-md text-ink-muted">
            Tick {SIDE_BY_SIDE_MIN} to {SIDE_BY_SIDE_MAX} {noun}s on your list, then choose Compare.
            {byId.size < SIDE_BY_SIDE_MIN &&
              ` You have ${byId.size === 0 ? "no" : "only one"} saved ${noun}${byId.size === 0 ? "s" : ""} so far.`}
          </p>
          <p className="mt-4">
            <Link href={changeHref} className={buttonClasses({ size: "sm" })}>
              Go to {noun}s
            </Link>
          </p>
        </Card>
      </PageTemplate>
    );
  }

  const currency = settings.baseCurrency;
  const weights = settings.venueScoreWeights;
  const target = settings.targetGuestCount;
  // A comparison puts every venue on the same footing, so each is checked against the guest target
  // here, never one venue against its own event's list (ADR-076). Each event's list and each
  // priority level are shown against every venue for members who manage guests. The target also
  // prices per-guest costs.
  const guestContext =
    kind === "venue"
      ? await loadVenueGuestContext(access.wedding.id, {
          target,
          canManageGuests: hasCapability(access, "guests.manage"),
        })
      : null;
  const heads = target !== null && target > 0 ? target : null;
  const targets = fitTargets(settings);
  const photoPreviews = unscannedDownloadsAllowed();
  const ranks = rankVenues(
    [...byId.values()].map((c) => ({ id: c.id, scores: c.scores })),
    weights,
  );
  const removeHref = (id: string) => {
    const rest = ids.filter((x) => x !== id);
    return sideBySideHref(comparePath, rest, listQuery);
  };

  // ---- What's included (VEN-2): each need, and what a gap would cost from the couple's estimates.
  const [needs, goodToKnow] = await Promise.all([
    loadNeedsComparison(
      access.wedding.id,
      picks.map((c) => ({ key: c.id, candidate: c })),
      candidates,
      target,
    ),
    loadGoodToKnowFor(
      access.wedding.id,
      picks.map((c) => c.id),
    ),
  ]);
  const money = (amount: number) => formatMinor(amount, currency);
  const priceNote = (price: NeedPrice | null) =>
    !price || price.state === "unknown"
      ? "price unknown"
      : price.state === "partial"
        ? `at least ${money(price.amountMinor)}`
        : money(price.amountMinor);
  const estimateNote = (e: NeedEstimate | null) =>
    !e || e.amountMinor === null
      ? "No estimate: price unknown"
      : `${e.state === "partial" ? "At least " : ""}${money(e.amountMinor)} from your budget (${e.sources.join(", ")})`;
  const needCell = (cell: NeedCell): Cell => {
    if (cell.covered) {
      const label = cell.byKind
        ? "Covered (their job)"
        : cell.status === "included"
          ? "Included"
          : cell.status === "must_use"
            ? `Must use theirs${cell.price && cell.price.state !== "unknown" ? `, ${priceNote(cell.price)}` : ""}`
            : `Extra cost, ${priceNote(cell.price)}`;
      return { node: <span className="font-semibold">{label}</span>, text: label };
    }
    const head = cell.status === "not_offered" ? "Not offered" : "Not noted";
    const note = estimateNote(cell.estimate);
    return {
      node: (
        <>
          <span className="text-ink-muted">{head}</span>
          <span className="block text-body-sm">{note}</span>
        </>
      ),
      text: `${head} ${note}`,
    };
  };
  const includedRows: Row[] = needs.needs.length
    ? [
        ...needs.needs.map((key): Row => ({
          key: `need-${key}`,
          label: needLabel(key),
          cells: picks.map((c) => needCell(needs.cells.get(c.id)!.get(key)!)),
        })),
        {
          key: "uncovered",
          label: "Left to arrange",
          hint: "Needs each one doesn't cover, priced from budget costs you tagged with that need. Not added to their price.",
          cells: picks.map((c): Cell => {
            const u = needs.uncovered.get(c.id)!;
            if (u.needs.length === 0) return plain("Nothing on this list");
            const text = [
              u.needs.map(needLabel).join(", "),
              u.knownMinor > 0 &&
                `About ${money(u.knownMinor)}${u.unknownCount > 0 ? " plus unknown costs" : ""}`,
              u.knownMinor === 0 && "Price unknown",
            ]
              .filter(Boolean)
              .join(". ");
            return {
              node: (
                <>
                  <span>{u.needs.map(needLabel).join(", ")}</span>
                  <span className="block text-body-sm font-semibold">
                    {u.knownMinor > 0
                      ? `About ${money(u.knownMinor)}${u.unknownCount > 0 ? " plus unknown costs" : ""}`
                      : "Price unknown"}
                  </span>
                </>
              ),
              text,
            };
          }),
          best: {
            ids: bestIds(
              picks.map((c) => {
                const u = needs.uncovered.get(c.id)!;
                // Only fully known gaps can be set against each other.
                return { id: c.id, value: u.unknownCount === 0 ? u.knownMinor : null };
              }),
              "low",
            ),
            label: "Least left to arrange",
          },
        },
      ]
    : [];

  // Good to know (ADR-082 amendment): each one's rules and limits, beside what it includes.
  const anyGoodToKnow = picks.some((c) => (goodToKnow.get(c.id) ?? []).length > 0);
  const goodToKnowRow: Row | null = anyGoodToKnow
    ? {
        key: "good-to-know",
        label: "Good to know",
        hint: "Rules and limits, such as a curfew.",
        cells: picks.map((c): Cell => {
          const lines = goodToKnow.get(c.id) ?? [];
          if (lines.length === 0) return muted("Nothing noted");
          return {
            node: (
              <ul className="list-disc space-y-0.5 pl-4">
                {lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            ),
            text: lines.join("; "),
          };
        }),
      }
    : null;
  const includedSection = [...includedRows, ...(goodToKnowRow ? [goodToKnowRow] : [])];

  // ---- Rows ---------------------------------------------------------------------------------
  const cost = lowestPrice(picks, currency);
  const priceRow: Row = {
    key: "price",
    label: "Price",
    cells: picks.map((c) => {
      const label = priceLabel(c.priceMinor, c.priceBasis, c.priceCurrency ?? currency);
      if (!label) return muted("Not entered");
      // A per-guest price is multiplied out for context only, and says it is an estimate.
      const estimate =
        c.priceBasis === "per_guest" &&
        c.priceMinor !== null &&
        target !== null &&
        target > 0 &&
        (c.priceCurrency ?? currency) === currency
          ? `About ${formatMinor(c.priceMinor * target, currency)} for ${target} guests (estimate)`
          : null;
      return {
        node: (
          <>
            <span className="font-semibold tabular-nums">{label}</span>
            {estimate && <span className="block text-body-sm text-ink-muted">{estimate}</span>}
          </>
        ),
        text: label,
      };
    }),
    ...(cost.status === "marked" && { best: { ids: cost.ids, label: "Lowest price" } }),
    ...(cost.status === "not_comparable" && {
      hint: "Quoted on different bases or currencies, so none is marked lowest.",
    }),
  };
  const pricingNotes: Row = {
    key: "pricing-notes",
    label: "Pricing details",
    cells: picks.map((c) =>
      c.pricingDisplay
        ? {
            node: <RichNoteContent value={c.pricingDisplay} className="line-clamp-6" />,
            text: plainNote(c.pricingDisplay),
          }
        : muted("Not entered"),
    ),
  };

  const fitRow: Row = {
    key: "fit",
    label: "Fit with your plans",
    hint: "Checks your preferred region, guest target, airport travel time and overall budget.",
    cells: picks.map((c) => {
      const fit = planningFit(c, targets);
      const headline = fitSummary(fit);
      if (headline === null) return muted("Set targets to check");
      return {
        node: (
          <>
            <span
              className={cn(
                "font-semibold",
                fit.capacityShort && "inline-flex items-center gap-1 text-status-danger-fg",
              )}
            >
              {fit.capacityShort && <TriangleAlert aria-hidden="true" className="size-4" />}
              {headline}
            </span>
            <ul className="mt-1 space-y-0.5 text-body-sm text-ink-muted">
              {fit.checks.map((check) => (
                <li key={check.label}>
                  <span className="font-semibold text-ink">{check.label}:</span>{" "}
                  {check.state === "match" ? "Yes" : check.state === "miss" ? "No" : "Unknown"}
                </li>
              ))}
            </ul>
          </>
        ),
        text: `${headline} ${fit.checks.map((c) => c.state).join(",")}`,
      };
    }),
    best: {
      ids: bestIds(
        picks.map((c) => {
          const fit = planningFit(c, targets);
          return { id: c.id, value: fit.score };
        }),
        "high",
      ),
      label: "Best fit",
    },
  };

  const contactRows: Row[] = [
    {
      key: "contact",
      label: "Contact",
      cells: picks.map((c) => (c.contactName ? plain(c.contactName) : muted("Not entered"))),
    },
    {
      key: "email",
      label: "Email",
      cells: picks.map((c) => {
        const email = c.contactEmail ?? c.generalEmail;
        return email
          ? {
              node: (
                <a href={`mailto:${email}`} className={cn(link, "wrap-anywhere")}>
                  {email}
                </a>
              ),
              text: email,
            }
          : muted("Not entered");
      }),
    },
  ];

  const sourceRow: Row = {
    key: "source",
    label: "Source",
    cells: picks.map((c) =>
      c.sourceUrl
        ? {
            node: (
              <>
                <a
                  href={c.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className={cn(link, "wrap-anywhere")}
                >
                  {displayHost(c.sourceUrl)}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                <span className="block text-body-sm text-ink-muted">
                  {c.sourceCheckedOn
                    ? `Checked ${shortDate(c.sourceCheckedOn)}`
                    : "Not checked yet"}
                </span>
              </>
            ),
            text: c.sourceUrl,
          }
        : muted("Entered by you"),
    ),
  };
  const airportRow: Row = {
    key: "airport",
    label: "Airport travel",
    ...(targets.airportMinutes !== undefined && {
      hint: `Your limit is ${targets.airportMinutes} minutes.`,
    }),
    cells: picks.map((c) => {
      if (c.airportMinutes === null) return muted("Not entered");
      const limit = targets.airportMinutes;
      const over = limit !== undefined && c.airportMinutes > limit;
      return {
        node: (
          <>
            <span className="font-semibold tabular-nums">{c.airportMinutes} minutes</span>
            {limit !== undefined && (
              <span
                className={cn(
                  "block text-body-sm",
                  over ? "font-semibold text-status-danger-fg" : "text-ink-muted",
                )}
              >
                {over ? `${c.airportMinutes - limit} over your limit` : "Within your limit"}
              </span>
            )}
          </>
        ),
        text: String(c.airportMinutes),
      };
    }),
    best: {
      ids: bestIds(
        picks.map((c) => ({ id: c.id, value: c.airportMinutes })),
        "low",
      ),
      label: "Shortest trip",
    },
  };
  const researchRows: Row[] = [
    kind === "venue" ? airportRow : sourceRow,
    {
      key: "notes",
      label: "Your notes",
      cells: picks.map((c) =>
        c.notes
          ? {
              node: <RichNoteContent value={c.notes} className="line-clamp-6" />,
              text: plainNote(c.notes),
            }
          : muted("No notes"),
      ),
    },
  ];

  const overview: Row[] = [
    {
      key: "stage",
      label: "Status",
      cells: picks.map((c) => ({
        node:
          c.stage === "saved" ? (
            <span className="text-ink-muted">Saved</span>
          ) : (
            <Badge tone={stageTone(c.stage)}>{stageLabel(c.stage)}</Badge>
          ),
        text: c.stage,
      })),
    },
    kind === "venue"
      ? {
          key: "category",
          label: "Type of venue",
          cells: picks.map((c) => (c.venueCategory ? plain(c.venueCategory) : muted("Not set"))),
        }
      : {
          key: "category",
          label: "What they do",
          cells: picks.map((c) => plain(categoryLabel(c.category))),
        },
    {
      key: "location",
      label: "Location",
      cells: picks.map((c) =>
        c.location ? plain(displayLocation(c.location)) : muted("Not entered"),
      ),
    },
    {
      key: "availability",
      label: "Your date",
      cells: picks.map((c) => {
        const label = availabilityLabel(c.availability);
        return {
          node: (
            <span
              className={cn(
                c.availability === "available" && "font-semibold text-action-secondary",
                c.availability === "unavailable" && "font-semibold text-status-danger-fg",
                c.availability === null && "text-ink-muted",
              )}
            >
              {label}
            </span>
          ),
          text: label,
        };
      }),
    },
  ];

  const count = (value: number | null, unit: string): Cell =>
    value === null ? muted("Not entered") : plain(`${value} ${unit}`);
  const warning = (text: string) => (
    <span className="mt-0.5 flex items-center gap-1 text-body-sm font-semibold text-status-danger-fg">
      <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
      {text}
    </span>
  );
  /** A figure with its shortfall against the guest target, when it falls short. */
  const capacityCell = (value: number | null, note?: string): Cell => {
    if (value === null) return muted("Not entered");
    const short = heads !== null && heads > 0 && value < heads;
    return {
      node: (
        <>
          <span className="tabular-nums">{value} guests</span>
          {short && warning(`${heads - value} short of your target`)}
          {note && warning(note)}
        </>
      ),
      text: [String(value), short && `${heads - value} short`, note].filter(Boolean).join(" "),
    };
  };
  /** Each event's list and priority level against each venue's limit (ADR-076). Guest managers only. */
  const groupsFor = (c: (typeof picks)[number]) =>
    guestContext ? venueListGroups(c, guestContext) : { events: [], levels: [] };
  const listsRow: Row | null =
    guestContext &&
    picks.some((c) => {
      const g = groupsFor(c);
      return g.events.length + g.levels.length > 0;
    })
      ? {
          key: "lists",
          label: "Your guest lists",
          hint: "Each event's list, then your whole list by priority, against the lower of the seats and the most guests allowed.",
          cells: picks.map((c) => {
            const { events, levels } = groupsFor(c);
            const fits = [...events, ...levels.map((l) => ({ ...l, here: false }))];
            return {
              node: (
                <ul className="space-y-1" data-testid="list-fits">
                  {fits.map((f) => (
                    <li key={f.key}>
                      <span className="font-semibold">{f.name}</span>
                      {f.here && <span className="text-ink-muted"> (held here)</span>}
                      <span
                        className={cn(
                          "block text-body-sm",
                          f.fit.state === "short" ? "text-status-danger-fg" : "text-ink-muted",
                        )}
                      >
                        {f.guests} · {listFitSentence(f.fit)}
                      </span>
                    </li>
                  ))}
                </ul>
              ),
              text: fits.map((f) => `${f.name} ${f.guests} ${listFitSentence(f.fit)}`).join("; "),
            };
          }),
        }
      : null;
  const capacity: Row[] = [
    {
      key: "seated",
      label: "Seated dinner",
      ...(heads !== null && { hint: `Your guest target is ${heads}.` }),
      cells: picks.map((c) => {
        // Seats above the venue's own guest limit can't all be used (ADR-036 amendment).
        const { conflict } = guestLimit(c);
        return capacityCell(
          c.seatedCapacity,
          conflict ? `Allows only ${c.maxGuests} guests` : undefined,
        );
      }),
      // Marked by what each venue can actually take: the lower of seats and guests allowed.
      best: {
        ids: bestIds(
          picks.map((c) => ({ id: c.id, value: guestLimit(c).limit })),
          "high",
        ),
        label: "Holds the most",
      },
    },
    {
      key: "ceremony",
      label: "Ceremony",
      cells: picks.map((c) => count(c.ceremonyCapacity, "guests")),
    },
    {
      key: "max",
      label: "Most guests allowed",
      cells: picks.map((c) => capacityCell(c.maxGuests)),
    },
    ...(listsRow ? [listsRow] : []),
  ];

  const scored = picks.map((c) => ({ c, score: weightedScore(c.scores, weights) }));
  const scoreRows: Row[] = [
    {
      key: "score",
      label: "Overall score",
      hint: "Weighted by what matters most to you.",
      cells: scored.map(({ c, score }) => {
        if (score.tenths === null) return muted("Not rated yet");
        const rank = ranks.get(c.id);
        return {
          node: (
            <>
              <span className="text-title tabular-nums">{formatTenths(score.tenths)}</span>
              <span className="text-ink-muted"> / 5</span>
              <span className="block text-body-sm text-ink-muted">
                {!score.complete
                  ? `${score.rated} of ${score.counted} rated`
                  : rank && rank.of > 1
                    ? `#${rank.rank} of ${rank.of} rated venues`
                    : "All categories rated"}
              </span>
            </>
          ),
          text: `${score.tenths}`,
        };
      }),
      // Only complete scores rest on the same weights, so only they can be marked best.
      best: {
        ids: bestIds(
          scored.map(({ c, score }) => ({
            id: c.id,
            value: score.complete ? score.points : null,
          })),
          "high",
        ),
        label: "Top score",
      },
    },
    ...SCORE_CATEGORIES.filter((cat) => weights[cat.key] > 0).map((cat): Row => ({
      key: `score-${cat.key}`,
      label: cat.label,
      hint: `Counts ${weights[cat.key]}%`,
      cells: picks.map((c) => {
        const value = c.scores[cat.key];
        if (value === null) return muted("Not rated");
        return {
          node: <ScoreMeter value={value} />,
          text: String(value),
        };
      }),
      best: {
        ids: bestIds(
          picks.map((c) => ({ id: c.id, value: c.scores[cat.key] })),
          "high",
        ),
        label: "Highest",
      },
    })),
  ];

  const sections: Section[] = [
    { key: "overview", title: "At a glance", rows: overview },
    { key: "cost", title: "Cost", rows: [priceRow, pricingNotes] },
    ...(includedSection.length > 0
      ? [{ key: "included", title: "What's included", rows: includedSection }]
      : []),
    ...(kind === "venue" ? [{ key: "capacity", title: "Capacity", rows: capacity }] : []),
    { key: "fit", title: "Fit", rows: [fitRow] },
    ...(kind === "venue" ? [{ key: "scores", title: "Your scorecard", rows: scoreRows }] : []),
    { key: "contact", title: "Contact", rows: contactRows },
    { key: "research", title: "Research", rows: researchRows },
  ];
  const sameRow = (row: Row) => allSame(row.cells.map((cell) => cell.text));
  const sameCount = sections.reduce((n, s) => n + s.rows.filter(sameRow).length, 0);
  const vendorJobs = new Set(picks.map((c) => c.category));
  const hasBest = sections.some((s) => s.rows.some((r) => (r.best?.ids.size ?? 0) > 0));

  const photo = (c: CandidateRecord) =>
    photoPreviews && c.photoId ? `${base}/discover/${c.id}/photo/${c.photoId}` : undefined;
  const meta = (c: CandidateRecord) =>
    [
      kind === "venue" ? c.venueCategory : categoryLabel(c.category),
      c.location ? displayLocation(c.location) : null,
    ]
      .filter(Boolean)
      .join(" · ");

  /** A column's heading: photo, name, place and a way to drop it. */
  const columnHead = (c: CandidateRecord) => (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="relative">
        <CollectionPhoto
          src={photo(c)}
          className={cn("rounded-control", photo(c) ? "aspect-[3/2]" : "h-20")}
        />
        <Link
          href={removeHref(c.id)}
          scroll={false}
          aria-label={`Remove ${c.name} from comparison`}
          className="absolute top-1.5 right-1.5 inline-flex size-11 items-center justify-center rounded-full bg-surface/90 text-ink-muted shadow-ambient-sm hover:text-ink"
        >
          <X aria-hidden="true" className="size-4" />
        </Link>
      </div>
      <div className="min-w-0">
        <Link
          href={`${base}/discover/${c.id}`}
          className="text-title leading-tight wrap-anywhere text-ink decoration-action-emphasis underline-offset-4 hover:underline"
        >
          {c.name}
        </Link>
        {meta(c) && <p className="mt-0.5 text-body-sm wrap-anywhere text-ink-muted">{meta(c)}</p>}
      </div>
    </div>
  );

  const valueCell = (row: Row, c: CandidateRecord, i: number) => {
    const best = row.best?.ids.has(c.id) ?? false;
    return (
      <div className={cn("min-w-0 text-body-md wrap-anywhere", best && "font-semibold")}>
        {row.cells[i]!.node}
        {best && (
          <span className="mt-1 flex">
            <Badge tone="confirmed" className="gap-1 px-2 py-0.5 normal-case">
              <Award aria-hidden="true" className="size-3.5" />
              {row.best!.label}
            </Badge>
          </span>
        )}
      </div>
    );
  };

  const cols = picks.length;

  return (
    <PageTemplate kind="canvas" header={heading}>
      {kind === "vendor" && vendorJobs.size > 1 && (
        <p className="flex items-start gap-2 rounded-card bg-status-info-bg p-3 text-body-sm text-status-info-fg">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          These vendors do different jobs ({[...vendorJobs].map(categoryLabel).join(", ")}), so
          their prices cover different things.
        </p>
      )}

      <DifferencesScope
        sameCount={sameCount}
        toolbar={
          hasBest && (
            <p className="flex items-center gap-1.5 text-body-sm text-ink-muted">
              <Award aria-hidden="true" className="size-4 text-action-secondary" />
              Marks the best known value where the numbers are comparable.
            </p>
          )
        }
      >
        {/* Tablet and up: a real table with the names pinned while scrolling. */}
        <table
          className="hidden w-full table-fixed border-separate border-spacing-0 md:table"
          data-testid="side-by-side-table"
        >
          <caption className="sr-only">
            {kind === "venue" ? "Venues" : "Vendors"} side by side
          </caption>
          <colgroup>
            <col className="w-40 lg:w-48" />
            {picks.map((c) => (
              <col key={c.id} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <td className="sticky top-16 z-10 border-b border-border-hairline bg-canvas pb-3 align-bottom">
                <span className="text-body-sm text-ink-muted">
                  {cols} {noun}s
                </span>
              </td>
              {picks.map((c) => (
                <th
                  key={c.id}
                  scope="col"
                  className="sticky top-16 z-10 border-b border-border-hairline bg-canvas px-3 pb-3 text-left align-top font-normal"
                >
                  {columnHead(c)}
                </th>
              ))}
            </tr>
          </thead>
          {sections.map((section) => {
            const allSameSection = section.rows.every(sameRow);
            return (
              <tbody
                key={section.key}
                className={cn(allSameSection && "group-data-[differences=only]/differences:hidden")}
              >
                <tr>
                  <th
                    scope="colgroup"
                    colSpan={cols + 1}
                    className="pt-6 pb-2 text-left text-title text-ink"
                  >
                    {section.title}
                  </th>
                </tr>
                {section.rows.map((row) => (
                  <tr
                    key={row.key}
                    data-same={sameRow(row) || undefined}
                    className={cn(
                      "group/row",
                      sameRow(row) && "group-data-[differences=only]/differences:hidden",
                    )}
                  >
                    <th
                      scope="row"
                      className="border-t border-border-hairline bg-surface py-3 pr-3 pl-4 text-left align-top text-body-sm font-semibold text-ink first:rounded-none"
                    >
                      {row.label}
                      {row.hint && (
                        <span className="mt-0.5 block font-normal text-ink-muted">{row.hint}</span>
                      )}
                    </th>
                    {picks.map((c, i) => (
                      <td
                        key={c.id}
                        className={cn(
                          "border-t border-l border-border-hairline bg-surface px-3 py-3 align-top",
                          row.best?.ids.has(c.id) && "bg-status-confirmed-bg/40",
                        )}
                      >
                        {valueCell(row, c, i)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>

        {/* Phones: the options stacked under each attribute, each value named; no sideways scroll. */}
        <div className="md:hidden" data-testid="side-by-side-stack">
          <ul className="space-y-2" aria-label={`${cols} ${noun}s compared`}>
            {picks.map((c) => (
              <li
                key={c.id}
                className="flex items-center gap-3 rounded-card border border-border-hairline bg-surface p-2"
              >
                <CollectionPhoto src={photo(c)} className="size-14 shrink-0 rounded-control" />
                <div className="min-w-0 flex-1">
                  <Link
                    href={`${base}/discover/${c.id}`}
                    className="text-title leading-tight wrap-anywhere text-ink decoration-action-emphasis underline-offset-4 hover:underline"
                  >
                    {c.name}
                  </Link>
                  {meta(c) && (
                    <p className="text-body-sm wrap-anywhere text-ink-muted">{meta(c)}</p>
                  )}
                </div>
                <Link
                  href={removeHref(c.id)}
                  scroll={false}
                  aria-label={`Remove ${c.name} from comparison`}
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:text-ink"
                >
                  <X aria-hidden="true" className="size-4" />
                </Link>
              </li>
            ))}
          </ul>
          {sections.map((section) => {
            const allSameSection = section.rows.every(sameRow);
            return (
              <section
                key={section.key}
                aria-label={section.title}
                className={cn(allSameSection && "group-data-[differences=only]/differences:hidden")}
              >
                <h2 className="pt-5 pb-1 text-title">{section.title}</h2>
                {section.rows.map((row) => (
                  <div
                    key={row.key}
                    data-same={sameRow(row) || undefined}
                    className={cn(
                      "border-t border-border-hairline py-3",
                      sameRow(row) && "group-data-[differences=only]/differences:hidden",
                    )}
                  >
                    <h3 className="mb-1.5 text-label-lg font-semibold text-ink">
                      {row.label}
                      {row.hint && (
                        <span className="block text-body-sm font-normal text-ink-muted">
                          {row.hint}
                        </span>
                      )}
                    </h3>
                    <ul className="space-y-1">
                      {picks.map((c, i) => (
                        <li
                          key={c.id}
                          className={cn(
                            "grid min-w-0 grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] gap-x-3 rounded-control bg-surface px-2 py-1.5",
                            row.best?.ids.has(c.id) && "bg-status-confirmed-bg/40",
                          )}
                        >
                          <p className="pt-0.5 text-label-sm wrap-anywhere text-ink-muted">
                            {c.name}
                          </p>
                          {valueCell(row, c, i)}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      </DifferencesScope>

      <p className="text-body-sm text-ink-muted">
        Everything here is what you saved, so open a {noun} to update it. Prices in other currencies
        aren&apos;t converted, and a per-guest price is never marked against a whole-event price. To
        weigh actual quotes for the same guest count, use{" "}
        <Link href={`${base}/discover/compare`} className={link}>
          Compare quotes
        </Link>
        .
      </p>
    </PageTemplate>
  );
}

/** Five dots and the word, so the rating never relies on the dots alone. */
function ScoreMeter({ value }: { value: number }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span aria-hidden="true" className="inline-flex gap-0.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <span
            key={n}
            className={cn(
              "size-2.5 rounded-full",
              n <= value
                ? "bg-action-secondary"
                : "bg-surface-sunken ring-1 ring-border-control ring-inset",
            )}
          />
        ))}
      </span>
      <span className="tabular-nums">
        {value} · {SCORE_LABELS[value]}
      </span>
    </span>
  );
}
