import { ChevronDown, MapPin } from "lucide-react";
import { BreadcrumbTrail } from "@/components/shell/breadcrumb-trail";
import { NavRecord } from "@/components/shell/nav-record";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { fitSummary, planningFit } from "@/domain/candidates/planning-fit";
import { placeSearchText } from "@/domain/places/browse";
import { fitTargets } from "@/features/discover/fit-targets";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { RichNoteContent } from "@/components/ui/rich-note-content";
import { CollectionPhoto } from "@/components/ui/collection-photo";
import { categoryOptions } from "@/domain/collections/categories";
import { createAdminClient, unscannedDownloadsAllowed } from "@/server/supabase/admin";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TrayButton } from "@/components/ui/tray";
import { ProposalForm } from "@/features/quotes/proposal-form";
import { createProposal } from "@/server/proposals/actions";
import { canChoose, canHold, stageLabel, stageTone } from "@/domain/proposals/stages";
import { normalizeProposal } from "@/domain/proposals/normalize";
import { formatMinor } from "@/domain/money/money";
import { plainNote } from "@/domain/notes/rich-notes";
import { QuoteDetail } from "@/features/quotes/quote-detail";
import { loadPreferredQuotes } from "@/server/comparisons/queries";
import { QuoteList, quoteHref } from "@/features/quotes/quote-list";
import { StageSelect } from "@/features/quotes/quote-actions";
import { loadLedger } from "@/server/ledger/queries";
import { loadProposalsForCandidate } from "@/server/proposals/queries";
import { categoryLabel } from "@/domain/candidates/categories";
import { dueLabel, shortDate } from "@/features/plan/format";
import { minorToMajorInput } from "@/domain/wedding/settings";
import { DiscoveryFiles } from "@/features/discover/discovery-files";
import { CandidateForm, type CandidateFormPart } from "@/features/discover/candidate-form";
import { ArchiveSpaceForm, SpaceForm } from "@/features/discover/space-forms";
import { displayLocation, priceLabel } from "@/features/discover/format";
import { CommentsSection, formatCommentDate } from "@/features/comments/comments-section";
import { RelatedTasks, relatedTasksLabel } from "@/features/plan/related-tasks";
import { candidateListReturn, cleanBack } from "@/domain/candidates/list-return";
import { planReturn } from "@/domain/tasks/return-path";
import { recordSections, resolveSection, sectionHref } from "@/domain/candidates/record-sections";
import { recordAlerts, recordNextAction } from "@/domain/candidates/record-header";
import { RecordSectionsNav } from "@/features/discover/record-sections-nav";
import { RecordMenu } from "@/features/discover/record-menu";
import { AddFromFileForm } from "@/features/intake/add-from-file-form";
import { loadTasks } from "@/server/plan/queries";
import { loadComments } from "@/server/comments/queries";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadVenueGuestContext } from "@/server/guests/venue-headcount";
import { venueHeadcount, venueListGroups } from "@/domain/venues/headcount";
import { GuestListFits } from "@/features/discover/guest-list-fits";
import { updateCandidate } from "@/server/candidates/actions";
import {
  loadAvailableDates,
  loadCandidate,
  loadVenueCategories,
  loadVenueScoreboard,
} from "@/server/candidates/queries";
import { availabilityLabel, displayHost } from "@/domain/candidates/input";
import { groupByMonth } from "@/domain/candidates/available-dates";
import { formatDateOnly, parseDateOnly, todayInZone } from "@/domain/dates/date-only";
import { AvailabilityBadge } from "@/features/discover/availability-badge";
import {
  AvailabilitySelect,
  AvailableDatesForm,
  RemoveDateButton,
} from "@/features/discover/availability-forms";
import {
  formatAddressLine,
  formatTownLine,
  hasAnyPlace,
  reviewReasonText,
} from "@/domain/places/address";
import { placeFormDefaults, savedPlaceInfo } from "@/features/discover/place-defaults";
import { loadRegions } from "@/server/places/regions";
import {
  formatTenths,
  rankVenues,
  SCORE_CATEGORIES,
  SCORE_LABELS,
  weightedScore,
} from "@/domain/venues/scorecard";
import { VenueScoresForm } from "@/features/venues/scorecard-forms";
import { loadEventLocations, loadSpacesForVenue, loadVenueChoices } from "@/server/events/location";
import { ChooseForm, HoldForm } from "@/features/discover/choice-forms";
import { RecordStatus } from "@/features/discover/record-status";
import { loadCandidates } from "@/server/candidates/queries";
import { loadEventVendorData } from "@/server/events/vendors";
import { WorksAt } from "@/features/events/works-at";
import { loadEventLabels } from "@/server/timeline/queries";
import { loadWeddingSettings } from "@/server/workspace/queries";
import {
  buildIncludedRows,
  currentQuoteId,
  summarizeIncluded,
} from "@/domain/inclusions/inclusions";
import { IncludedTab } from "@/features/inclusions/included-tab";
import { loadCoverage, loadGoodToKnow, loadInclusions } from "@/server/inclusions/queries";
import { warningText, warningsFor } from "@/domain/inclusions/coverage";
import { checkItems, itemSuggestions, shortfallText } from "@/domain/inclusions/shortfall";
import { loadEventFigures } from "@/server/inclusions/figures";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { stillToAsk } from "@/domain/candidates/still-to-ask";
import { StillToAskCard } from "@/features/discover/still-to-ask-card";
import { loadCandidateAnswers } from "@/server/candidates/answers";

