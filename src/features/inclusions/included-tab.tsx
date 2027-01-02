import { CircleAlert, Globe } from "lucide-react";
import Link from "next/link";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { TrayButton } from "@/components/ui/tray";
import {
  isCovering,
  summarizeExtras,
  type IncludedRow,
  type NeedPrice,
  type QuoteForInclusions,
} from "@/domain/inclusions/inclusions";
import { inclusionStatusLabel, type InclusionStatus } from "@/domain/inclusions/needs";
import { formatMinor } from "@/domain/money/money";
import { normalizeProposal } from "@/domain/proposals/normalize";
import { minorToMajorInput } from "@/domain/wedding/settings";
import type { ItemCheck, ItemSuggestion } from "@/domain/inclusions/shortfall";
import type { GoodToKnowItem } from "@/domain/inclusions/good-to-know";
import { AddFromFileForm } from "@/features/intake/add-from-file-form";
import { FileSourceNote, GoodToKnowSection } from "./good-to-know-section";
import { FindingActions, ItemForm, NeedForm, ReadWebsiteForm } from "./inclusion-forms";

const TONES: Record<InclusionStatus, BadgeTone> = {
  included: "confirmed",
  extra: "pending",
  must_use: "info",
  not_offered: "neutral",
};

const link = "font-semibold text-action-emphasis underline underline-offset-4";

