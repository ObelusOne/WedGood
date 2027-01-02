import { randomUUID } from "node:crypto";
import { fitTargets } from "./fit-targets";
import Link from "next/link";
import type { ReactNode } from "react";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { ButtonLink } from "@/components/ui/button";
import { ActionMenu, type ActionCommand } from "@/components/ui/action-menu";
import { FilterBar, type FilterChip } from "@/components/ui/filter-bar";
import { formatMinor } from "@/domain/money/money";
import { TrayButton } from "@/components/ui/tray";
import {
  ADD_FROM_FILE_PARAM,
  ADD_FROM_FILE_TITLE,
  IntakeTray,
  ToCheckCount,
} from "@/features/intake/intake-entry";
import { loadIntakeCounts } from "@/server/intake/queries";
import { SearchSelect } from "@/components/ui/search-select";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { ViewMenu } from "@/components/ui/view-menu";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { Plus } from "lucide-react";
import { stageLabel } from "@/domain/proposals/stages";
import { isListView, parseSpacing } from "@/domain/display/view";
import { rowLabels } from "@/domain/candidates/row-label";
import { categoryLabel } from "@/domain/candidates/categories";
import { displayLocation } from "@/features/discover/format";
import { pageView, responsivePageView } from "@/server/display/view";
import { ScreenHint } from "@/components/ui/screen-hint";
import { type CandidateKind, VENDOR_CATEGORIES } from "@/domain/candidates/categories";
import { categoryOptions } from "@/domain/collections/categories";
import { unscannedDownloadsAllowed } from "@/server/supabase/admin";
import { filterCandidates, parseFilters } from "@/domain/candidates/filter";
import { MOVABLE_STAGES, PIPELINE_STAGES, isPipelineStage } from "@/domain/proposals/stages";
import { parseMajorToMinor } from "@/domain/wedding/settings";
import { CandidateRow } from "@/features/discover/candidate-row";
import { candidateColumns, candidateTableItems } from "@/features/discover/candidate-table";
import { chooseColumns } from "@/server/display/columns";
import { CollectionView } from "@/components/ui/collection-view";
import { candidateBack, candidateListQuery } from "@/domain/candidates/list-return";
import { VendorsTabs } from "@/features/vendors/vendors-tabs";
import {
  SelectionBar,
  SelectionHint,
  SelectionProvider,
  type SelectableCandidate,
} from "@/features/discover/candidate-selection";
import { parseSideBySideIds } from "@/domain/candidates/side-by-side";
import { rankVenues, weightedScore } from "@/domain/venues/scorecard";
import { CandidateForm, EMPTY_CANDIDATE_DEFAULTS } from "@/features/discover/candidate-form";
import { createCandidate } from "@/server/candidates/actions";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { venueHeadcount } from "@/domain/venues/headcount";
import { loadVenueGuestContext } from "@/server/guests/venue-headcount";
import { loadCandidates } from "@/server/candidates/queries";
import { loadWeddingSettings } from "@/server/workspace/queries";
import {
  hasPlaceFilter,
  NO_REGION_FILTER,
  matchesPlace,
  parsePlaceFilters,
  placeFacets,
  placeSearchText,
} from "@/domain/places/browse";
import { loadRegions } from "@/server/places/regions";

const EMPTY_CANDIDATE = EMPTY_CANDIDATE_DEFAULTS;

const link = "font-semibold text-action-emphasis underline underline-offset-4";
const checkbox = "flex min-h-11 items-center gap-3 text-body-md";
const groupHeading = "mb-2 text-label-lg font-semibold text-ink";

