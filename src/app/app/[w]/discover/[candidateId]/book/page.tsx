import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { BreadcrumbTrail } from "@/components/shell/breadcrumb-trail";
import { NavRecord } from "@/components/shell/nav-record";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { todayInZone } from "@/domain/dates/date-only";
import {
  bookingCategoryChoices,
  budgetCategoryFor,
  defaultBookingCategory,
} from "@/domain/ledger/booking-cost";
import {
  contractBookingPrefill,
  contractFlagText,
  contractTerms,
} from "@/domain/intake/contract-receipt";
import { formatMinor } from "@/domain/money/money";
import { normalizeProposal } from "@/domain/proposals/normalize";
import { minorToMajorInput } from "@/domain/wedding/settings";
import { BookingForm } from "@/features/ledger/booking-form";
import { HandoverNotes } from "@/features/intake/handover-notes";
import { freeCosts } from "@/features/ledger/view";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadBudget } from "@/server/budget/queries";
import { loadCandidate } from "@/server/candidates/queries";
import { loadReadingHandover } from "@/server/intake/queries";
import { bookCommitment } from "@/server/ledger/actions";
import { loadLedger } from "@/server/ledger/queries";
import { loadProposalsForCandidate } from "@/server/proposals/queries";
import { createUserClient } from "@/server/supabase/server";
import { loadWeddingSettings } from "@/server/workspace/queries";