function priceText(price: NeedPrice, currency: string): string {
  if (price.state === "known") return formatMinor(price.amountMinor, currency);
  if (price.state === "partial") return `At least ${formatMinor(price.amountMinor, currency)}`;
  return "Price unknown";
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Extras as one figure: known money, plus how many prices are still unknown (never zero). */
function extrasText(e: { knownMinor: number; unknown: number }, currency: string): string {
  if (e.unknown === 0) return formatMinor(e.knownMinor, currency);
  if (e.knownMinor === 0) return `${plural(e.unknown, "price", "prices")} unknown`;
  return `${formatMinor(e.knownMinor, currency)} known · ${e.unknown} unknown`;
}

/** Where a need came from, tucked away once it is confirmed: a small link that opens the quote. */
function WebsiteSource({ evidence }: { evidence: string }) {
  return (
    <details className="group min-w-0 open:basis-full">
      <summary className="-my-2 inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-body-sm text-ink-muted underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden">
        <Globe aria-hidden="true" className="size-4 shrink-0" />
        From their website
      </summary>
      <blockquote className="mt-1 border-l-2 border-border-hairline pl-3 text-body-sm text-ink-muted">
        “{evidence}”
      </blockquote>
    </details>
  );
}

/**
 * The What's included tab of a venue or vendor (VEN-2): each need it covers, what it costs extra,
 * and the items inside it. Prices come from the record's quote and are edited here or on the quote.
 */
export function IncludedTab({
  workspaceId,
  candidateId,
  name,
  rows,
  quote,
  quoteHref,
  quotesHref,
  detailsHref,
  booked,
  currency,
  guestCount,
  canManage,
  warnings,
  itemChecks,
  suggestions,
  hasWebsite,
  goodToKnow,
  addFromFile,
}: {
  workspaceId: string;
  candidateId: string;
  name: string;
  rows: readonly IncludedRow[];
  quote: QuoteForInclusions | null;
  /** The quote on the Quotes tab, or null when there is none yet. */
  quoteHref: string | null;
  /** The Quotes tab, to add a quote when there is none. */
  quotesHref: string;
  /** Wedding details, where the guest count is set. */
  detailsHref: string;
  booked: boolean;
  currency: string;
  guestCount: number | null;
  canManage: boolean;
  /** Plain sentences about this record's coverage clashing with another's, or a shortfall. */
  warnings: readonly string[];
  /** Items set against the plan (tables against the seating plan, chairs against guests). */
  itemChecks: readonly ItemCheck[];
  /** Items worth noting now that a seating plan exists. */
  suggestions: readonly ItemSuggestion[];
  /** The record has a website to read. */
  hasWebsite: boolean;
  /** Rules and limits that aren't about who provides a need (ADR-082 amendment). */
  goodToKnow: readonly GoodToKnowItem[];
  /** The member may add files (documents access): "Add from a file" beside the website reader. */
  addFromFile: { uploadsAvailable: boolean } | null;
}) {
  // Website findings wait in their own short list until the couple keeps or removes them.
  const toCheck = rows.filter((r) => r.status !== null && r.unconfirmed);
  const set = rows.filter((r) => r.status !== null && !r.unconfirmed);
  const unset = rows.filter((r) => r.status === null);
  const covered = set.filter((r) => isCovering(r.status)).length;
  const extras = summarizeExtras(rows);
  const totals =
    quote && quote.lines.length > 0 ? normalizeProposal(quote.lines, guestCount) : null;
  // An extra cost with no line on the quote yet is a cost the quote total doesn't hold.
  const unpricedExtras = rows.filter((r) => r.price !== null && r.pricedLines === 0).length;
  const quoteUnknown = (totals?.unknownRequiredCount ?? 0) + unpricedExtras;
  const needsGuestCount =
    guestCount === null && rows.some((r) => r.status !== null && r.price?.state === "unknown");

  const needForm = (row: IncludedRow) => (
    <NeedForm
      workspaceId={workspaceId}
      candidateId={candidateId}
      need={row.need.key}
      needLabel={row.need.label}
      version={row.version}
      status={row.status}
      quantity={row.quantity}
      note={row.note}
      currency={currency}
      price={
        row.priceDefaults
          ? {
              mode: row.priceDefaults.mode,
              amount: minorToMajorInput(row.priceDefaults.amountMinor, currency),
              quantity: row.priceDefaults.quantity?.toString() ?? "",
            }
          : null
      }
      hasPricedLine={row.pricedLines > 0}
      quoteVersion={quote?.version ?? null}
      quoteHref={quoteHref}
      unconfirmed={row.unconfirmed}
      evidence={row.evidence}
    />
  );

  return (
    <div className="space-y-5" data-testid="whats-included">
      {warnings.length > 0 && (
        <Card as="section" aria-labelledby="included-warnings" className="min-w-0 space-y-3">
          <h2 id="included-warnings" className="text-title">
            Worth a check
          </h2>
          <ul className="space-y-2">
            {warnings.map((w) => (
              <li key={w} className="flex items-start gap-2 text-body-md">
                <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-ink-muted" />
                <span className="min-w-0">{w}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card as="section" aria-labelledby="included-heading" className="min-w-0 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1 basis-64 space-y-1">
            <h2 id="included-heading" tabIndex={-1} className="scroll-mt-20 text-title">
              What&apos;s included
            </h2>
            {/* Coverage (offered or confirmed) is the same for every need, so it is said once here. */}
            <p className="text-body-md text-ink-muted" data-testid="included-summary">
              {set.length === 0 && toCheck.length === 0
                ? "Mark what they cover, so you know what you still need. Extra-cost prices go on their quote, so each price is counted once."
                : covered === 0
                  ? "Nothing confirmed as covered yet."
                  : `Covers ${plural(covered, "need", "needs")}, ${booked ? "confirmed by your booking" : "offered, not booked yet"}.`}
            </p>
          </div>
          {(canManage && hasWebsite) || (canManage && addFromFile) ? (
            <div className="flex min-w-0 flex-wrap items-start gap-3 sm:max-w-md">
              {canManage && addFromFile && (
                <TrayButton
                  label="Add from a file"
                  ariaLabel={`Add from a file for ${name}`}
                  title="Add from a file or message"
                  description={`A brochure, menu or quote from ${name}. You check what it says, then come back here.`}
                  variant="outline"
                  size="sm"
                  confirmDiscard
                >
                  <AddFromFileForm
                    workspaceId={workspaceId}
                    fixedRecord={{ id: candidateId, name }}
                    uploadsAvailable={addFromFile.uploadsAvailable}
                    reviewFrom="included"
                  />
                </TrayButton>
              )}
              {canManage && hasWebsite && (
                <div className="min-w-0 sm:max-w-80">
                  <ReadWebsiteForm workspaceId={workspaceId} candidateId={candidateId} />
                </div>
              )}
            </div>
          ) : null}
        </div>

        {(quote !== null || extras.count > 0) && (
          <dl
            className="grid gap-x-6 gap-y-4 rounded-card border border-border-hairline p-4 sm:grid-cols-2"
            data-testid="included-costs"
          >
            <div className="min-w-0 space-y-0.5">
              <dt className="text-body-sm text-ink-muted">Their quote</dt>
              {quote === null ? (
                <dd className="text-body-md">
                  None yet.{" "}
                  <Link href={quotesHref} className={link}>
                    Add a quote
                  </Link>
                </dd>
              ) : totals === null ? (
                <dd className="text-body-md">
                  No costs on it yet.{" "}
                  {quoteHref && (
                    <Link href={quoteHref} className={link}>
                      Open the quote
                    </Link>
                  )}
                </dd>
              ) : (
                <>
                  <dd className="text-body-lg font-semibold">
                    {formatMinor(totals.requiredKnownMinor, currency)}{" "}
                    <span className="text-body-sm font-normal text-ink-muted">
                      {totals.complete && quoteUnknown === 0
                        ? "known total"
                        : quoteUnknown > 0
                          ? `known so far · ${quoteUnknown} unknown`
                          : "known so far"}
                    </span>
                  </dd>
                  {quoteHref && (
                    <dd className="text-body-sm">
                      <Link href={quoteHref} className={link}>
                        See the quote
                      </Link>
                    </dd>
                  )}
                </>
              )}
            </div>
            {extras.count > 0 && (
              <div className="min-w-0 space-y-0.5">
                <dt className="text-body-sm text-ink-muted">Extra costs</dt>
                <dd
                  className={
                    extras.knownMinor === 0
                      ? "text-body-md text-ink-muted"
                      : "text-body-lg font-semibold"
                  }
                >
                  {extrasText(extras, currency)}
                </dd>
                <dd className="text-body-sm text-ink-muted">
                  Across {plural(extras.count, "need", "needs")}
                </dd>
              </div>
            )}
          </dl>
        )}

        {toCheck.length > 0 && (
          <section
            aria-labelledby="to-check-heading"
            className="space-y-2 rounded-card border border-border-hairline bg-surface-muted p-4"
            data-testid="to-check"
          >
            <div className="space-y-0.5">
              <h3 id="to-check-heading" tabIndex={-1} className="text-label-lg font-semibold">
                To check from their website ({toCheck.length})
              </h3>
              <p className="text-body-sm text-ink-muted">
                Read automatically, so it can be wrong. Keep what&apos;s right and remove the rest.
              </p>
            </div>
            <ul className="divide-y divide-border-hairline">
              {toCheck.map((row) => (
                <li
                  key={row.need.key}
                  className="space-y-2 py-3 last:pb-0"
                  data-testid={`need-${row.need.key}`}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h4 className="text-body-md font-semibold">{row.need.label}</h4>
                    {row.status && (
                      <Badge tone={TONES[row.status]}>{inclusionStatusLabel(row.status)}</Badge>
                    )}
                  </div>
                  {row.evidence && (
                    <blockquote className="border-l-2 border-border-control pl-3 text-body-sm">
                      <span className="sr-only">Their website says: </span>“{row.evidence}”
                    </blockquote>
                  )}
                  {canManage && row.status && (
                    <FindingActions
                      workspaceId={workspaceId}
                      candidateId={candidateId}
                      need={row.need.key}
                      needLabel={row.need.label}
                      version={row.version}
                      status={row.status}
                      quantity={row.quantity}
                      note={row.note}
                      canRemove={row.items.length === 0}
                      changeTitle={`${row.need.label} at ${name}`}
                      changeForm={needForm(row)}
                    />
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {set.length > 0 && (
          <ul className="divide-y divide-border-hairline border-y border-border-hairline">
            {set.map((row) => {
              const rowSuggestions = suggestions.filter((x) => x.need === row.need.key);
              // Items are countable things (tables, chairs…): offer them where the need has some.
              const canAddItem =
                canManage &&
                row.from === "record" &&
                (row.need.items.length > 0 || row.items.length > 0);
              return (
                <li
                  key={row.need.key}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 py-4"
                  data-testid={`need-${row.need.key}`}
                >
                  <div className="min-w-0 space-y-2">
                    <div className="space-y-1.5">
                      <h3 className="text-label-lg font-semibold">{row.need.label}</h3>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        {row.status && (
                          <Badge tone={TONES[row.status]}>{inclusionStatusLabel(row.status)}</Badge>
                        )}
                        {row.price && (
                          <span
                            className={
                              row.price.state === "unknown"
                                ? "text-body-md text-ink-muted"
                                : "text-body-md font-semibold"
                            }
                          >
                            <span className="sr-only">
                              {row.status === "must_use" ? "Price: " : "Extra cost: "}
                            </span>
                            {priceText(row.price, currency)}
                          </span>
                        )}
                        {row.sourceKind === "file" ? (
                          <FileSourceNote title={row.fileTitle} evidence={row.evidence} />
                        ) : (
                          row.evidence && <WebsiteSource evidence={row.evidence} />
                        )}
                      </div>
                    </div>
                    {(row.quantity !== null || row.note || row.quoteLines.length > 0) && (
                      <dl className="space-y-0.5 text-body-sm text-ink-muted">
                        {row.quantity !== null && (
                          <div className="flex flex-wrap gap-x-1.5">
                            <dt>Quantity:</dt>
                            <dd className="text-ink">{row.quantity.toLocaleString("en-US")}</dd>
                          </div>
                        )}
                        {row.note && (
                          <div>
                            <dt className="sr-only">Note:</dt>
                            <dd>{row.note}</dd>
                          </div>
                        )}
                        {row.quoteLines.length > 0 && (
                          <div className="flex flex-wrap gap-x-1.5">
                            <dt>On the quote:</dt>
                            <dd>
                              {quoteHref ? (
                                <Link href={quoteHref} className={link}>
                                  {row.quoteLines.map((l) => l.description).join(", ")}
                                </Link>
                              ) : (
                                row.quoteLines.map((l) => l.description).join(", ")
                              )}
                            </dd>
                          </div>
                        )}
                      </dl>
                    )}
                    {row.from === "quote" && (
                      <p className="text-body-sm text-ink-muted">
                        Read from the quote{canManage ? ". Edit to save it for this record." : "."}
                      </p>
                    )}
                    {(row.items.length > 0 || rowSuggestions.length > 0 || canAddItem) && (
                      <div className="space-y-2">
                        {row.items.length > 0 && (
                          <ul aria-label={`${row.need.label} items`} className="space-y-1">
                            {row.items.map((item) => (
                              <li
                                key={item.id}
                                className="flex flex-wrap items-center justify-between gap-x-3 rounded-control bg-surface-muted px-3 py-1.5 text-body-md"
                              >
                                <span className="min-w-0">
                                  <span className="font-semibold">{item.label}</span>
                                  {item.quantity !== null && (
                                    <span> × {item.quantity.toLocaleString("en-US")}</span>
                                  )}
                                  {item.note && (
                                    <span className="text-ink-muted"> · {item.note}</span>
                                  )}
                                  {(() => {
                                    const check = itemChecks.find((x) => x.itemId === item.id);
                                    if (!check) return null;
                                    return check.short > 0 ? (
                                      <span className="block text-body-sm">
                                        <Badge tone="danger">{check.short} short</Badge>{" "}
                                        {check.basisText}.
                                      </span>
                                    ) : (
                                      <span className="block text-body-sm text-ink-muted">
                                        Enough: {check.basisText.charAt(0).toLowerCase()}
                                        {check.basisText.slice(1)}.
                                      </span>
                                    );
                                  })()}
                                </span>
                                {canManage && (
                                  <TrayButton
                                    label="Edit"
                                    ariaLabel={`Edit ${item.label}`}
                                    title={`${item.label} at ${name}`}
                                    triggerStyle="link"
                                  >
                                    <ItemForm
                                      workspaceId={workspaceId}
                                      candidateId={candidateId}
                                      need={row.need.key}
                                      version={row.version}
                                      suggestions={[]}
                                      item={item}
                                    />
                                  </TrayButton>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                        {rowSuggestions.map((x) => (
                          <p
                            key={x.itemKey}
                            className="flex flex-wrap items-center gap-x-2 text-body-sm"
                            data-testid={`suggest-${x.itemKey}`}
                          >
                            <span className="text-ink-muted">
                              {x.basisText}. How many {x.label.toLowerCase()} come with it?
                            </span>
                            {canManage && (
                              <TrayButton
                                label={`Add ${x.label.toLowerCase()}`}
                                ariaLabel={`Add ${x.label.toLowerCase()} to ${row.need.label}`}
                                title={`Add an item to ${row.need.label}`}
                                triggerStyle="link"
                              >
                                <ItemForm
                                  workspaceId={workspaceId}
                                  candidateId={candidateId}
                                  need={row.need.key}
                                  version={row.version}
                                  suggestions={[]}
                                  defaultLabel={x.label}
                                />
                              </TrayButton>
                            )}
                          </p>
                        ))}
                        {canAddItem && (
                          <TrayButton
                            label="+ Add an item"
                            // Keeps the 44px target without a blank band under the row.
                            className="-my-2"
                            ariaLabel={`Add an item to ${row.need.label}`}
                            title={`Add an item to ${row.need.label}`}
                            description="For example how many tables or chairs come with it."
                            triggerStyle="link"
                          >
                            <ItemForm
                              workspaceId={workspaceId}
                              candidateId={candidateId}
                              need={row.need.key}
                              version={row.version}
                              suggestions={row.need.items
                                .map((i) => i.label)
                                .filter((l) => !row.items.some((x) => x.label === l))}
                            />
                          </TrayButton>
                        )}
                      </div>
                    )}
                  </div>
                  {canManage && (
                    <TrayButton
                      label="Edit"
                      ariaLabel={`Edit ${row.need.label}`}
                      title={`${row.need.label} at ${name}`}
                      variant="outline"
                      size="sm"
                    >
                      {needForm(row)}
                    </TrayButton>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {needsGuestCount && (
          <p className="text-body-sm text-ink-muted">
            Per-guest prices need a guest count.{" "}
            <Link href={detailsHref} className={link}>
              Set it in wedding details
            </Link>
          </p>
        )}
      </Card>

      <GoodToKnowSection
        workspaceId={workspaceId}
        candidateId={candidateId}
        name={name}
        items={goodToKnow}
        canManage={canManage}
      />

      {unset.length > 0 && (
        <Card as="section" aria-labelledby="unset-heading" className="min-w-0 space-y-3">
          <div className="space-y-1">
            <h2 id="unset-heading" className="text-title">
              Not set yet
            </h2>
            <p className="text-body-md text-ink-muted">
              {canManage
                ? "Set the ones you know. Leave the rest until you've asked."
                : "Nothing has been noted for these yet."}
            </p>
          </div>
          <ul className="divide-y divide-border-hairline">
            {unset.map((row) => (
              <li
                key={row.need.key}
                className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2"
                data-testid={`need-${row.need.key}`}
              >
                <span className="min-w-0">
                  <span className="block text-body-md font-semibold">{row.need.label}</span>
                  <span className="block text-body-sm text-ink-muted">{row.need.hint}</span>
                </span>
                {canManage && (
                  <TrayButton
                    label="Set"
                    ariaLabel={`Set ${row.need.label}`}
                    title={`${row.need.label} at ${name}`}
                    variant="outline"
                    size="sm"
                  >
                    {needForm(row)}
                  </TrayButton>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