export type DiscoverPageProps = {
  params: Promise<{ w: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function CandidateDirectory({
  params,
  searchParams,
  kind,
}: DiscoverPageProps & { kind?: CandidateKind }) {
  const access = await requireWorkspace((await params).w);
  const base = `/app/${access.wedding.id}`;
  const path = `${base}/discover${kind ? `/${kind}s` : ""}`;
  const title = kind === "venue" ? "Venues" : kind === "vendor" ? "Vendors" : "Venues & vendors";
  const canManage = hasCapability(access, "vendors.manage");
  // To check and "Add from a file or message" have the same access as documents (ADR-082).
  const canAddFiles = hasCapability(access, "budget.manage");
  const [settings, saved, query, regions] = await Promise.all([
    loadWeddingSettings(access.wedding.id),
    loadCandidates(access.wedding.id),
    searchParams,
    loadRegions(access.wedding.id),
  ]);
  // A venue is checked against the guest list of the largest event held there, else the guest
  // target; members who cannot see the guest list keep the target (ADR-076).
  const guestContext =
    kind === "vendor"
      ? null
      : await loadVenueGuestContext(access.wedding.id, {
          target: settings.targetGuestCount,
          canManageGuests: hasCapability(access, "guests.manage"),
        });
  const targetsFor = (c: { id: string; kind: string }) =>
    fitTargets(
      settings,
      guestContext && c.kind === "venue"
        ? venueHeadcount({ ...guestContext, venueId: c.id })
        : null,
    );
  // Search and fit checks also see the city, state, country and region (ADR-043).
  const candidates = saved.map((c) => ({ ...c, placeText: placeSearchText(c, regions) }));
  const all = kind ? candidates.filter((candidate) => candidate.kind === kind) : candidates;
  const currency = settings.baseCurrency;
  // Rank across every saved venue, not just the ones a filter shows, so a rank means the same
  // thing on this list as on the venue's own page.
  const weights = settings.venueScoreWeights;
  const ranks = rankVenues(
    candidates.filter((c) => c.kind === "venue").map((c) => ({ id: c.id, scores: c.scores })),
    weights,
  );
  const { filters, errors } = parseFilters(query, currency, parseMajorToMinor);
  if (kind === "venue" || (filters.category === "venue" && kind === "vendor"))
    filters.category = "all";
  if (kind === "vendor") filters.minSeated = null;
  const stageParam = typeof query.stage === "string" ? query.stage : "";
  const stage = isPipelineStage(stageParam) ? stageParam : "all";
  const venueCategories = kind === "venue" ? categoryOptions(all.map((c) => c.venueCategory)) : [];
  const selectedCategory = venueCategories.find(({ key }) => key === query.venueCategory)?.key;
  // `?view=grid` was the old venue grid link; it still opens the grid.
  // Venues open as a photo grid on a phone and a list on a laptop until someone chooses a view
  // (RF-07E); everything else keeps its usual list.
  const layoutQuery = { layout: query.layout ?? (query.view === "grid" ? "grid" : undefined) };
  const {
    view: layout,
    screen,
    adaptive,
  } = kind === "venue"
    ? await responsivePageView(access.wedding.id, layoutQuery, { narrow: "grid", wide: "list" })
    : {
        view: await pageView(access.wedding.id, layoutQuery, "list"),
        screen: "wide" as const,
        adaptive: false,
      };
  const layoutParam =
    typeof query.layout === "string" && isListView(query.layout) ? query.layout : null;
  // Row spacing is for this visit only (RD-01D); grid and table have none.
  const spacing = parseSpacing(query.spacing);
  const photoPreviews = unscannedDownloadsAllowed();
  const placeFilters = parsePlaceFilters(query);
  const facets = placeFacets(all, placeFilters, regions);
  const inStage = all.filter(
    (c) =>
      (stage === "all" || c.stage === stage) &&
      (!selectedCategory || c.venueCategory?.toLowerCase() === selectedCategory) &&
      matchesPlace(c, placeFilters),
  );
  const { matches, hiddenUnknown } = filterCandidates(inStage, filters, currency);
  const filtered =
    filters.q !== "" ||
    filters.category !== "all" ||
    filters.minSeated !== null ||
    filters.maxPriceMinor !== null ||
    filters.favoritesOnly ||
    selectedCategory !== undefined ||
    stage !== "all" ||
    hasPlaceFilter(placeFilters);

  // Keep every active filter when offering to include unknowns.
  const activeQuery = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    const value = Array.isArray(v) ? v[0] : v;
    if (value !== undefined && !["addVenue", "addVendor", "picked"].includes(k))
      activeQuery.set(k, value);
  }
  const withUnknown = new URLSearchParams(activeQuery);
  withUnknown.set("unknown", "1");
  // The old `view` param is replaced by `layout` on every link from here.
  activeQuery.delete("view");
  const viewQuery = Object.fromEntries(activeQuery);
  // Record links carry this list and its query, so the record's back link returns here (RD-04A).
  const back = candidateBack(kind ? `${kind}s` : "saved", candidateListQuery(viewQuery));
  // The table sorts through the shared table (`?sort=&dir=`). Older links used `name` and `stage`
  // for the first two columns; they still sort.
  const sortParam = typeof query.sort === "string" ? query.sort : undefined;
  const sortDir = typeof query.dir === "string" ? query.dir : undefined;
  const tableQuery = {
    ...query,
    sort: sortParam === "name" ? "title" : sortParam === "stage" ? "status" : sortParam,
  };
  // The view and table sort survive filtering and Clear all.
  const keep = {
    layout: layoutParam,
    spacing: spacing === "compact" ? spacing : null,
    sort: sortParam,
    dir: sortDir,
  };
  const kept = new URLSearchParams(
    Object.entries(keep).filter((e): e is [string, string] => typeof e[1] === "string"),
  );
  const clearHref = kept.size ? `${path}?${kept}` : path;
  /** This page with the given filters taken off. */
  const without = (...keys: string[]) => {
    const next = new URLSearchParams(activeQuery);
    for (const k of keys) next.delete(k);
    return next.size ? `${path}?${next}` : path;
  };
  const facetLabel = (options: readonly { value: string; label: string }[], value: string) =>
    options.find((o) => o.value === value)?.label ?? value;
  const chips: FilterChip[] = [
    placeFilters.country && {
      key: "country",
      label: `Country: ${facetLabel(facets.countries, placeFilters.country)}`,
      href: without("country", "state", "city"),
    },
    placeFilters.subdivision && {
      key: "state",
      label: `${facets.subdivisionLabel}: ${facetLabel(facets.subdivisions, placeFilters.subdivision)}`,
      href: without("state", "city"),
    },
    placeFilters.region && {
      key: "region",
      label:
        placeFilters.region === NO_REGION_FILTER
          ? "No region"
          : `Region: ${facetLabel(facets.regions, placeFilters.region)}`,
      href: without("region"),
    },
    placeFilters.city && {
      key: "city",
      label: facetLabel(facets.cities, placeFilters.city),
      href: without("city"),
    },
    placeFilters.review && {
      key: "review",
      label: "Location needs a check",
      href: without("review"),
    },
    selectedCategory && {
      key: "venueCategory",
      label: venueCategories.find((c) => c.key === selectedCategory)?.label ?? selectedCategory,
      href: without("venueCategory"),
    },
    filters.category !== "all" && {
      key: "category",
      label:
        filters.category === "venue"
          ? "Venues"
          : (VENDOR_CATEGORIES.find((c) => c.value === filters.category)?.label ??
            filters.category),
      href: without("category"),
    },
    stage !== "all" && {
      key: "stage",
      label: `Status: ${stageLabel(stage)}`,
      href: without("stage"),
    },
    filters.minSeated !== null && {
      key: "seated",
      label: `Seats ${filters.minSeated}+`,
      href: without("seated"),
    },
    filters.maxPriceMinor !== null && {
      key: "price",
      label: `Up to ${formatMinor(filters.maxPriceMinor, currency)}`,
      href: without("price"),
    },
    filters.favoritesOnly && { key: "favorites", label: "Favorites", href: without("favorites") },
    filters.includeUnknown && {
      key: "unknown",
      label: "Including unknown price or capacity",
      href: without("unknown"),
    },
  ].filter((c): c is FilterChip => typeof c === "object" && c !== null);
  /** The list with other filters kept and the place filters replaced. */
  const anyPlaces =
    facets.countries.length > 0 || facets.regions.length > 0 || facets.needsReview > 0;
  // Side-by-side picks (Venues and Vendors pages only; "All saved" mixes the two kinds).
  // Shown from the first saved one, so the feature is visible before there's a second to pick.
  const comparable = kind !== undefined && all.length >= 1;
  const selectOptions: SelectableCandidate[] = all.map((c) => ({
    id: c.id,
    name: c.name,
    version: c.version,
    stage: c.stage,
    category: c.category,
    venueCategory: c.venueCategory,
    isFavorite: c.isFavorite,
  }));
  const shownIds = matches.map((c) => c.id);
  // Two saved "Rose Hall"s: their tick boxes and stars say which one (RD-04B).
  const labels = rowLabels(
    all.map((c) => ({
      id: c.id,
      name: c.name,
      detail: c.location
        ? displayLocation(c.location)
        : (c.venueCategory ?? (c.kind === "vendor" ? categoryLabel(c.category) : null)),
    })),
  );
  // What the no-matches state lists as applied: the search, then each removable filter.
  const criteria = [filters.q && `“${filters.q}”`, ...chips.map((chip) => chip.label)].filter(
    (c): c is string => Boolean(c),
  );
  const noun = kind ?? "record";
  const savedCount = `${all.length} saved`;
  // Bulk import is a page action (ADR-053); an empty list also offers it in its body.
  const importHref = `${base}/discover/import${kind ? `?kind=${kind}` : ""}`;
  const pageActions: ActionCommand[] =
    canManage && kind
      ? [
          { key: "import", label: "Import from a spreadsheet", href: importHref },
          {
            key: "template",
            label: "Download the import template",
            href: `${base}/discover/import/template`,
            download: true,
          },
        ]
      : [];
  // To check (ADR-082): its count in the header line and its commands in the menu, so nothing
  // new sits above the list's first rows (first-screen targets, docs/12-TESTING.md).
  const waiting = canAddFiles ? (await loadIntakeCounts(access.wedding.id)).to_check : 0;
  const intakeActions: ActionCommand[] = canAddFiles
    ? [
        {
          key: "intake",
          label: ADD_FROM_FILE_TITLE,
          href: `${path}?${ADD_FROM_FILE_PARAM}=1`,
        },
        {
          key: "to-check",
          label: waiting > 0 ? `To check (${waiting})` : "To check",
          href: `${base}/discover/to-check`,
        },
      ]
    : [];
  const menuGroups = [pageActions, intakeActions].filter((group) => group.length > 0);
  const picked = parseSideBySideIds(query.picked);
  const columns = candidateColumns(kind);
  const columnMenu = await chooseColumns(
    access.wedding.id,
    kind === "venue" ? "venues" : kind === "vendor" ? "vendors" : "discover",
    columns,
  );

  return (
    <PageTemplate
      kind={layout === "table" ? "canvas" : "list"}
      header={
        <>
          {kind && <VendorsTabs base={base} active={kind === "venue" ? "venues" : "vendors"} />}
          <PageHeader
            title={title}
            detail={
              all.length > 0 || waiting > 0 ? (
                <>
                  {all.length > 0 && savedCount}
                  {all.length > 0 && waiting > 0 && " · "}
                  <ToCheckCount workspaceId={access.wedding.id} waiting={waiting} />
                </>
              ) : undefined
            }
            inline
            action={
              canManage && (
                <>
                  {kind !== "vendor" && (
                    <TrayButton
                      label={addLabel("venue", kind === undefined)}
                      className="gap-2 px-4 sm:px-6"
                      title="Add a venue"
                      description="Paste their website and we fill in what we can. Only the name is required; add the rest on its page."
                      openOnParam="addVenue"
                    >
                      <CandidateForm
                        action={createCandidate}
                        kind="venue"
                        currency={currency}
                        defaults={EMPTY_CANDIDATE}
                        lookupWorkspaceId={access.wedding.id}
                        venueCategories={venueCategories.map(({ label }) => label)}
                        regions={regions}
                        hidden={{ workspaceId: access.wedding.id, idempotencyKey: randomUUID() }}
                        submitLabel="Save"
                        pendingLabel="Saving…"
                        quick
                      />
                    </TrayButton>
                  )}
                  {kind !== "venue" && (
                    <TrayButton
                      label={addLabel("vendor", kind === undefined)}
                      className="gap-2 px-4 sm:px-6"
                      variant={kind ? "primary" : "outline"}
                      title="Add a vendor"
                      description="Paste their website and we fill in what we can. Only the name and what they do are required."
                      openOnParam="addVendor"
                    >
                      <CandidateForm
                        action={createCandidate}
                        kind="vendor"
                        currency={currency}
                        defaults={EMPTY_CANDIDATE}
                        lookupWorkspaceId={access.wedding.id}
                        regions={regions}
                        hidden={{ workspaceId: access.wedding.id, idempotencyKey: randomUUID() }}
                        submitLabel="Save"
                        pendingLabel="Saving…"
                        quick
                      />
                    </TrayButton>
                  )}
                </>
              )
            }
            menu={
              menuGroups.length > 0 ? (
                <ActionMenu name={title} label={`${title} actions`} groups={menuGroups} />
              ) : undefined
            }
          />
        </>
      }
    >
      {canAddFiles && <IntakeTray workspaceId={access.wedding.id} />}
      {adaptive && <ScreenHint drawn={screen} />}
      {all.length > 0 && (
        <FilterBar
          action={path}
          label={`Filter saved ${kind ? `${kind}s` : "venues and vendors"}`}
          search={{
            name: "q",
            label: "Search",
            placeholder:
              kind === "venue"
                ? "Search venues by name, place or note"
                : kind === "vendor"
                  ? "Search vendors by name, place or note"
                  : "Search by name, place or note",
            defaultValue: filters.q,
          }}
          keep={keep}
          chips={chips}
          clearHref={clearHref}
          view={
            <ViewMenu
              label={
                kind === "venue" ? "Venue view" : kind === "vendor" ? "Vendor view" : "Saved view"
              }
              path={path}
              query={viewQuery}
              view={layout}
              spacing={spacing}
              columns={columnMenu}
              titleLabel={kind ? (kind === "venue" ? "Venue" : "Vendor") : "Venue or vendor"}
            />
          }
          defaultOpen={errors.minSeated !== undefined || errors.maxPrice !== undefined}
        >
          <div className="space-y-5">
            {anyPlaces && (
              <fieldset className="space-y-3" data-testid="place-filters">
                <legend className={groupHeading}>Where</legend>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <SearchSelect
                    label="Country"
                    name="country"
                    defaultValue={placeFilters.country ?? ""}
                    options={[
                      { value: "", label: "Any country" },
                      ...facets.countries.map((o) => ({
                        value: o.value,
                        label: o.label,
                        detail: String(o.count),
                      })),
                    ]}
                  />
                  <SearchSelect
                    label={facets.subdivisionLabel}
                    name="state"
                    defaultValue={placeFilters.subdivision ?? ""}
                    disabled={facets.subdivisions.length === 0}
                    options={[
                      { value: "", label: "Any" },
                      ...facets.subdivisions.map((o) => ({
                        value: o.value,
                        label: o.label,
                        detail: String(o.count),
                      })),
                    ]}
                  />
                  <SearchSelect
                    label="Region"
                    name="region"
                    defaultValue={placeFilters.region ?? ""}
                    options={[
                      { value: "", label: "Any region" },
                      ...facets.regions.map((o) => ({
                        value: o.value,
                        label: o.label,
                        detail: String(o.count),
                      })),
                    ]}
                  />
                  <SearchSelect
                    label="City or town"
                    name="city"
                    defaultValue={placeFilters.city ?? ""}
                    disabled={facets.cities.length === 0}
                    options={[
                      { value: "", label: "Any" },
                      ...facets.cities.map((o) => ({
                        value: o.value,
                        label: o.label,
                        detail: String(o.count),
                      })),
                    ]}
                  />
                </div>
                {facets.needsReview > 0 && (
                  <label className={checkbox}>
                    <input
                      type="checkbox"
                      name="review"
                      value="1"
                      defaultChecked={placeFilters.review}
                      className="size-5 accent-action-secondary"
                    />
                    Only ones whose location needs a check ({facets.needsReview})
                  </label>
                )}
              </fieldset>
            )}
            <fieldset className="space-y-3">
              <legend className={groupHeading}>Narrow down</legend>
              <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {venueCategories.length > 0 && (
                  <SelectField
                    label="Category"
                    name="venueCategory"
                    defaultValue={selectedCategory ?? ""}
                  >
                    <option value="">All categories</option>
                    {venueCategories.map(({ key, label }) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </SelectField>
                )}
                {kind !== "venue" && (
                  <SelectField
                    label="Type"
                    name="category"
                    defaultValue={filters.category === "all" ? "" : filters.category}
                  >
                    <option value="">Everything</option>
                    {!kind && <option value="venue">Venues</option>}
                    {VENDOR_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </SelectField>
                )}
                <SelectField
                  label="Status"
                  name="stage"
                  defaultValue={stage === "all" ? "" : stage}
                >
                  <option value="">Any status</option>
                  {PIPELINE_STAGES.filter(
                    (s) => MOVABLE_STAGES.includes(s.value) || s.value === "chosen",
                  ).map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </SelectField>
                {kind !== "vendor" && (
                  <TextField
                    label="Seats at least"
                    hint={kind ? undefined : "Venues only."}
                    name="seated"
                    inputMode="numeric"
                    autoComplete="off"
                    defaultValue={filters.minSeated?.toString() ?? ""}
                    error={errors.minSeated}
                  />
                )}
                <TextField
                  label={`Costs at most (${currency})`}
                  hint="Whole-event prices."
                  name="price"
                  inputMode="decimal"
                  autoComplete="off"
                  defaultValue={typeof query.price === "string" ? query.price : ""}
                  error={errors.maxPrice}
                />
              </div>
            </fieldset>
            <fieldset className="space-y-1">
              <legend className={groupHeading}>Show</legend>
              <div className="flex flex-wrap gap-x-6">
                <label className={checkbox}>
                  <input
                    type="checkbox"
                    name="favorites"
                    value="1"
                    defaultChecked={filters.favoritesOnly}
                    className="size-5 accent-action-secondary"
                  />
                  Favorites only
                </label>
                <label className={checkbox}>
                  <input
                    type="checkbox"
                    name="unknown"
                    value="1"
                    defaultChecked={filters.includeUnknown}
                    className="size-5 accent-action-secondary"
                  />
                  Also show ones where the price or capacity isn&apos;t known
                </label>
              </div>
            </fieldset>
            <p className="text-body-sm text-ink-muted">
              Fit checks use saved location, seated capacity and whole-event price.{" "}
              <Link href={`${base}/settings/planning-preferences`} className={link}>
                Planning preferences
              </Link>
              {anyPlaces && (
                <>
                  {" · "}
                  <Link href={`${base}/settings/regions`} className={link}>
                    Manage regions
                  </Link>
                </>
              )}
            </p>
          </div>
        </FilterBar>
      )}

      {all.length === 0 ? (
        <CollectionEmpty
          kind="none"
          title={
            kind === "venue"
              ? "No venues saved yet"
              : kind === "vendor"
                ? "No vendors saved yet"
                : "No venues or vendors saved yet"
          }
          help={
            canManage
              ? "Save one with a link to their website, or just a name. Everything here comes from you; we don’t list or rate businesses."
              : `Every ${noun} the people planning save will appear here. We don’t list or rate businesses.`
          }
          action={
            canManage && (
              <>
                <ButtonLink
                  href={`${path}?${kind === "vendor" ? "addVendor" : "addVenue"}=1`}
                  variant="outline"
                >
                  {kind === "vendor" ? "Save your first vendor" : "Save your first venue"}
                </ButtonLink>
                <Link href={importHref} className={`${link} inline-flex min-h-11 items-center`}>
                  Import a spreadsheet
                </Link>
              </>
            )
          }
          testId="candidate-empty"
        />
      ) : (
        <SelectionScope
          enabled={comparable}
          storageKey={`wedgood:compare:${access.wedding.id}:${kind}`}
          options={selectOptions}
          initial={picked}
        >
          <section
            aria-labelledby="results-heading"
            className="space-y-3"
            data-testid="candidate-results"
            data-view={layout}
          >
            {/* The heading's count line already says how many are saved, so the list heading is
                spoken only, unless a filter narrows the list. */}
            <div className="flex flex-wrap items-center justify-between gap-3 empty:hidden">
              <h2 id="results-heading" className={filtered ? "text-title" : "sr-only"}>
                {filtered ? "Matching" : `Saved ${kind ? `${kind}s` : "venues and vendors"}`}{" "}
                <span className="text-body-md text-ink-muted" data-testid="result-count">
                  ({matches.length})
                </span>
              </h2>
              {/* Select all is in the selection bar, which appears with the first pick (ADR-071). */}
              {comparable && kind && matches.length > 0 && (
                <div className="flex min-w-0 basis-full flex-col items-start">
                  <SelectionHint kind={kind} saved={all.length} canManage={canManage} />
                </div>
              )}
            </div>
            <div aria-live="polite" className="empty:hidden">
              {hiddenUnknown > 0 && (
                <p className="text-body-md text-ink-muted">
                  {hiddenUnknown} more {hiddenUnknown === 1 ? "has" : "have"} no price or capacity
                  to compare yet, so {hiddenUnknown === 1 ? "it isn't" : "they aren't"} shown.{" "}
                  <a href={`${path}?${withUnknown.toString()}`} className={link}>
                    Show {hiddenUnknown === 1 ? "it" : "them"} anyway
                  </a>
                </p>
              )}
            </div>
            {matches.length === 0 ? (
              <CollectionEmpty
                kind="no-matches"
                title={`No ${kind ? `${kind}s` : "venues or vendors"} match.`}
                criteria={criteria}
                clearHref={clearHref}
                testId="candidate-empty"
              />
            ) : layout === "table" ? (
              <CollectionView
                view="table"
                label={title}
                titleLabel={kind ? (kind === "venue" ? "Venue" : "Vendor") : "Venue or vendor"}
                testId="candidate-table"
                wideTitle
                sorting={{ path, query: tableQuery }}
                columns={columns}
                hiddenColumns={columnMenu.hidden}
                items={candidateTableItems({
                  candidates: matches,
                  workspaceId: access.wedding.id,
                  base,
                  currency,
                  canManage,
                  targetsFor,
                  scorecards: new Map(
                    matches.flatMap((c) =>
                      c.kind === "venue"
                        ? [
                            [
                              c.id,
                              {
                                score: weightedScore(c.scores, weights),
                                rank: ranks.get(c.id) ?? null,
                              },
                            ] as const,
                          ]
                        : [],
                    ),
                  ),
                  comparable,
                  back,
                  labels,
                })}
              />
            ) : (
              <div
                className={
                  layout === "list"
                    ? "overflow-hidden rounded-card border border-border-hairline bg-surface"
                    : undefined
                }
              >
                {layout === "list" && (
                  <div
                    aria-hidden="true"
                    className="hidden justify-between gap-x-6 border-b border-border-hairline bg-surface-sunken py-2 pr-1 pl-4 text-label-md font-semibold text-ink-muted lg:flex"
                  >
                    <span>
                      {kind ? (kind === "venue" ? "Venue" : "Vendor") : "Venue or vendor"}
                    </span>
                    <span className="mr-12 w-60">Price and capacity</span>
                  </div>
                )}
                <ul
                  className={
                    layout === "grid"
                      ? "grid gap-4 sm:grid-cols-2 2xl:grid-cols-3"
                      : "divide-y divide-border-hairline"
                  }
                >
                  {matches.map((c) => (
                    <CandidateRow
                      key={c.id}
                      candidate={c}
                      workspaceId={access.wedding.id}
                      base={base}
                      currency={currency}
                      canManage={canManage}
                      layout={layout}
                      showKind={kind === undefined}
                      comparable={comparable}
                      back={back}
                      label={labels.get(c.id)}
                      spacing={spacing}
                      short={kind === "venue"}
                      photoPreviews={photoPreviews}
                      targets={targetsFor(c)}
                      scorecard={
                        c.kind === "venue"
                          ? {
                              score: weightedScore(c.scores, weights),
                              rank: ranks.get(c.id) ?? null,
                            }
                          : undefined
                      }
                    />
                  ))}
                </ul>
              </div>
            )}
            {comparable && (
              <SelectionBar
                options={selectOptions}
                shownIds={shownIds}
                comparePath={`${path}/compare`}
                listQuery={candidateListQuery(viewQuery)}
                kind={kind ?? "venue"}
                workspaceId={access.wedding.id}
                canManage={canManage}
                venueCategories={venueCategories.map((c) => c.label)}
              />
            )}
          </section>
        </SelectionScope>
      )}
    </PageTemplate>
  );
}

/**
 * The Add button's face. On a single-kind list phones show "+ Add" so the title and the button
 * share a row at 320px; the accessible name stays "Add a venue" (the visible word starts it). All
 * saved has two, so each keeps its noun.
 */
function addLabel(noun: "venue" | "vendor", both: boolean): ReactNode {
  if (both) return `Add a ${noun}`;
  return (
    <>
      <Plus aria-hidden="true" className="size-4 sm:hidden" />
      <span>
        Add<span className="sr-only sm:not-sr-only">&nbsp;a {noun}</span>
      </span>
    </>
  );
}

/** Adds the selection (compare and bulk edits) only on the Venues and Vendors pages. */
function SelectionScope({
  enabled,
  children,
  ...props
}: {
  enabled: boolean;
  storageKey: string;
  options: SelectableCandidate[];
  initial: string[];
  children: ReactNode;
}) {
  return enabled ? <SelectionProvider {...props}>{children}</SelectionProvider> : children;
}