export const metadata: Metadata = { title: "Venue or vendor" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const link =
  "inline-flex min-h-11 items-center font-semibold wrap-anywhere text-action-emphasis underline underline-offset-4";

export default async function CandidatePage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string; candidateId: string }>;
  searchParams: Promise<{
    tab?: string | string[];
    quote?: string | string[];
    back?: string | string[];
  }>;
}) {
  const { w, candidateId } = await params;
  const { tab: tabParam, quote: quoteParam, back: backParam } = await searchParams;
  // The list this record was opened from, kept across its sections (RD-04A).
  const back = cleanBack(typeof backParam === "string" ? backParam : undefined);
  const access = await requireWorkspace(w);
  if (!UUID.test(candidateId)) notFound();
  const base = `/app/${access.wedding.id}`;
  const canManageFiles = hasCapability(access, "budget.manage");
  const canManage = hasCapability(access, "vendors.manage");
  const about = { kind: "candidate", id: candidateId.toLowerCase() } as const;
  const [
    c,
    settings,
    quotes,
    ledger,
    spaces,
    locations,
    eventLabels,
    eventVendors,
    todos,
    regions,
    availableDates,
    notes,
    included,
    answers,
  ] = await Promise.all([
    loadCandidate(access.wedding.id, candidateId),
    loadWeddingSettings(access.wedding.id),
    loadProposalsForCandidate(access.wedding.id, candidateId),
    loadLedger(access.wedding.id),
    loadSpacesForVenue(access.wedding.id, candidateId),
    loadEventLocations(access.wedding.id),
    loadEventLabels(access.wedding.id),
    loadEventVendorData(access.wedding.id),
    loadTasks(access.wedding.id, about),
    loadRegions(access.wedding.id),
    loadAvailableDates(access.wedding.id, candidateId),
    loadComments(access.wedding.id, "candidate", candidateId.toLowerCase()),
    loadInclusions(access.wedding.id, candidateId),
    loadCandidateAnswers(access.wedding.id, candidateId),
  ]);
  if (!c) notFound();
  // A venue is checked against the guest list of the largest event held there, else the guest
  // target, and its fit is shown for each event's list and priority level. Members who cannot see
  // the guest list keep the target and see no lists or counts (ADR-076).
  const guestContext =
    c.kind === "venue"
      ? await loadVenueGuestContext(access.wedding.id, {
          target: settings.targetGuestCount,
          canManageGuests: hasCapability(access, "guests.manage"),
        })
      : null;
  const headcount = guestContext ? venueHeadcount({ ...guestContext, venueId: c.id }) : null;
  const guestLists = guestContext ? venueListGroups(c, guestContext) : null;
  const weights = settings.venueScoreWeights;
  const score = weightedScore(c.scores, weights);
  const rank =
    c.kind === "venue" && score.complete
      ? (rankVenues(await loadVenueScoreboard(access.wedding.id), weights).get(c.id) ?? null)
      : null;
  // A rank means something only against another fully rated venue.
  const shownRank = rank && rank.of > 1 ? rank : null;
  // The same fit line as the lists (region, capacity, airport time, price against the targets).
  const fit = planningFit(
    { ...c, placeText: placeSearchText(c, regions) },
    fitTargets(settings, headcount),
  );
  const fitLine = fitSummary(fit);
  const place = c.place;
  const region = regions.find((r) => r.id === place.regionId) ?? null;
  const canEditWeights = hasCapability(access, "settings.edit");
  const venueCategories =
    c.kind === "venue" && canManage
      ? categoryOptions(await loadVenueCategories(access.wedding.id)).map(({ label }) => label)
      : [];
  const photo =
    c.photoId && unscannedDownloadsAllowed()
      ? `${base}/discover/${c.id}/photo/${c.photoId}`
      : undefined;
  const heldHere = eventLabels.filter((e) => locations.get(e.id)?.venue.id === candidateId);
  const currency = c.priceCurrency ?? settings.baseCurrency;
  const booking = ledger.commitments.find(
    (x) => x.candidateId === candidateId && x.status === "active",
  );
  // A cancelled vendor still links to its booking, where payments and refunds go (FLOW-6).
  const cancelledBooking = booking
    ? undefined
    : ledger.commitments.find((x) => x.candidateId === candidateId && x.status === "cancelled");
  const canBook =
    hasCapability(access, "budget.manage") &&
    canManage &&
    !booking &&
    c.stage !== "booked" &&
    c.stage !== "declined" &&
    c.stage !== "cancelled";
  const price = priceLabel(c.priceMinor, c.priceBasis, c.priceCurrency);
  /** Their own site; the page details were read from stands in when none is saved. */
  const website = c.contactWebsite ?? c.sourceUrl;
  /** The header names the town, not the street (the full address is on Details). */
  const town =
    formatTownLine(place.fields) ??
    (!hasAnyPlace(place.fields) && c.location ? displayLocation(c.location) : null);

  const venue = c.kind === "venue";
  const noun = venue ? "venue" : "vendor";
  const category = c.venueCategory ?? categoryLabel(c.category);
  const canChangeStage = canManage && c.stage !== "booked" && c.stage !== "cancelled";

  // Choosing (VEN-1): which events a venue is for, who else is chosen, and the other open options
  // of the same kind that could be marked Passed. Loaded only for someone who can choose.
  const choosing = canManage && canChoose(c.stage);
  const [choices, everyone] = choosing
    ? await Promise.all([loadVenueChoices(access.wedding.id), loadCandidates(access.wedding.id)])
    : [new Map<string, { venueId: string; name: string }>(), []];
  const chooseEvents = eventLabels.map((e) => {
    const other = choices.get(e.id);
    return {
      id: e.id,
      name: e.name,
      chosenElsewhere: other && other.venueId !== c.id ? other.name : null,
    };
  });
  const sameKind = everyone.filter(
    (o) => o.id !== c.id && o.kind === c.kind && (venue || o.category === c.category),
  );
  const passable = sameKind
    // A chosen one is left to the "Replace it" choice (back to Considering), not passed here.
    .filter((o) => !["booked", "cancelled", "declined", "chosen"].includes(o.stage))
    .map((o) => ({ id: o.id, name: o.name }));
  const otherChosenVenues = venue
    ? sameKind.filter((o) => o.stage === "chosen").map((o) => o.name)
    : [];
  const chosenFor = eventLabels.filter((e) => c.chosenEventIds.includes(e.id));
  const chooseForm = (
    <ChooseForm
      workspaceId={access.wedding.id}
      candidateId={c.id}
      version={c.version}
      name={c.name}
      kind={c.kind}
      alreadyChosen={c.stage === "chosen"}
      events={venue ? chooseEvents : []}
      chosenEventIds={c.chosenEventIds}
      otherChosenVenues={otherChosenVenues}
      others={c.stage === "chosen" ? [] : passable}
      canAddTask={hasCapability(access, "plan.edit")}
    />
  );
  // What's included (VEN-2): prices come from the record's current quote, coverage is confirmed
  // only once the record is booked.
  const priceQuoteId = currentQuoteId(quotes, booking?.proposalId ?? null);
  const priceQuote = quotes.find((q) => q.id === priceQuoteId) ?? null;
  const includedRows = buildIncludedRows({
    inclusions: included.inclusions,
    items: included.items,
    quote: priceQuote,
    booked: c.stage === "booked",
    guestCount: settings.targetGuestCount,
  });
  const includedCount = summarizeIncluded(includedRows).set;
  const sections = recordSections({
    kind: c.kind,
    files: canManageFiles,
    includedCount,
    noteCount: notes.length,
    todosLabel: relatedTasksLabel(todos),
  });
  const tab = resolveSection(tabParam, c.kind, sections);
  // Warnings that name this record (must use theirs, two bookings on one need). Read only on the tab.
  const includedWarnings =
    tab === "included" && (c.stage === "chosen" || c.stage === "booked")
      ? warningsFor(
          (
            await loadCoverage(
              access.wedding.id,
              everyone.length > 0 ? everyone : await loadCandidates(access.wedding.id),
            )
          ).coverage,
          c.id,
        ).map(warningText)
      : [];
  // Rental items against the plan (VEN-2): the events this record is for, else every event.
  const [figures, goodToKnow] =
    tab === "included"
      ? await Promise.all([loadEventFigures(access), loadGoodToKnow(access.wedding.id, c.id)])
      : [[], []];
  const forEvents = new Set(
    venue
      ? [...heldHere.map((e) => e.id), ...c.chosenEventIds]
      : (eventVendors.byVendor.get(c.id) ?? []),
  );
  const relevantFigures =
    forEvents.size > 0 ? figures.filter((f) => forEvents.has(f.eventId)) : figures;
  const itemChecks = checkItems(included.items, relevantFigures);
  const suggestions = itemSuggestions(includedRows, relevantFigures);
  const allIncludedWarnings = [
    ...includedWarnings,
    ...itemChecks.filter((x) => x.short > 0).map((x) => shortfallText(x, c.name)),
  ];
  const recordPath = `${base}/discover/${c.id}`;
  const tabHref = (id: string) => sectionHref(recordPath, id, back);
  // The Quotes tab lists quotes beside the open one. A quote named in the URL opens on its own on a
  // phone; without one, the first quote shows beside the list on wider screens only.
  const wantedQuote = Array.isArray(quoteParam) ? quoteParam[0] : quoteParam;
  const chosenQuote = quotes.find((q) => q.id === wantedQuote) ?? null;
  const openQuote = chosenQuote ?? quotes[0] ?? null;
  const quotesHref = tabHref("quotes");
  // Quotes that are the preferred quote in a live comparison: a preference, not chosen or booked.
  const preferred =
    tab === "quotes"
      ? await loadPreferredQuotes(
          access.wedding.id,
          quotes.map((q) => q.id),
        )
      : null;

  // Overview: what is known, what is next, and what is still missing.
  const today = todayInZone(settings.timezone);
  const nextTodo =
    todos
      .filter((t) => t.status === "open")
      .sort((a, b) => (a.dueDate ?? "9999-12-31").localeCompare(b.dueDate ?? "9999-12-31"))[0] ??
    null;
  const latestQuote = quotes.find((q) => q.status === "open") ?? quotes[0] ?? null;
  const latestNote = notes.reduce<(typeof notes)[number] | null>(
    (latest, n) => (latest === null || n.createdAt > latest.createdAt ? n : latest),
    null,
  );
  const weddingDateFree =
    settings.date !== null && availableDates.length > 0
      ? availableDates.includes(settings.date)
      : null;
  // Still to ask (INTAKE-4): what a comparison still needs, while there is still a choice to make.
  const askRows =
    c.stage === "booked" || c.stage === "cancelled" || c.stage === "declined"
      ? null
      : stillToAsk({
          category: c.category,
          seatedCapacity: c.seatedCapacity,
          maxGuests: c.maxGuests,
          spaceCapacity: spaces.reduce<number | null>((most, s) => {
            const here = Math.max(s.seatedCapacity ?? 0, s.standingCapacity ?? 0);
            return here > 0 && (most === null || here > most) ? here : most;
          }, null),
          weddingDate: settings.date,
          availableDates,
          availability: c.availability,
          quoteLines: quotes.filter((q) => q.status === "open").flatMap((q) => q.lines),
          answers,
        });
  const missing = canManage
    ? [
        !price && { label: "Add a price", href: tabHref("details") },
        venue &&
          c.maxGuests === null &&
          c.seatedCapacity === null && {
            label: "Add how many guests it holds",
            href: tabHref("spaces"),
          },
        availableDates.length === 0 && {
          label: "Add the dates they have free",
          href: tabHref("availability"),
        },
        !c.generalEmail &&
          !c.contactEmail && { label: "Add a contact email", href: tabHref("details") },
        quotes.length === 0 && {
          label: "Add a quote",
          href: `${tabHref("quotes")}&addQuote=1`,
        },
        venue && score.rated === 0 && { label: "Rate this venue", href: tabHref("scorecard") },
      ].filter((x): x is { label: string; href: string } => Boolean(x))
    : [];

  // The head of the record, kept on every section (RD-04A): identity, stage, warnings, next step.
  const overview = tab === "overview";
  const listReturn = candidateListReturn(back ?? undefined, c.kind, c.id);
  const alerts = recordAlerts({
    kind: c.kind,
    stage: c.stage,
    today,
    heldUntil: c.heldUntil,
    targetGuestCount: headcount ? headcount.count : settings.targetGuestCount,
    ...(headcount?.source === "event" && { eventListName: headcount.eventName }),
    seatedCapacity: c.seatedCapacity,
    maxGuests: c.maxGuests,
    weddingDateFree,
    weddingDate: settings.date,
    checkLocation: place.reviewReason !== null,
  });
  const next = recordNextAction({
    stage: c.stage,
    canManage,
    canBook,
    activeBookingId: booking?.id ?? null,
    cancelledBookingId: cancelledBooking?.id ?? null,
    quoteCount: quotes.length,
  });
  /** The header offers it, so the Planning card doesn't repeat it. */
  const nextIs = (kind: NonNullable<typeof next>["kind"]) => next?.kind === kind;
  // Next steps (ADR-052): the choice, the events it is the place for, the booking and what is still
  // to add, in one card that doesn't repeat the header's next step. Hidden when there is nothing.
  const stillToAdd = missing.filter((m) => !(nextIs("add-quote") && m.label === "Add a quote"));
  const bookingLink = booking
    ? nextIs("booking")
      ? null
      : {
          href: `${base}/plan/budget/bookings/${booking.id}`,
          label: "See the booking and payments",
        }
    : cancelledBooking
      ? nextIs("cancelled-booking")
        ? null
        : {
            href: `${base}/plan/budget/bookings/${cancelledBooking.id}`,
            label: "See the cancelled booking",
          }
      : canBook && c.stage !== "chosen"
        ? { href: `${base}/discover/${c.id}/book`, label: "Record a booking" }
        : null;
  const hasDecision =
    c.stage === "chosen" || (venue && heldHere.length > 0) || bookingLink !== null;
  const hasNextSteps = hasDecision || stillToAdd.length > 0;
  // At a glance states the facts; the header carries the warning, so it isn't said twice.
  const dateAlerted = alerts.some((a) => a.key === "date");
  const capacityAlerted = alerts.some((a) => a.key === "capacity");

  /** One tray per section: only that part of the form shows; the rest is kept as saved. */
  const editTray = (parts: readonly CandidateFormPart[], what: string, title: string) =>
    canManage ? (
      <TrayButton label="Edit" ariaLabel={`Edit ${what}`} variant="outline" size="sm" title={title}>
        {parts.includes("price") &&
          c.priceCurrency !== null &&
          c.priceCurrency !== settings.baseCurrency && (
            <p className="text-body-md text-ink-muted">
              This price was entered in {c.priceCurrency}, but your wedding now uses{" "}
              {settings.baseCurrency}. Saving a new amount records it in {settings.baseCurrency}.
            </p>
          )}
        {candidateForm(parts)}
      </TrayButton>
    ) : null;
  const candidateForm = (parts: readonly CandidateFormPart[]) => (
    <CandidateForm
      action={updateCandidate}
      kind={c.kind}
      currency={c.priceMinor !== null ? currency : settings.baseCurrency}
      submitLabel="Save changes"
      pendingLabel="Saving…"
      show={parts}
      defaults={{
        name: c.name,
        category: c.category === "venue" ? "" : c.category,
        venueCategory: c.venueCategory ?? "",
        sourceUrl: c.sourceUrl ?? "",
        sourceCheckedOn: c.sourceCheckedOn ?? "",
        place: placeFormDefaults(place),
        pricingDisplay: c.pricingDisplay ?? "",
        price: minorToMajorInput(c.priceMinor, currency),
        priceBasis: c.priceBasis ?? "",
        notes: c.notes ?? "",
        seatedCapacity: c.seatedCapacity?.toString() ?? "",
        ceremonyCapacity: c.ceremonyCapacity?.toString() ?? "",
        generalEmail: c.generalEmail ?? "",
        contactName: c.contactName ?? "",
        contactEmail: c.contactEmail ?? "",
        contactWebsite: c.contactWebsite ?? "",
        maxGuests: c.maxGuests?.toString() ?? "",
        airportMinutes: c.airportMinutes?.toString() ?? "",
        availability: c.availability ?? "",
      }}
      regions={regions}
      savedPlace={savedPlaceInfo(place)}
      lookupWorkspaceId={access.wedding.id}
      savedPhoto={c.photoId ? { url: photo ?? null } : null}
      venueCategories={venueCategories}
      hidden={{
        workspaceId: access.wedding.id,
        candidateId: c.id,
        version: String(c.version),
      }}
    />
  );

  /** Category, then the town (never the street; the full address is under Details). */
  const townLine = (
    <p className="flex items-start gap-1.5 wrap-anywhere">
      {town && <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
      <span className="min-w-0">
        {category}
        {town && (
          <>
            {" · "}
            <span data-testid="header-town">
              <span className="sr-only">Location: </span>
              {town}
            </span>
          </>
        )}
      </span>
    </p>
  );
  // The status pill at the head of every section (ADR-052). For those who may change it, it opens
  // Planning: status, hold date and availability, each saving as it changes, and Mark as chosen
  // unless that is already the main button. Booked and cancelled records keep a plain pill.
  const statusControl = (
    <RecordStatus
      name={c.name}
      stage={stageLabel(c.stage)}
      tone={stageTone(c.stage)}
      planning={
        canChangeStage ? (
          <div className="space-y-5">
            <StageSelect
              workspaceId={access.wedding.id}
              candidateId={c.id}
              version={c.version}
              stage={c.stage}
            />
            {canHold(c.stage) && (
              <HoldForm
                workspaceId={access.wedding.id}
                candidateId={c.id}
                version={c.version}
                heldUntil={c.heldUntil}
              />
            )}
            <AvailabilitySelect
              workspaceId={access.wedding.id}
              candidateId={c.id}
              version={c.version}
              availability={c.availability}
            />
          </div>
        ) : null
      }
      choose={choosing && c.stage !== "chosen" && next?.kind !== "choose" ? chooseForm : null}
    />
  );
  const alertItem = (a: (typeof alerts)[number]) => (
    <li key={a.key} data-testid={`alert-${a.key}`}>
      <Badge tone={a.tone} sentence>
        {a.text}
      </Badge>
    </li>
  );
  // Every warning on Overview; elsewhere the most urgent one, with the rest a tap away.
  const [firstAlert, ...moreAlerts] = alerts;
  const badges = (
    <div className="space-y-1" data-testid="record-status">
      <ul className="flex flex-wrap items-center gap-2" aria-label="Status">
        <li>{statusControl}</li>
        {overview && c.isFavorite && (
          <li>
            <Badge tone="confirmed">Favorite</Badge>
          </li>
        )}
        {overview && c.availability && (
          <li>
            <AvailabilityBadge value={c.availability} />
          </li>
        )}
      </ul>
      {firstAlert &&
        (overview || moreAlerts.length === 0 ? (
          <ul aria-label="Things to check">{alerts.map(alertItem)}</ul>
        ) : (
          <div>
            <ul aria-label="Most urgent">{alertItem(firstAlert)}</ul>
            <details className="group" data-testid="more-alerts">
              <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-body-sm font-semibold text-action-emphasis [&::-webkit-details-marker]:hidden">
                <ChevronDown
                  aria-hidden="true"
                  className="size-4 transition-transform group-open:rotate-180"
                />
                {moreAlerts.length} more to check
              </summary>
              <ul aria-label="More to check">{moreAlerts.map(alertItem)}</ul>
            </details>
          </div>
        ))}
    </div>
  );
  const nextAction =
    next === null || (next.kind === "add-quote" && tab === "quotes") ? null : next.kind ===
      "choose" ? (
      <TrayButton
        label={next.label}
        variant="primary"
        size="sm"
        title={`Choose ${c.name}`}
        openOnParam="choose"
      >
        {chooseForm}
      </TrayButton>
    ) : (
      <ButtonLink
        href={
          next.kind === "booking" || next.kind === "cancelled-booking"
            ? `${base}/plan/budget/bookings/${next.bookingId}`
            : next.kind === "record-booking"
              ? `${base}/discover/${c.id}/book`
              : `${tabHref("quotes")}&addQuote=1`
        }
        variant="primary"
        size="sm"
      >
        {next.label}
      </ButtonLink>
    );
  const actionRow = (
    <div className="flex flex-wrap items-center gap-2" data-testid="record-actions">
      {nextAction}
      <RecordMenu
        name={c.name}
        noun={noun}
        editForm={canManage ? candidateForm(["website", "basics"]) : null}
        website={website}
        todoHref={hasCapability(access, "plan.edit") ? `${tabHref("todos")}&addTodo=1` : null}
        intakeForm={
          canManageFiles ? (
            <AddFromFileForm
              workspaceId={access.wedding.id}
              fixedRecord={{ id: c.id, name: c.name }}
              uploadsAvailable={createAdminClient() !== null}
            />
          ) : null
        }
        remove={
          canManage
            ? { workspaceId: access.wedding.id, candidateId: c.id, version: c.version }
            : null
        }
      />
    </div>
  );

  return (
    <PageTemplate kind="list">
      {/* The menus mark Venues or Vendors for this record, not My team (RF-01B). */}
      <NavRecord item={venue ? "discover/venues" : "discover/vendors"} />
      {/* The shell leaves this page's trail to it, so the list crumb can return to the same view. */}
      <BreadcrumbTrail
        basePath={base}
        crumbs={[
          { path: "", label: "Home" },
          // Opened from the Checklist, Needs attention or Shared with you (RD-03C, RD-07C): that
          // list is the way back.
          ...(planReturn(back) ? [] : [{ path: "vendors", label: "Vendors" }]),
          { path: listReturn.path, label: listReturn.label },
          { path: `discover/${c.id}`, label: c.name },
        ]}
      />
      {overview && photo ? (
        // Beside the photo from 768px. The name is never in a card.
        <div className="grid items-center gap-5 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] md:gap-8">
          <PageHeader
            testId="record-header"
            title={c.name}
            detail={townLine}
            meta={badges}
            action={actionRow}
          />
          <CollectionPhoto src={photo} fit="contain" className="aspect-video rounded-control" />
        </div>
      ) : (
        <PageHeader
          testId="record-header"
          title={c.name}
          detail={townLine}
          meta={
            <>
              {badges}
              {overview && c.photoId && !photo && (
                <p className="text-body-sm text-ink-muted">
                  Photo saved. Previews are turned off on this server.
                </p>
              )}
            </>
          }
          action={actionRow}
        />
      )}

      <RecordSectionsNav recordPath={recordPath} groups={sections} active={tab} back={back} />

      {tab === "overview" && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-5">
            <Card as="section" aria-labelledby="glance-heading" className="min-w-0 space-y-4">
              <h2 id="glance-heading" className="scroll-mt-20 text-title">
                At a glance
              </h2>
              <dl className="grid gap-4 text-body-md sm:grid-cols-2">
                <Item label="Price">
                  {price ?? "Not entered yet"}
                  {c.pricingDisplay && (
                    <span className="block text-body-sm">
                      {excerpt(plainNote(c.pricingDisplay), 120)}
                    </span>
                  )}
                </Item>
                {venue && (
                  <Item label="Guests">
                    {c.maxGuests !== null ? `Up to ${c.maxGuests}` : "Not entered yet"}
                    {c.seatedCapacity !== null && (
                      <span className="block text-body-sm">Seats {c.seatedCapacity}</span>
                    )}
                  </Item>
                )}
                <Item label="Availability">
                  {availabilityLabel(c.availability)}
                  {availableDates.length > 0 && (
                    <span className="block text-body-sm">
                      {availableDates.length} free {availableDates.length === 1 ? "date" : "dates"}{" "}
                      saved
                    </span>
                  )}
                  {weddingDateFree !== null && settings.date && !dateAlerted && (
                    <span className="block text-body-sm font-semibold" data-testid="date-match">
                      {weddingDateFree
                        ? `Your date, ${shortDate(settings.date)}, is one of them`
                        : `Your date, ${shortDate(settings.date)}, isn't one of them`}
                    </span>
                  )}
                </Item>
                {(venue || fitLine) && (
                  // Fit is checked against the wedding's targets; the score is the couple's own
                  // ratings. One place, kept as two labelled lines so facts and opinions stay apart.
                  <Item label="How it compares">
                    <span className="block space-y-0.5" data-testid="how-it-compares">
                      {fitLine && (
                        <span
                          className={cn(
                            "block",
                            fit.capacityShort && !capacityAlerted && "font-semibold text-danger",
                          )}
                        >
                          <span className="font-semibold text-ink">Fit: </span>
                          {fitLine}
                        </span>
                      )}
                      {venue && (
                        <span className="block">
                          <span className="font-semibold text-ink">Your score: </span>
                          {score.tenths === null
                            ? score.rated === 0
                              ? "Not rated yet"
                              : `Provisional, ${score.rated} of ${score.counted} rated`
                            : `${formatTenths(score.tenths)} out of 5`}
                        </span>
                      )}
                      {shownRank && (
                        <span className="block text-body-sm">
                          Ranked {shownRank.rank} of {shownRank.of} fully rated venues
                        </span>
                      )}
                    </span>
                  </Item>
                )}
              </dl>
            </Card>
            <Card as="section" aria-labelledby="latest-heading" className="min-w-0 space-y-4">
              <h2 id="latest-heading" className="scroll-mt-20 text-title">
                Latest
              </h2>
              <dl className="grid gap-4 text-body-md">
                <Item label="Quote">
                  {latestQuote ? (
                    <>
                      <Link href={quoteHref(base, c.id, latestQuote.id)} className={link}>
                        {latestQuote.title}
                      </Link>
                      <span className="block text-body-sm">
                        {latestQuote.lines.length === 0
                          ? "No costs entered yet"
                          : (() => {
                              const n = normalizeProposal(
                                latestQuote.lines,
                                settings.targetGuestCount,
                              );
                              return `${formatMinor(n.requiredKnownMinor, latestQuote.currency)} ${n.complete ? "known total" : `known so far · ${n.unknownRequiredCount} unknown`}`;
                            })()}
                      </span>
                    </>
                  ) : (
                    "No quotes yet"
                  )}
                </Item>
                <Item label="Next to-do">
                  {nextTodo ? (
                    <>
                      <Link href={tabHref("todos")} className={link}>
                        {nextTodo.title}
                      </Link>
                      <span className="block text-body-sm">
                        {dueLabel(nextTodo.dueDate, today)}
                      </span>
                    </>
                  ) : (
                    "Nothing open"
                  )}
                </Item>
                <Item label="Notes">
                  {latestNote ? (
                    <>
                      <span className="block text-body-sm">
                        {latestNote.authorName} · {formatCommentDate(latestNote.createdAt)}
                      </span>
                      <span className="line-clamp-3 block text-ink">
                        {plainNote(latestNote.body)}
                      </span>
                      <Link href={tabHref("notes")} className={link}>
                        All notes
                      </Link>
                    </>
                  ) : c.notes ? (
                    <>
                      <span className="line-clamp-3 block text-ink">{plainNote(c.notes)}</span>
                      <Link href={tabHref("notes")} className={link}>
                        Open notes
                      </Link>
                    </>
                  ) : (
                    "No notes yet"
                  )}
                </Item>
              </dl>
            </Card>
          </div>
          <div className="min-w-0 space-y-5">
            {hasNextSteps && (
              <Card as="section" aria-labelledby="next-steps-heading" className="min-w-0 space-y-3">
                <h2 id="next-steps-heading" className="text-title">
                  Next steps
                </h2>
                {hasDecision && (
                  <div className="flex flex-col items-start gap-1">
                    {c.stage === "chosen" && (
                      <div className="space-y-1 text-body-md" data-testid="chosen-summary">
                        <p>
                          {venue && chosenFor.length > 0 ? (
                            <>
                              <span className="font-semibold">Chosen for: </span>
                              {chosenFor.map((e) => e.name).join(", ")}
                            </>
                          ) : (
                            <span className="font-semibold">Chosen</span>
                          )}
                          <span className="block text-body-sm text-ink-muted">
                            Not booked yet. Record the booking once you’ve signed.
                          </span>
                        </p>
                        {canBook && !booking && !nextIs("record-booking") && (
                          <ButtonLink
                            href={`${base}/discover/${c.id}/book`}
                            variant="primary"
                            size="sm"
                            className="mt-1"
                          >
                            Record the booking
                          </ButtonLink>
                        )}
                        {venue &&
                          chosenFor
                            .filter((e) => locations.get(e.id)?.venue.id !== c.id)
                            .map((e) => (
                              <Link
                                key={e.id}
                                href={`${base}/plan/events/${e.id}`}
                                className={link}
                              >
                                Make it the place for {e.name}
                              </Link>
                            ))}
                        {choosing && venue && eventLabels.length > 1 && (
                          <TrayButton
                            label="Change events"
                            variant="outline"
                            size="sm"
                            title={`Events ${c.name} is chosen for`}
                          >
                            {chooseForm}
                          </TrayButton>
                        )}
                      </div>
                    )}
                    {venue && heldHere.length > 0 && (
                      <p className="text-body-md" data-testid="place-for">
                        <span className="font-semibold">The place for: </span>
                        {heldHere.map((e, i) => (
                          <span key={e.id}>
                            {i > 0 && ", "}
                            <Link href={`${base}/plan/events/${e.id}`} className={link}>
                              {e.name}
                            </Link>
                          </span>
                        ))}
                      </p>
                    )}
                    {bookingLink && (
                      <Link href={bookingLink.href} className={link}>
                        {bookingLink.label}
                      </Link>
                    )}
                  </div>
                )}
                {stillToAdd.length > 0 && (
                  <div
                    className={cn(
                      "space-y-1",
                      hasDecision && "border-t border-border-hairline pt-3",
                    )}
                  >
                    <h3 className="text-label-lg font-semibold text-ink-muted">Still to add</h3>
                    <ul className="space-y-0.5" data-testid="still-to-add">
                      {stillToAdd.map((m) => (
                        <li key={m.label}>
                          <Link href={m.href} className={link}>
                            {m.label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>
            )}
            {askRows && (
              <StillToAskCard
                workspaceId={access.wedding.id}
                candidateId={c.id}
                name={c.name}
                rows={askRows}
                answers={answers}
                canManage={canManage}
              />
            )}
          </div>
        </div>
      )}

      {tab === "details" && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-5">
            <Card as="section" aria-labelledby="place-heading" className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="place-heading" className="scroll-mt-20 text-title">
                  Where it is
                </h2>
                {editTray(["place"], "where it is", "Where it is")}
              </div>
              <dl className="grid gap-4 text-body-md sm:grid-cols-2">
                <Item label="Address">
                  <span data-testid="place-address">
                    {formatAddressLine(place.fields) ?? c.location ?? "Not entered yet"}
                  </span>
                  {place.admin2 && <span className="block text-body-sm">{place.admin2}</span>}
                  {place.placeId?.startsWith("geonames:") && (
                    <span className="block text-body-sm">Place data © GeoNames (CC BY 4.0)</span>
                  )}
                  {place.reviewReason && (
                    <span className="block text-body-sm font-semibold" data-testid="place-review">
                      {reviewReasonText(place.reviewReason)}
                    </span>
                  )}
                </Item>
                <Item label="Region">
                  <span data-testid="place-region">{region ? region.name : "None"}</span>
                </Item>
                {venue && (
                  <Item label="Airport travel">
                    {c.airportMinutes !== null ? `${c.airportMinutes} minutes` : "Not entered yet"}
                    {c.airportMinutes !== null &&
                      settings.planningPreferences.airportMinutes !== undefined && (
                        <span className="block text-body-sm">
                          {c.airportMinutes <= settings.planningPreferences.airportMinutes
                            ? `Within your ${settings.planningPreferences.airportMinutes}-minute limit`
                            : `Over your ${settings.planningPreferences.airportMinutes}-minute limit`}
                        </span>
                      )}
                  </Item>
                )}
              </dl>
            </Card>
            <Card as="section" aria-labelledby="price-heading" className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="price-heading" className="scroll-mt-20 text-title">
                  Price
                </h2>
                {editTray(["price"], "the price", "Price you were quoted")}
              </div>
              <div className="text-body-md">
                <p className={price ? "font-semibold" : "text-ink-muted"}>
                  {price ?? "Not entered yet"}
                </p>
                {c.pricingDisplay && (
                  <RichNoteContent value={c.pricingDisplay} className="mt-1 text-ink-muted" />
                )}
                <p className="mt-2 text-body-sm text-ink-muted">
                  What they told you, before any quote. Line-by-line costs go under{" "}
                  <Link href={quotesHref} className="font-semibold text-action-emphasis underline">
                    Quotes
                  </Link>
                  .
                </p>
              </div>
            </Card>
          </div>
          <div className="min-w-0 space-y-5">
            <Card as="section" aria-labelledby="contact-heading" className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="contact-heading" className="text-title">
                  Contact
                </h2>
                {editTray(["contact"], "contact details", "Contact")}
              </div>
              <dl className="grid gap-4 text-body-md">
                <Item label="Website">
                  {c.contactWebsite ? (
                    <a
                      href={c.contactWebsite}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="font-semibold wrap-anywhere text-action-emphasis underline underline-offset-4"
                    >
                      {displayHost(c.contactWebsite)}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  ) : (
                    "Not entered yet"
                  )}
                </Item>
                <Item label="General email">
                  {c.generalEmail ? <EmailLink email={c.generalEmail} /> : "Not entered yet"}
                </Item>
                <Item label="Contact name">{c.contactName ?? "Not entered yet"}</Item>
                <Item label="Contact email">
                  {c.contactEmail ? <EmailLink email={c.contactEmail} /> : "Not entered yet"}
                </Item>
                <Item label="Details read from">
                  {c.sourceUrl ? (
                    <a
                      href={c.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="font-semibold wrap-anywhere text-action-emphasis underline underline-offset-4"
                    >
                      {displayHost(c.sourceUrl)}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  ) : (
                    "Not entered yet"
                  )}
                  {c.sourceUrl && (
                    <span className="block text-body-sm">
                      Last checked{" "}
                      {c.sourceCheckedOn ? shortDate(c.sourceCheckedOn) : "not recorded"}
                    </span>
                  )}
                </Item>
              </dl>
            </Card>
          </div>
        </div>
      )}

      {tab === "spaces" && venue && (
        <div className="space-y-5">
          <Card
            as="section"
            aria-labelledby="guests-heading"
            className="min-w-0 space-y-4"
            data-testid="guests"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="guests-heading" className="scroll-mt-20 text-title">
                Guests
              </h2>
              {editTray(["guests"], "guest numbers", "Guests")}
            </div>
            <dl className="grid gap-4 text-body-md sm:grid-cols-3">
              <Item label="Max guests">{c.maxGuests ?? "Not entered yet"}</Item>
              <Item label="Seated capacity">{c.seatedCapacity ?? "Not entered yet"}</Item>
              <Item label="Ceremony capacity">{c.ceremonyCapacity ?? "Not entered yet"}</Item>
            </dl>
            {headcount && c.seatedCapacity !== null && (
              <p className="text-body-md text-ink-muted" data-testid="seats-headcount">
                {headcount.source === "event"
                  ? c.seatedCapacity >= headcount.count
                    ? `Seats the ${headcount.count} on the guest list for ${headcount.eventName}.`
                    : `Seats ${headcount.count - c.seatedCapacity} fewer than the ${headcount.count} on the guest list for ${headcount.eventName}.`
                  : c.seatedCapacity >= headcount.count
                    ? `Seats your ${headcount.count} guests.`
                    : `Seats ${headcount.count - c.seatedCapacity} fewer than your ${headcount.count} guests.`}
              </p>
            )}
            {venue && guestLists && <GuestListFits groups={guestLists} />}
          </Card>
          <Card
            as="section"
            aria-labelledby="spaces-heading"
            className="min-w-0 space-y-3"
            data-testid="spaces"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="spaces-heading" className="scroll-mt-20 text-title">
                Spaces
              </h2>
              {canManage && (
                <TrayButton
                  label="Add a space"
                  variant="outline"
                  size="sm"
                  openOnParam="addSpace"
                  title={`Add a space at ${c.name}`}
                  description="A room or area an event could use. Capacities are only what you were told."
                >
                  <SpaceForm workspaceId={access.wedding.id} venueId={c.id} />
                </TrayButton>
              )}
            </div>
            {spaces.length === 0 ? (
              <CollectionEmpty
                kind="none"
                variant="plain"
                title="No spaces added yet"
                help={
                  canManage
                    ? "A room or area an event could use, with the capacities you were told."
                    : "The rooms and areas an event could use will appear here."
                }
                action={
                  canManage && (
                    <ButtonLink href={`${tabHref("spaces")}&addSpace=1`} variant="outline">
                      Add the first space
                    </ButtonLink>
                  )
                }
              />
            ) : (
              <ul className="space-y-3">
                {spaces.map((sp) => (
                  <li
                    key={sp.id}
                    className="flex flex-wrap items-start justify-between gap-3 rounded-card border border-border-hairline p-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="font-semibold break-words">{sp.name}</p>
                      <p className="text-body-md text-ink-muted">
                        {[
                          sp.seatedCapacity !== null ? `Seats ${sp.seatedCapacity}` : null,
                          sp.standingCapacity !== null ? `Standing ${sp.standingCapacity}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Capacity not entered yet"}
                      </p>
                      {sp.notes && (
                        <div className="text-body-md text-ink-muted">
                          <RichNoteContent value={sp.notes} />
                        </div>
                      )}
                    </div>
                    {canManage && (
                      <TrayButton
                        label="Edit"
                        ariaLabel={`Edit ${sp.name}`}
                        variant="outline"
                        size="sm"
                        title={`Edit ${sp.name}`}
                      >
                        <SpaceForm
                          workspaceId={access.wedding.id}
                          venueId={c.id}
                          space={{ id: sp.id, version: sp.version }}
                          defaults={{
                            name: sp.name,
                            seatedCapacity: sp.seatedCapacity?.toString() ?? "",
                            standingCapacity: sp.standingCapacity?.toString() ?? "",
                            notes: sp.notes ?? "",
                          }}
                        />
                        <div className="border-t border-border-hairline pt-4">
                          <ArchiveSpaceForm
                            workspaceId={access.wedding.id}
                            spaceId={sp.id}
                            version={sp.version}
                          />
                        </div>
                      </TrayButton>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {heldHere.length > 0 && (
              <p className="text-body-md text-ink-muted" data-testid="held-here">
                Events here:{" "}
                {heldHere.map((e, i) => (
                  <span key={e.id}>
                    {i > 0 && ", "}
                    <Link href={`${base}/plan/events/${e.id}`} className={link}>
                      {e.name}
                    </Link>
                  </span>
                ))}
              </p>
            )}
          </Card>
        </div>
      )}

      {tab === "events" && !venue && (
        <Card id="events" className="scroll-mt-20">
          <WorksAt
            workspaceId={access.wedding.id}
            vendorId={c.id}
            vendorName={c.name}
            events={eventLabels}
            linkedEventIds={eventVendors.byVendor.get(c.id) ?? []}
            canManage={canManage}
            headingId="works-at-heading"
          />
        </Card>
      )}

      {tab === "availability" && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
          <Card
            as="section"
            aria-labelledby="availability-heading"
            className="min-w-0 space-y-4"
            data-testid="availability-status"
          >
            <h2 id="availability-heading" className="scroll-mt-20 text-title">
              Availability
            </h2>
            {canManage ? (
              <AvailabilitySelect
                workspaceId={access.wedding.id}
                candidateId={c.id}
                version={c.version}
                availability={c.availability}
                hint="What you were told. It shows on your list, where you can sort by it, and isn't a hold on any date."
              />
            ) : (
              <p className="text-body-md">
                <span className="sr-only">Availability: </span>
                {availabilityLabel(c.availability)}
              </p>
            )}
          </Card>
          <Card
            as="section"
            aria-labelledby="available-dates-heading"
            className="min-w-0 space-y-5"
            data-testid="available-dates"
          >
            <div className="space-y-1">
              <h2
                id="available-dates-heading"
                tabIndex={-1}
                className="scroll-mt-20 text-title outline-none"
              >
                Available dates
              </h2>
              <p className="text-body-md text-ink-muted">
                {availableDates.length === 0
                  ? `Dates ${c.name} has said it's free. Nothing is held for you.`
                  : `${availableDates.length} ${availableDates.length === 1 ? "date" : "dates"} ${c.name} has said it's free. Nothing is held for you.`}
              </p>
            </div>
            {canManage && <AvailableDatesForm workspaceId={access.wedding.id} candidateId={c.id} />}
            {availableDates.length === 0 ? (
              <CollectionEmpty
                kind="none"
                variant="plain"
                title="No available dates added yet"
                help={
                  canManage
                    ? "Add the dates they have said are free, above."
                    : "Dates the venue has said are free will appear here."
                }
              />
            ) : (
              <div className="space-y-4">
                {groupByMonth(availableDates).map((group) => (
                  <section key={group.key} aria-label={group.label} className="space-y-2">
                    <h3 className="text-label-lg font-semibold">{group.label}</h3>
                    <ul className="flex flex-wrap gap-2">
                      {group.dates.map((d) => {
                        const date = parseDateOnly(d);
                        const full = formatDateOnly(date, "en-US", { dateStyle: "full" });
                        return (
                          <li
                            key={d}
                            className="inline-flex items-center rounded-full border border-border-hairline bg-surface-muted pl-3 text-body-md"
                          >
                            <time dateTime={d}>
                              {formatDateOnly(date, "en-US", {
                                weekday: "short",
                                month: "short",
                                day: "numeric",
                              })}
                            </time>
                            {canManage ? (
                              <RemoveDateButton
                                workspaceId={access.wedding.id}
                                candidateId={c.id}
                                date={d}
                                label={full}
                              />
                            ) : (
                              <span className="pr-3" />
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "included" && (
        <IncludedTab
          workspaceId={access.wedding.id}
          candidateId={c.id}
          name={c.name}
          rows={includedRows}
          quote={priceQuote}
          quoteHref={priceQuote ? `${quotesHref}&quote=${priceQuote.id}` : null}
          quotesHref={quotesHref}
          detailsHref={`${base}/settings/event`}
          booked={c.stage === "booked"}
          currency={priceQuote?.currency ?? settings.baseCurrency}
          guestCount={settings.targetGuestCount}
          canManage={canManage}
          warnings={allIncludedWarnings}
          itemChecks={itemChecks}
          suggestions={suggestions}
          hasWebsite={website !== null}
          goodToKnow={goodToKnow}
          addFromFile={canManageFiles ? { uploadsAvailable: createAdminClient() !== null } : null}
        />
      )}

      {tab === "quotes" && (
        <section aria-labelledby="quotes-heading" className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h2 id="quotes-heading" className="scroll-mt-20 text-title">
                Quotes
              </h2>
              <p className="text-body-md text-ink-muted">
                {quotes.length === 0
                  ? `Record what ${c.name} quoted you, cost by cost.`
                  : `${quotes.length} ${quotes.length === 1 ? "quote" : "quotes"} from ${c.name}. Totals show only what's known.`}
              </p>
            </div>
            {canManage && (
              <TrayButton
                label="Add a quote"
                variant={quotes.length === 0 ? "primary" : "outline"}
                size="sm"
                title={`Add a quote from ${c.name}`}
                openOnParam="addQuote"
                description="Enter their total now, or add each cost after saving. This only records what you were told. It doesn't book anything."
              >
                <ProposalForm
                  action={createProposal}
                  acceptFiles={canManageFiles && createAdminClient() !== null}
                  quickTotal={{ currency: settings.baseCurrency }}
                  submitLabel="Save quote"
                  pendingLabel="Saving…"
                  defaults={{ title: "", receivedOn: "", validUntil: "", sourceUrl: "", notes: "" }}
                  hidden={{
                    workspaceId: access.wedding.id,
                    candidateId: c.id,
                    idempotencyKey: randomUUID(),
                  }}
                />
              </TrayButton>
            )}
          </div>
          {quotes.length === 0 || !openQuote ? (
            <CollectionEmpty
              kind="none"
              title="No quotes added yet."
              help={
                canManage
                  ? `When ${c.name} sends prices, add their total or each cost here. Anything you don’t know stays marked unknown, never zero.`
                  : `Quotes from ${c.name} will appear here once someone adds them.`
              }
              action={
                canManage && (
                  <ButtonLink href={`${tabHref("quotes")}&addQuote=1`} variant="outline">
                    Add the first quote
                  </ButtonLink>
                )
              }
            />
          ) : (
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] lg:gap-6">
              <div className={chosenQuote ? "hidden min-w-0 lg:block" : "min-w-0"}>
                <QuoteList
                  label={`Quotes from ${c.name}`}
                  quotes={quotes}
                  base={base}
                  candidateId={c.id}
                  guestCount={settings.targetGuestCount}
                  selectedId={openQuote.id}
                  preferredIds={new Set(preferred?.keys() ?? [])}
                />
              </div>
              <div className={chosenQuote ? "min-w-0" : "hidden min-w-0 lg:block"}>
                <QuoteDetail
                  key={openQuote.id}
                  workspaceId={access.wedding.id}
                  candidateId={c.id}
                  quote={openQuote}
                  guestCount={settings.targetGuestCount}
                  canManage={canManage}
                  canManageFiles={canManageFiles}
                  bookHref={
                    canBook && openQuote.status === "open"
                      ? `${base}/discover/${c.id}/book?proposal=${openQuote.id}`
                      : null
                  }
                  listHref={quotesHref}
                  preferredIn={(preferred?.get(openQuote.id) ?? []).map((p) => ({
                    title: p.title,
                    href: `${base}/discover/compare/${p.comparisonId}`,
                  }))}
                />
              </div>
            </div>
          )}
        </section>
      )}

      {tab === "scorecard" && venue && (
        <Card
          as="section"
          aria-labelledby="scorecard-heading"
          className="min-w-0 space-y-4"
          data-testid="scorecard"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="scorecard-heading" className="scroll-mt-20 text-title">
              Scorecard
            </h2>
            {canManage && (
              <TrayButton
                label={score.rated === 0 ? "Rate this venue" : "Edit ratings"}
                title={`Rate ${c.name}`}
                variant="outline"
                size="sm"
                description="Your own impressions, from 1 to 5. The weights come from your planning preferences."
              >
                <VenueScoresForm
                  workspaceId={access.wedding.id}
                  candidateId={c.id}
                  version={c.version}
                  scores={c.scores}
                  weights={weights}
                />
              </TrayButton>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
            <p className="text-figure leading-none tabular-nums">
              {score.tenths === null ? "Not scored" : formatTenths(score.tenths)}
              {score.tenths !== null && (
                <span className="font-sans text-body-md text-ink-muted"> out of 5</span>
              )}
            </p>
            <p className="text-body-md text-ink-muted">
              {shownRank
                ? `Ranked ${shownRank.rank} of ${shownRank.of} fully rated venues`
                : rank
                  ? "The only fully rated venue so far. Rate another to rank them."
                  : score.rated === 0
                    ? "Rate each category to see a weighted score and rank."
                    : `Provisional: ${score.rated} of ${score.counted} categories rated. Rate the rest to rank it.`}
            </p>
          </div>
          <ul className="divide-y divide-border-hairline">
            {SCORE_CATEGORIES.map((cat) => {
              const value = c.scores[cat.key];
              return (
                <li
                  key={cat.key}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 py-3"
                >
                  <span className="min-w-0">
                    <span className="block font-semibold">{cat.label}</span>
                    <span className="block text-body-sm text-ink-muted">
                      Counts {weights[cat.key]}% · {cat.consider}
                    </span>
                  </span>
                  <span
                    className={
                      value === null
                        ? "text-right text-body-md text-ink-muted"
                        : "text-right text-body-md font-semibold whitespace-nowrap"
                    }
                  >
                    {value === null ? "Not rated" : `${value} · ${SCORE_LABELS[value]}`}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="text-body-sm text-ink-muted">
            Weighted score = each rating × its weight, averaged over the rated categories.
            {canEditWeights && (
              <>
                {" "}
                <Link
                  href={`${base}/settings/planning-preferences?weights=1`}
                  className="font-semibold text-action-emphasis underline underline-offset-4"
                >
                  Change the weights
                </Link>
              </>
            )}
          </p>
        </Card>
      )}

      {tab === "files" && canManageFiles && (
        <Card>
          <DiscoveryFiles
            workspaceId={access.wedding.id}
            target={{ kind: "candidate", id: c.id }}
            quotes={quotes}
          />
        </Card>
      )}
      {tab === "todos" && (
        <Card id="todos" className="scroll-mt-20">
          <RelatedTasks
            access={access}
            about={about}
            name={c.name}
            group={venue ? "Venues" : "Vendors"}
            tasks={todos}
          />
        </Card>
      )}

      {tab === "notes" && (
        <div className="space-y-5">
          <Card id="notes" className="scroll-mt-20">
            <CommentsSection
              workspaceId={access.wedding.id}
              role={access.membership.role}
              kind="candidate"
              subjectId={c.id}
              title="Notes"
              noun="note"
              empty="No notes yet. Add what you learn as you go: a call, a tour, an email."
            />
          </Card>
        </div>
      )}
    </PageTemplate>
  );
}

function EmailLink({ email }: { email: string }) {
  return (
    <a
      href={`mailto:${email}`}
      className="font-semibold wrap-anywhere text-action-emphasis underline underline-offset-4"
    >
      {email}
    </a>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-label-lg font-semibold">{label}</dt>
      <dd className="wrap-anywhere text-ink-muted">{children}</dd>
    </div>
  );
}

/** The start of a long note, cut at a word with an ellipsis rather than mid-word. */
function excerpt(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