export const metadata: Metadata = { title: "Record a booking" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const link = "font-semibold text-action-emphasis underline underline-offset-4";

export default async function BookPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string; candidateId: string }>;
  searchParams: Promise<{ proposal?: string; document?: string; reading?: string }>;
}) {
  const { w, candidateId } = await params;
  const { proposal, document, reading } = await searchParams;
  const access = await requireWorkspace(w);
  if (!UUID.test(candidateId)) notFound();
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  const [candidate, settings, quotes, budget, ledger, file] = await Promise.all([
    loadCandidate(wid, candidateId),
    loadWeddingSettings(wid),
    loadProposalsForCandidate(wid, candidateId),
    loadBudget(wid),
    loadLedger(wid),
    document && UUID.test(document) && hasCapability(access, "budget.manage")
      ? loadLinkedFile(wid, document, candidateId)
      : Promise.resolve(null),
  ]);
  if (!candidate) notFound();
  // A contract's reading, handed over by its review (INTAKE-7): only a ready reading of this file.
  const handover =
    file && reading && UUID.test(reading) ? await loadReadingHandover(wid, reading, file.id) : null;
  const back = `${base}/discover/${candidate.id}`;
  const currency = settings.baseCurrency;
  const crumbs = (
    <>
      <NavRecord item={candidate.kind === "venue" ? "discover/venues" : "discover/vendors"} />
      <BreadcrumbTrail
        basePath={base}
        crumbs={[
          { path: "", label: "Home" },
          { path: "vendors", label: "Vendors" },
          { path: `discover/${candidate.id}`, label: candidate.name },
          { path: `discover/${candidate.id}/book`, label: "Record a booking" },
        ]}
      />
    </>
  );

  if (!hasCapability(access, "budget.manage") || !hasCapability(access, "vendors.manage")) {
    return (
      <PageTemplate
        kind="reading"
        header={
          <>
            {crumbs}
            <PageHeader title="Record a booking" />
          </>
        }
      >
        <p className="text-body-md text-ink-muted">
          You can view this, but only the workspace owner or partner can record a booking.
        </p>
        <Link href={back} className={link}>
          Back to {candidate.name}
        </Link>
      </PageTemplate>
    );
  }
  const existing = ledger.commitments.find(
    (c) => c.candidateId === candidate.id && c.status === "active",
  );
  if (candidate.stage === "booked" || existing) {
    return (
      <PageTemplate
        kind="reading"
        header={
          <>
            {crumbs}
            <PageHeader title="Already booked" />
          </>
        }
      >
        <p className="text-body-md text-ink-muted">
          {candidate.name} is already recorded as booked. To change the amount or schedule, amend
          the booking.
        </p>
        {existing && (
          <Link href={`${base}/plan/budget/bookings/${existing.id}`} className={link}>
            Open the booking
          </Link>
        )}
      </PageTemplate>
    );
  }
  if (candidate.stage === "declined" || candidate.stage === "cancelled") {
    return (
      <PageTemplate
        kind="reading"
        header={
          <>
            {crumbs}
            <PageHeader title="Can’t book yet" />
          </>
        }
      >
        <p className="text-body-md text-ink-muted">
          {candidate.stage === "cancelled"
            ? `A booking with ${candidate.name} was cancelled, so it can't be booked again from here.`
            : `${candidate.name} is marked as passed. Move it back to Considering first if you want to book it.`}
        </p>
        <Link href={back} className={link}>
          Back to {candidate.name}
        </Link>
      </PageTemplate>
    );
  }

  const openQuotes = quotes.filter((q) => q.status === "open");
  const selected = openQuotes.find((q) => q.id === proposal);
  const norm = selected ? normalizeProposal(selected.lines, settings.targetGuestCount) : null;
  const sameCurrency = selected?.currency === currency;
  const prefillAmount = norm?.complete === true && sameCurrency ? norm.requiredKnownMinor : null;
  // Without a quote, a whole-event price saved on the record starts the total, so it isn't typed
  // twice. It is what they told you, not the contract, so the note asks for a check. A per-guest
  // price or one in another currency is not a contract total and never fills the field.
  const terms = handover ? contractTerms(handover.answer, handover.evidence, currency) : null;
  // The contract fills the total and the schedule while no quote is chosen. It never fills money
  // paid, the date signed or the confirmation.
  const fromContract = terms && !selected ? contractBookingPrefill(terms, currency) : null;
  const savedPrice =
    !selected &&
    fromContract?.defaults.amount === undefined &&
    candidate.priceMinor !== null &&
    candidate.priceBasis === "total" &&
    candidate.priceCurrency === currency
      ? candidate.priceMinor
      : null;
  const priceNote = savedPrice !== null && (
    <p className="text-body-md" data-testid="saved-price-note">
      The total starts at {formatMinor(savedPrice, currency)}, the whole-event price you saved for{" "}
      {candidate.name}. Check it against your contract.
    </p>
  );
  const costs = freeCosts(budget.items, budget.categories, ledger, undefined, {
    includePaid: true,
  });
  const kindKey = candidate.kind === "venue" ? "venue" : candidate.category;
  const suggested = budgetCategoryFor(kindKey);
  const matchingCategory = budget.categories.find(
    (c) => c.name.toLocaleLowerCase() === suggested.toLocaleLowerCase(),
  );
  const matching = matchingCategory
    ? costs.find((c) => c.categoryId === matchingCategory.id)
    : undefined;
  const today = todayInZone(settings.timezone);

  const quotePicker = openQuotes.length > 0 && (
    <div className="space-y-3 rounded-card border border-border-hairline bg-surface p-4">
      <form method="get" className="flex items-end gap-3">
        {file && <input type="hidden" name="document" value={file.id} />}
        {handover && <input type="hidden" name="reading" value={handover.runId} />}
        <div className="min-w-0 grow sm:max-w-md">
          <SelectField
            key={selected?.id ?? "none"}
            label="Which quote did you agree to?"
            name="proposal"
            defaultValue={selected?.id ?? ""}
          >
            <option value="">No quote, I&apos;ll enter the total</option>
            {openQuotes.map((q) => (
              <option key={q.id} value={q.id}>
                {q.title}
              </option>
            ))}
          </SelectField>
        </div>
        <Button type="submit" variant="outline" className="shrink-0">
          Use this
        </Button>
      </form>
      <p className="text-body-sm text-ink-muted">
        Changing the quote starts this form again with its figures.
      </p>
      {selected && norm && (
        <p className="text-body-md" data-testid="quote-note">
          {!sameCurrency
            ? `This quote is in ${selected.currency}, so enter the total from your contract in ${currency}.`
            : prefillAmount !== null
              ? `Every required cost in it has a figure, so the total below starts at ${formatMinor(prefillAmount, currency)}. Check it against your contract.`
              : `Known so far: ${formatMinor(norm.requiredKnownMinor, currency)}, plus ${norm.unknownRequiredCount} ${norm.unknownRequiredCount === 1 ? "cost" : "costs"} without a figure. Enter the total from your contract.`}
        </p>
      )}
    </div>
  );

  // From a contract's review (INTAKE-3): the file is already kept with this record.
  const fileNote = file && !handover && (
    <p className="text-body-md" data-testid="booking-file-note">
      Your file “{file.title}” is kept with {candidate.name}.{" "}
      <a href={`${base}/plan/documents/${file.id}/download`} download className={link}>
        Open it
      </a>{" "}
      to copy the total and payment dates. Nothing is booked until you confirm below.
    </p>
  );

  const contractNote = file && handover && terms && (
    <HandoverNotes
      testId="contract-handover"
      heading="From your contract"
      fileTitle={file.title}
      fileHref={`${base}/plan/documents/${file.id}/download`}
      filled={selected ? [] : (fromContract?.filled ?? [])}
      flags={[
        ...(selected
          ? ["A quote is chosen, so its figures are used. Check them against the contract."]
          : []),
        ...terms.flags.map((f) => contractFlagText(f, currency)),
        ...(terms.deposit
          ? [
              "The deposit is in the schedule as money due. Enter the date it was due, usually the day you signed. If you've paid it, record it under “Paid anything already?” too.",
            ]
          : []),
      ]}
      signature={terms.signature}
      cancellation={
        terms.cancellationTerms
          ? { text: terms.cancellationTerms.value, source: terms.cancellationTerms.source }
          : null
      }
      partLabels={handover.partLabels}
    />
  );

  return (
    <PageTemplate
      kind="list"
      header={
        <>
          {crumbs}
          <PageHeader
            title={`Record your booking with ${candidate.name}`}
            detail="Use this once you’ve signed or explicitly agreed. Choosing a quote doesn’t book anything; this step does."
          />
        </>
      }
    >
      <BookingForm
        // A different quote starts a fresh form with its own figures.
        key={`${selected?.id ?? "none"}:${handover?.runId ?? ""}`}
        action={bookCommitment}
        workspaceId={wid}
        currency={currency}
        costs={costs}
        defaults={{
          title: selected ? `${candidate.name} · ${selected.title}` : candidate.name,
          amount:
            prefillAmount !== null
              ? minorToMajorInput(prefillAmount, currency)
              : savedPrice !== null
                ? minorToMajorInput(savedPrice, currency)
                : "",
          allocItem0: matching?.id ?? "",
          ...fromContract?.defaults,
        }}
        hidden={{
          candidateId: candidate.id,
          version: candidate.version,
          proposalId: selected?.id ?? "",
        }}
        submitLabel="Record booking"
        pendingLabel="Recording…"
        confirmLabel={`I've signed or explicitly agreed to this with ${candidate.name}.`}
        cancelHref={back}
        newCost={{
          defaultName: candidate.name,
          defaultCategory: defaultBookingCategory(budget.categories, suggested),
          categories: bookingCategoryChoices(budget.categories, suggested),
          defaultMode: matching ? "existing" : "new",
        }}
        depositToday={today}
        review={{
          today,
          quoteMinor: prefillAmount,
          lead:
            quotePicker || priceNote || fileNote || contractNote ? (
              <>
                {contractNote}
                {fileNote}
                {quotePicker}
                {priceNote}
              </>
            ) : undefined,
        }}
      />
    </PageTemplate>
  );
}

/** A file the booking page mentions: only one already linked to this record (RLS checks access). */
async function loadLinkedFile(
  workspaceId: string,
  documentId: string,
  candidateId: string,
): Promise<{ id: string; title: string } | null> {
  const supabase = await createUserClient();
  const { data } = await supabase
    .from("document_links")
    .select("documents(id, title, archived_at)")
    .eq("wedding_id", workspaceId)
    .eq("document_id", documentId)
    .eq("candidate_id", candidateId)
    .limit(1)
    .maybeSingle();
  const doc = Array.isArray(data?.documents) ? data.documents[0] : data?.documents;
  return doc && doc.archived_at === null ? { id: doc.id, title: doc.title } : null;
}
