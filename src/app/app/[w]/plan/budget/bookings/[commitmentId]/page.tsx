import { RichNoteContent } from "@/components/ui/rich-note-content";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TrayButton } from "@/components/ui/tray";
import { buildTeam } from "@/domain/candidates/team";
import { ALLOWED_MIME_TYPES } from "@/domain/documents/validate";
import { nextSteps, type NextStep } from "@/domain/ledger/next-steps";
import { bookingHeader, type BookingCommand } from "@/domain/ledger/booking-header";
import { cancellationOutcome, voidBlocker } from "@/domain/ledger/cancellation";
import type { PaymentTarget } from "@/domain/ledger/payment-impact";
import { minorToMajorInput } from "@/domain/wedding/settings";
import {
  CancelBookingForm,
  CancellationOwedForm,
  RestoreCostForm,
  VoidBookingForm,
} from "@/features/ledger/close-forms";
import { AttachExistingDocumentForm, UploadForm } from "@/features/documents/document-forms";
import { formatDateOnly, isDateOnly, todayInZone } from "@/domain/dates/date-only";
import { invoiceWarning } from "@/domain/ledger/invoices";
import { scheduleWarning } from "@/domain/ledger/schedule";
import {
  receiptDetails,
  receiptFlagText,
  receiptPaymentPrefill,
} from "@/domain/intake/contract-receipt";
import { formatMinor } from "@/domain/money/money";
import {
  InvoiceForm,
  PaymentForm,
  VoidInvoiceForm,
  VoidPaymentForm,
} from "@/features/ledger/ledger-forms";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { BookingRecorded } from "@/features/ledger/booking-recorded";
import { BookingActions, type BookingAction } from "@/features/ledger/booking-actions";
import { viewCommitment } from "@/features/ledger/view";
import { cn } from "@/lib/cn";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadBudget, loadRemovedBookingCosts } from "@/server/budget/queries";
import { loadCandidate, loadCandidates } from "@/server/candidates/queries";
import { loadEventLocations } from "@/server/events/location";
import { loadCoverage } from "@/server/inclusions/queries";
import { loadDocuments } from "@/server/documents/queries";
import { HandoverNotes } from "@/features/intake/handover-notes";
import { loadReadingHandover } from "@/server/intake/queries";
import { loadEventVendorData } from "@/server/events/vendors";
import { loadEventLabels } from "@/server/timeline/queries";
import { WorksAt } from "@/features/events/works-at";
import { loadLedger } from "@/server/ledger/queries";
import { createAdminClient, unscannedDownloadsAllowed } from "@/server/supabase/admin";
import { loadWeddingSettings } from "@/server/workspace/queries";

export const metadata: Metadata = { title: "Booking" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const link = "font-semibold text-action-emphasis underline underline-offset-4";
const dateText = (v: string) => (isDateOnly(v) ? formatDateOnly(v) : v);

const INVOICE_STATUS = {
  paid: { label: "Paid", tone: "confirmed" },
  overdue: { label: "Past due", tone: "pending" },
  partly_paid: { label: "Partly paid", tone: "neutral" },
  unpaid: { label: "Not paid yet", tone: "neutral" },
  void: { label: "Entered by mistake", tone: "neutral" },
} as const;

const STATUS_LABEL = {
  overdue: "Past due",
  covered: "Covered",
  partly_covered: "Partly covered",
  upcoming: "Upcoming",
} as const;

export default async function BookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string; commitmentId: string }>;
  searchParams: Promise<{ document?: string; reading?: string }>;
}) {
  const { w, commitmentId } = await params;
  const { document: documentParam, reading } = await searchParams;
  const access = await requireWorkspace(w);
  if (!UUID.test(commitmentId)) notFound();
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  const canEdit = hasCapability(access, "budget.manage");
  const [settings, budget, ledger] = await Promise.all([
    loadWeddingSettings(wid),
    loadBudget(wid),
    loadLedger(wid),
  ]);
  const commitment = ledger.commitments.find((c) => c.id === commitmentId);
  if (!commitment) notFound();
  const cur = settings.baseCurrency;
  const money = (n: number) => formatMinor(n, cur);
  const today = todayInZone(settings.timezone);
  const v = viewCommitment(ledger, commitment, today);
  // Documents attached to this booking or to its payments (owners and partners only, via RLS).
  const paymentIds = new Set(
    ledger.payments.filter((p) => p.commitmentId === commitment.id).map((p) => p.id),
  );
  const docData = canEdit ? await loadDocuments(wid) : { documents: [], links: [] };
  const attachedDocs = docData.documents.filter(
    (d) =>
      !d.archived &&
      docData.links.some(
        (l) =>
          l.documentId === d.id &&
          ((l.targetType === "commitment" && l.targetId === commitment.id) ||
            (l.targetType === "payment" && paymentIds.has(l.targetId))),
      ),
  );
  const candidate = commitment.candidateId
    ? await loadCandidate(wid, commitment.candidateId)
    : null;
  // A receipt's reading, handed over by its review (INTAKE-7): only for a file kept with this
  // booking or its vendor, only a ready reading of that file, and only while the booking is active.
  const receiptFile =
    canEdit &&
    commitment.status === "active" &&
    documentParam &&
    UUID.test(documentParam) &&
    reading &&
    UUID.test(reading)
      ? docData.documents.find(
          (d) =>
            d.id === documentParam &&
            !d.archived &&
            docData.links.some(
              (l) =>
                l.documentId === d.id &&
                ((l.targetType === "commitment" && l.targetId === commitment.id) ||
                  (l.targetType === "candidate" && l.targetId === commitment.candidateId)),
            ),
        )
      : undefined;
  const receiptHandover =
    receiptFile && reading ? await loadReadingHandover(wid, reading, receiptFile.id) : null;
  const receipt = receiptHandover
    ? receiptDetails(receiptHandover.answer, receiptHandover.evidence, cur, {
        today,
        owedMinor: v.outstandingMinor,
      })
    : null;
  const fromReceipt = receipt ? receiptPaymentPrefill(receipt, cur) : null;
  // Which events this vendor works at. The link is on the vendor, so an amendment keeps it.
  const isActive = commitment.status === "active";
  const isCancelled = commitment.status === "cancelled";
  const isVoided = commitment.status === "voided";
  const kind = candidate?.kind ?? null;
  // Every member can read events, locations and saved records; the steps only show to editors.
  const showNext = canEdit && isActive;
  const [eventLabels, eventVendors, locations, candidates] = await Promise.all([
    candidate ? loadEventLabels(wid) : Promise.resolve([]),
    kind === "vendor" ? loadEventVendorData(wid) : Promise.resolve(null),
    kind === "venue" && showNext ? loadEventLocations(wid) : Promise.resolve(null),
    showNext ? loadCandidates(wid) : Promise.resolve([]),
  ]);
  // Costs this booking added that were removed with its cancellation: each can be brought back.
  const removedCosts = isCancelled
    ? await loadRemovedBookingCosts(
        wid,
        ledger.allocations
          .filter((a) => a.commitmentId === commitment.id)
          .map((a) => a.budgetItemId),
      )
    : [];
  const createdCosts = v.allocations
    .map((a) => budget.items.find((i) => i.id === a.budgetItemId))
    .filter((i): i is NonNullable<typeof i> => i !== undefined && i.origin === "booking")
    .map((i) => ({ id: i.id, name: i.name }));
  const itemName = (id: string) => budget.items.find((i) => i.id === id)?.name ?? "A removed cost";

  // History: this booking's earlier versions, newest first, and what replaced it (if anything).
  const byId = new Map(ledger.commitments.map((c) => [c.id, c]));
  const earlier: typeof ledger.commitments = [];
  for (let c = byId.get(commitment.supersedesId ?? ""); c; c = byId.get(c.supersedesId ?? "")) {
    earlier.push(c);
    if (earlier.length > 50) break;
  }
  const replacedBy = ledger.commitments.find((c) => c.supersedesId === commitment.id);
  const warn = scheduleWarning(v.schedule.state, v.schedule.unscheduledMinor, money);
  const invoiceWarn = invoiceWarning(v.ladder, money);
  const liveInvoices = v.invoices.filter((i) => i.status !== "void");
  const invoiceLabel = (i: (typeof v.invoices)[number]) =>
    `${i.number ? `No. ${i.number}` : "Invoice"} · ${money(i.amountMinor)}${
      i.dueOn ? ` · due ${dateText(i.dueOn)}` : ""
    }${i.unpaidMinor < i.amountMinor ? ` · ${money(i.unpaidMinor)} to pay` : ""}`;
  const invoiceOf = new Map(v.invoices.map((i) => [i.id, i]));
  const nextDue = v.schedule.rows.find((r) => r.status !== "covered");
  const cancelled = isCancelled
    ? cancellationOutcome({
        contractMinor: commitment.amountMinor,
        paidMinor: v.netPaidMinor,
        owedMinor: commitment.cancelOwedMinor,
      })
    : null;

  const canUpload = canEdit && createAdminClient() !== null;
  const hasContract = docData.documents.some(
    (d) =>
      !d.archived &&
      d.kind === "contract" &&
      docData.links.some(
        (l) =>
          l.documentId === d.id &&
          ((l.targetType === "commitment" && l.targetId === commitment.id) ||
            (candidate !== null && l.targetType === "candidate" && l.targetId === candidate.id)),
      ),
  );
  const team =
    showNext && candidates.length > 0
      ? buildTeam(candidates, (await loadCoverage(wid, candidates)).coverage)
      : null;
  const firstOpen = team?.open[0] ?? null;
  const steps: NextStep[] = showNext
    ? nextSteps({
        vendorName: candidate?.name ?? commitment.title,
        kind,
        hasLivePayment: v.payments.some((p) => !p.voided),
        hasContract,
        canKeepFiles: canUpload,
        events: eventLabels.map((e) => ({
          id: e.id,
          name: e.name,
          venueId: locations?.get(e.id)?.venue.id ?? null,
        })),
        venueId: kind === "venue" ? (candidate?.id ?? null) : null,
        vendorEventCount: candidate ? (eventVendors?.byVendor.get(candidate.id)?.length ?? 0) : 0,
        nextOpen: firstOpen
          ? { label: firstOpen.label, kind: firstOpen.kind, category: firstOpen.category }
          : null,
      })
    : [];
  const availableDocs = docData.documents.filter(
    (d) => !d.archived && !attachedDocs.some((a) => a.id === d.id),
  );

  // What a payment or refund would change, reviewed in its tray before it is recorded (RD-06C).
  const paymentTarget: PaymentTarget | undefined = isActive
    ? { status: "active", contractMinor: commitment.amountMinor, netPaidMinor: v.netPaidMinor }
    : isCancelled
      ? {
          status: "cancelled",
          contractMinor: commitment.amountMinor,
          netPaidMinor: v.netPaidMinor,
          owedMinor: commitment.cancelOwedMinor,
        }
      : undefined;
  const paymentForm = (
    <PaymentForm
      impact={paymentTarget}
      workspaceId={wid}
      commitmentId={commitment.id}
      invoices={
        isActive
          ? liveInvoices
              .filter((i) => i.status !== "paid")
              .map((i) => ({ id: i.id, label: invoiceLabel(i) }))
          : []
      }
      currency={cur}
      today={today}
      idPrefix={`pay-${commitment.id}`}
      defaults={fromReceipt?.defaults}
      lead={
        receiptFile &&
        receiptHandover &&
        receipt && (
          <HandoverNotes
            testId="receipt-handover"
            heading="From your receipt"
            fileTitle={receiptFile.title}
            fileHref={`${base}/plan/documents/${receiptFile.id}/download`}
            filled={fromReceipt?.filled ?? []}
            flags={receipt.flags.map((f) => receiptFlagText(f, cur))}
            partLabels={receiptHandover.partLabels}
          />
        )
      }
    />
  );
  const uploadForm = (
    <UploadForm
      workspaceId={wid}
      fixedLink={`commitment:${commitment.id}`}
      defaultKind="contract"
      accept={ALLOWED_MIME_TYPES.join(",")}
    />
  );
  const stepAction = (step: NextStep) => {
    switch (step.key) {
      case "deposit":
        return (
          <TrayButton
            label="Record the deposit"
            title="Record a payment or refund"
            variant="outline"
            size="sm"
          >
            {paymentForm}
          </TrayButton>
        );
      case "contract":
        return (
          <TrayButton
            label="Upload the contract"
            title="Upload the contract"
            variant="outline"
            size="sm"
          >
            {uploadForm}
          </TrayButton>
        );
      case "place":
        return (
          <ButtonLink href={`${base}/plan/events/${step.eventId}`} variant="outline" size="sm">
            Open the event
          </ButtonLink>
        );
      case "add-events":
        return (
          <ButtonLink href={`${base}/plan/events`} variant="outline" size="sm">
            Add events
          </ButtonLink>
        );
      case "works-at":
        return (
          <ButtonLink href="#works-at" variant="outline" size="sm">
            Choose events
          </ButtonLink>
        );
      case "next-kind":
        return (
          <ButtonLink
            href={
              step.kind === "venue"
                ? `${base}/discover/venues`
                : step.category
                  ? `${base}/discover/vendors?category=${step.category}`
                  : `${base}/discover/vendors`
            }
            variant="outline"
            size="sm"
          >
            See options
          </ButtonLink>
        );
    }
  };

  const header = bookingHeader({
    status: commitment.status,
    canEdit,
    contractMinor: commitment.amountMinor,
    netPaidMinor: v.netPaidMinor,
    overdueMinor: isActive ? v.schedule.overdueMinor : 0,
    cancellation: cancelled,
    hasReplacement: replacedBy !== undefined,
    format: money,
  });
  const vendorName = candidate?.name ?? commitment.title;
  const ids = { workspaceId: wid, commitmentId: commitment.id, version: commitment.version };
  const closedOn = commitment.closedAt
    ? new Date(commitment.closedAt).toLocaleDateString("en-US", {
        dateStyle: "long",
        timeZone: settings.timezone,
      })
    : null;
  const scheduleRow = (r: (typeof v.schedule.rows)[number]) => (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
      <span className="text-body-md">
        {r.label ? `${r.label} · ` : ""}
        {dateText(r.dueOn)}
      </span>
      <span className="font-semibold tabular-nums">{money(r.amountMinor)}</span>
    </div>
  );

  // What a cancellation leaves on record, beside the one place to confirm the final amount.
  const review =
    isCancelled && cancelled ? (
      <div className="space-y-5">
        <dl className="divide-y divide-border-hairline">
          <ReviewRow label="What you agreed">
            {money(commitment.amountMinor)}
            {commitment.signedOn && ` · signed ${dateText(commitment.signedOn)}`}
          </ReviewRow>
          <ReviewRow label="Cancelled">
            {closedOn ?? "Date not recorded"}
            {commitment.closeReason && ` · ${commitment.closeReason}`}
          </ReviewRow>
          <ReviewRow label="Paid so far">{money(v.netPaidMinor)}</ReviewRow>
          <ReviewRow label="Final amount">
            {cancelled.known ? money(cancelled.keptMinor) : "Not confirmed"}
          </ReviewRow>
          <ReviewRow label="Contract and files">
            {attachedDocs.length === 0
              ? "None kept here"
              : attachedDocs.map((d) => d.title).join(", ")}
          </ReviewRow>
        </dl>
        {v.schedule.rows.length > 0 && (
          <div className="space-y-2">
            <p className="text-label-lg font-semibold">Payment schedule as recorded</p>
            <ul className="divide-y divide-border-hairline">
              {v.schedule.rows.map((r) => (
                <li key={r.id} className="py-2">
                  {scheduleRow(r)}
                </li>
              ))}
            </ul>
            <p className="text-body-sm text-ink-muted">None of it is due now.</p>
          </div>
        )}
        <CancellationOwedForm
          ids={ids}
          currency={cur}
          current={
            commitment.cancelOwedMinor === null
              ? ""
              : minorToMajorInput(commitment.cancelOwedMinor, cur)
          }
        />
      </div>
    ) : null;

  const command = (cmd: BookingCommand): BookingAction | null => {
    switch (cmd) {
      case "pay":
        return {
          key: cmd,
          label: "Record a payment",
          // A receipt's review opens this on arrival (INTAKE-3).
          tray: {
            title: "Record a payment or refund",
            content: paymentForm,
            openOnParam: "recordPayment",
          },
        };
      case "refund":
        return {
          key: cmd,
          label: "Record a refund",
          tray: {
            title: "Record a refund",
            content: (
              <PaymentForm
                workspaceId={wid}
                commitmentId={commitment.id}
                currency={cur}
                today={today}
                idPrefix={`refund-${commitment.id}`}
                defaultKind="refund"
                impact={paymentTarget}
              />
            ),
          },
        };
      case "invoice":
        return {
          key: cmd,
          label: "Add an invoice",
          tray: {
            title: "Add an invoice",
            content: (
              <InvoiceForm
                workspaceId={wid}
                commitmentId={commitment.id}
                currency={cur}
                idPrefix={`inv-${commitment.id}`}
              />
            ),
          },
        };
      case "review-cancellation":
        return review
          ? {
              key: cmd,
              label: "Review cancellation",
              tray: {
                title: "Review cancellation",
                description:
                  "What you agreed and paid, and the final amount once the vendor confirms it.",
                content: review,
              },
            }
          : null;
      case "amend":
        return {
          key: cmd,
          label: "Amend this booking",
          href: `${base}/plan/budget/bookings/${commitment.id}/amend`,
        };
      case "cancel":
        return {
          key: cmd,
          label: "Cancel this booking",
          tone: "danger",
          tray: {
            title: `Cancel the booking with ${vendorName}`,
            description:
              "For a booking that was called off. Your payments and what you still owe stay in your budget.",
            content: (
              <CancelBookingForm
                ids={ids}
                currency={cur}
                vendorName={vendorName}
                contractMinor={commitment.amountMinor}
                paidMinor={v.netPaidMinor}
                scheduledUnpaidMinor={v.schedule.rows.reduce(
                  (sum, r) => sum + (r.amountMinor - r.coveredMinor),
                  0,
                )}
                createdCosts={createdCosts}
                otherCostCount={v.allocations.length - createdCosts.length}
                placedEvents={
                  kind === "venue" && candidate
                    ? eventLabels
                        .filter((e) => locations?.get(e.id)?.venue.id === candidate.id)
                        .map((e) => e.name)
                    : []
                }
              />
            ),
          },
        };
      case "void":
        return {
          key: cmd,
          label: "Entered by mistake",
          tone: "danger",
          tray: {
            title: "Entered by mistake",
            description:
              "Only for a booking that was never real. It stops counting everywhere; its history is kept.",
            content: (
              <VoidBookingForm
                ids={ids}
                blocker={voidBlocker({
                  livePayments: v.payments.filter((p) => !p.voided).length,
                  liveInvoices: liveInvoices.length,
                })}
              />
            ),
          },
        };
      case "current":
        return replacedBy
          ? {
              key: cmd,
              label: "See the current booking",
              href: `${base}/plan/budget/bookings/${replacedBy.id}`,
            }
          : null;
    }
  };
  const primary = header.next ? command(header.next) : null;
  const menuGroups = header.menu.map((group) =>
    group.map(command).filter((a): a is BookingAction => a !== null),
  );
  const livePayments = v.payments.filter((p) => !p.voided).length;
  const showSchedule = (isActive || isCancelled) && v.schedule.rows.length + (warn ? 1 : 0) > 0;
  const hasHistory = earlier.length > 0 || replacedBy !== undefined;

  return (
    <PageTemplate
      kind="reading"
      header={
        <PageHeader
          testId="booking-header"
          title={commitment.title}
          detail={
            (candidate || commitment.signedOn) && (
              <p className="flex flex-wrap items-center gap-x-2">
                {candidate && (
                  <Link
                    href={`${base}/discover/${candidate.id}`}
                    className={`${link} inline-flex min-h-11 items-center`}
                  >
                    {candidate.name === commitment.title ? "Open their page" : candidate.name}
                  </Link>
                )}
                {candidate && commitment.signedOn && <span aria-hidden="true">·</span>}
                {commitment.signedOn && <span>Signed {dateText(commitment.signedOn)}</span>}
              </p>
            )
          }
          meta={
            <ul className="flex flex-wrap gap-2" aria-label="Status" data-testid="booking-status">
              <li>
                <Badge tone={header.status.tone}>{header.status.label}</Badge>
              </li>
              {header.alerts.map((a) => (
                <li key={a.key} data-testid={`alert-${a.key}`}>
                  <Badge tone={a.tone} sentence>
                    {a.text}
                  </Badge>
                </li>
              ))}
            </ul>
          }
          action={<BookingActions name={commitment.title} primary={primary} groups={menuGroups} />}
        />
      }
    >
      <BookingRecorded commitmentId={commitment.id} />
      {isActive && (
        <Card as="section" aria-labelledby="standing" className="space-y-4">
          <h2 id="standing" className="sr-only">
            Next payment, contract, paid and still to pay
          </h2>
          <p className="text-body-md" data-testid="next-payment">
            {nextDue ? (
              <>
                <span className="font-semibold">Next payment: </span>
                <span className="tabular-nums">
                  {money(nextDue.amountMinor - nextDue.coveredMinor)}
                </span>{" "}
                due {dateText(nextDue.dueOn)}
                {nextDue.label && ` · ${nextDue.label}`}
                {nextDue.status === "overdue" && (
                  <>
                    {" "}
                    <Badge tone="pending">Past due</Badge>
                  </>
                )}
              </>
            ) : v.schedule.state === "none" ? (
              "No due dates recorded yet."
            ) : (
              "Every due date is covered."
            )}
          </p>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border-hairline pt-4 sm:grid-cols-3">
            <Figure
              label="Contract"
              value={money(v.ladder.contractMinor)}
              note="What you committed to."
            />
            <Figure
              label="Paid so far"
              value={money(v.netPaidMinor)}
              note="Payments minus refunds."
            />
            <Figure
              label="Still to pay"
              value={money(v.outstandingMinor)}
              note="Contract minus paid."
            />
          </dl>
          {v.overpaidMinor > 0 && (
            <p role="status" className="text-body-md">
              <Badge tone="pending">Overpaid</Badge> You&apos;ve paid {money(v.overpaidMinor)} more
              than this booking. Check for a credit or a refund due.
            </p>
          )}
          {invoiceWarn && (
            <p role="status" className="text-body-md">
              <Badge tone="pending">Check</Badge> {invoiceWarn}
            </p>
          )}
        </Card>
      )}

      {commitment.status === "superseded" && (
        <Card className="space-y-4" data-testid="booking-closed">
          <p className="text-body-md">
            This is an earlier version. It no longer counts toward your budget; its payments and
            invoices moved to the current version.
          </p>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
            <Figure
              label="This version's total"
              value={money(commitment.amountMinor)}
              note="Before the amendment."
            />
          </dl>
        </Card>
      )}

      {isVoided && (
        <Card className="space-y-1" data-testid="booking-closed">
          <p className="text-body-md">
            Marked as entered by mistake{closedOn && ` on ${closedOn}`}. It doesn&apos;t count
            anywhere; its history is kept.
          </p>
          {commitment.closeReason && (
            <p className="text-body-sm text-ink-muted">{commitment.closeReason}</p>
          )}
        </Card>
      )}

      {isCancelled && cancelled && (
        <Card
          as="section"
          aria-labelledby="left"
          className="space-y-4"
          data-testid="booking-closed"
        >
          <h2 id="left" className="sr-only">
            What the cancellation leaves
          </h2>
          {!cancelled.known && (
            <p className="text-body-md">
              <strong>Cancellation amount not confirmed.</strong> We&apos;re keeping{" "}
              {money(cancelled.unconfirmedMinor)} in your forecast until you know the final amount.
            </p>
          )}
          <dl
            className={cn(
              "grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-4",
              !cancelled.known && "border-t border-border-hairline pt-4",
            )}
          >
            <Figure
              label="Contract"
              value={money(commitment.amountMinor)}
              note="Before cancelling."
            />
            {cancelled.known ? (
              <Figure
                label="Still owed or kept"
                value={money(cancelled.keptMinor)}
                note="Non-refundable amounts and fees."
              />
            ) : (
              <Figure
                label="Held in your forecast"
                value={money(cancelled.unconfirmedMinor)}
                note="The whole contract."
              />
            )}
            <Figure
              label="Paid so far"
              value={money(v.netPaidMinor)}
              note="Payments minus refunds."
            />
            {!cancelled.known ? (
              <Figure label="Still to pay" value="Not confirmed" note="Nothing is due yet." />
            ) : cancelled.expectedBackMinor > 0 ? (
              <Figure
                label="Expected back"
                value={money(cancelled.expectedBackMinor)}
                note="Record it as a refund when it arrives."
              />
            ) : (
              <Figure
                label="Still to pay"
                value={money(cancelled.stillToPayMinor)}
                note="Owed minus paid."
              />
            )}
          </dl>
          <p className="text-body-sm text-ink-muted">
            Cancelled{closedOn && ` on ${closedOn}`}.
            {commitment.closeReason ? ` ${commitment.closeReason}` : ""}
          </p>
          {removedCosts.length > 0 && (
            <div
              className="space-y-2 border-t border-border-hairline pt-4"
              data-testid="removed-costs"
            >
              <h3 className="text-label-lg font-semibold">Costs removed with this booking</h3>
              <p className="text-body-sm text-ink-muted">
                {canEdit
                  ? "Bring one back to plan a replacement. It counts in your forecast again as a planned cost."
                  : "They no longer count in your budget."}
              </p>
              <ul className="divide-y divide-border-hairline">
                {removedCosts.map((c) => (
                  <li
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"
                  >
                    <span className="min-w-0 wrap-anywhere">{c.name}</span>
                    {canEdit && (
                      <RestoreCostForm
                        workspaceId={wid}
                        commitmentId={commitment.id}
                        itemId={c.id}
                        name={c.name}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}

      {steps.length > 0 && (
        <section aria-labelledby="whats-next" className="space-y-2" data-testid="whats-next">
          <h2 id="whats-next" className="text-title">
            What&apos;s next
          </h2>
          <ul className="divide-y divide-border-hairline">
            {steps.map((step) => (
              <li
                key={step.key === "place" ? `place-${step.eventId}` : step.key}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
              >
                <span className="min-w-0 space-y-0.5">
                  <span className="block font-semibold">{step.title}</span>
                  <span className="block text-body-sm text-ink-muted">{step.detail}</span>
                </span>
                {stepAction(step)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {showSchedule && (
        <Section id="schedule" title="Payment schedule" count={v.schedule.rows.length}>
          {isActive && warn && (
            <p role="status" className="text-body-md">
              <Badge tone="pending">Check</Badge> {warn}
            </p>
          )}
          {v.schedule.rows.length > 0 && (
            <Card>
              <ul className="divide-y divide-border-hairline">
                {v.schedule.rows.map((r) => (
                  <li key={r.id} className="space-y-1 py-3">
                    {scheduleRow(r)}
                    {isActive && (
                      <p className="flex flex-wrap items-center gap-2 text-body-sm text-ink-muted">
                        <Badge
                          tone={
                            r.status === "covered"
                              ? "confirmed"
                              : r.status === "overdue"
                                ? "pending"
                                : "neutral"
                          }
                        >
                          {STATUS_LABEL[r.status]}
                        </Badge>
                        {r.coveredMinor > 0 &&
                          r.status !== "covered" &&
                          `${money(r.coveredMinor)} covered so far`}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <p className="text-body-sm text-ink-muted">
            {isActive
              ? "A schedule is a plan. Payments you record are matched to it oldest due date first."
              : "As recorded before cancelling. None of it is due now."}
          </p>
        </Section>
      )}

      <Section
        id="payments"
        title="Payments and refunds"
        count={v.payments.length}
        summary={livePayments > 0 ? `${money(v.netPaidMinor)} net paid` : undefined}
      >
        {v.payments.length === 0 ? (
          <p className="text-body-md text-ink-muted">Nothing recorded yet.</p>
        ) : (
          <Card>
            <ul className="divide-y divide-border-hairline">
              {v.payments.map((p) => (
                <li key={p.id} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <span
                      className={
                        p.voided ? "text-body-md text-ink-muted line-through" : "text-body-md"
                      }
                    >
                      {dateText(p.paidOn)} · {p.kind === "refund" ? "Refund" : "Payment"}
                    </span>
                    <span className="font-semibold tabular-nums">
                      {p.kind === "refund" ? "−" : ""}
                      {money(p.amountMinor)}
                    </span>
                  </div>
                  <p className="text-body-sm text-ink-muted">
                    {[
                      p.method,
                      p.externalRef && `Ref ${p.externalRef}`,
                      p.invoiceId && invoiceOf.get(p.invoiceId)
                        ? `For ${invoiceOf.get(p.invoiceId)?.number ? `invoice ${invoiceOf.get(p.invoiceId)?.number}` : "an invoice"}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || (p.note ? "" : "No details")}
                  </p>
                  {p.note && (
                    <RichNoteContent value={p.note} className="text-body-sm text-ink-muted" />
                  )}
                  {p.voided && (
                    <p className="text-body-sm">
                      <Badge tone="neutral">Entered by mistake</Badge> {p.voidReason}
                    </p>
                  )}
                  {canEdit && isActive && !p.voided && (
                    <details>
                      <summary className="min-h-11 cursor-pointer py-2 text-label-lg font-semibold text-action-emphasis">
                        Entered by mistake?
                      </summary>
                      <div className="mt-3">
                        <VoidPaymentForm workspaceId={wid} paymentId={p.id} />
                      </div>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </Section>

      {(isActive || v.invoices.length > 0) && (
        <Section id="invoices" title="Invoices" count={v.invoices.length}>
          {v.invoices.length === 0 ? (
            <p className="text-body-md text-ink-muted">
              No invoices recorded. When the vendor sends one, add it to see what is asked for and
              what is still unpaid.
            </p>
          ) : (
            <>
              <dl className="flex flex-wrap items-baseline gap-x-2 text-body-md">
                <dt className="text-ink-muted">Invoiced</dt>
                <dd className="font-semibold tabular-nums">{money(v.ladder.invoicedMinor)}</dd>
                <dd className="text-ink-muted">
                  {money(v.ladder.invoicedUnpaidMinor)} of it not paid yet.
                </dd>
              </dl>
              <Card>
                <ul className="divide-y divide-border-hairline">
                  {v.invoices.map((i) => {
                    const st = INVOICE_STATUS[i.status];
                    return (
                      <li key={i.id} className="space-y-2 py-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                          <span
                            className={
                              i.voided ? "text-body-md text-ink-muted line-through" : "text-body-md"
                            }
                          >
                            {i.number ? `Invoice ${i.number}` : "Invoice"}
                          </span>
                          <span className="font-semibold tabular-nums">{money(i.amountMinor)}</span>
                        </div>
                        <p className="flex flex-wrap items-center gap-2 text-body-sm text-ink-muted">
                          <Badge tone={st.tone}>{st.label}</Badge>
                          {i.issuedOn && <span>Issued {dateText(i.issuedOn)}</span>}
                          {i.dueOn && <span>Due {dateText(i.dueOn)}</span>}
                          {!i.voided && i.paidMinor > 0 && (
                            <span>
                              {money(i.paidMinor)} paid
                              {i.unpaidMinor > 0 && `, ${money(i.unpaidMinor)} to go`}
                            </span>
                          )}
                          {!i.voided && i.overpaidMinor > 0 && (
                            <span>{money(i.overpaidMinor)} more than the invoice</span>
                          )}
                        </p>
                        {i.note && (
                          <RichNoteContent value={i.note} className="text-body-sm text-ink-muted" />
                        )}
                        {i.voided && <p className="text-body-sm">{i.voidReason}</p>}
                        {canEdit && isActive && !i.voided && (
                          <details>
                            <summary className="min-h-11 cursor-pointer py-2 text-label-lg font-semibold text-action-emphasis">
                              Entered by mistake?
                            </summary>
                            <div className="mt-3">
                              <VoidInvoiceForm workspaceId={wid} invoiceId={i.id} />
                            </div>
                          </details>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </>
          )}
          {v.ladder.paidWithoutInvoiceMinor > 0 && liveInvoices.length > 0 && (
            <p className="text-body-sm text-ink-muted">
              {money(v.ladder.paidWithoutInvoiceMinor)} of what you&apos;ve paid isn&apos;t linked
              to an invoice.
            </p>
          )}
        </Section>
      )}

      {isActive && (
        <Section id="covers" title="What it covers in your budget">
          <Card>
            <ul className="divide-y divide-border-hairline">
              {v.allocations.map((a) => (
                <li
                  key={a.budgetItemId}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 py-2"
                >
                  <span>{itemName(a.budgetItemId)}</span>
                  <span className="font-semibold tabular-nums">{money(a.amountMinor)}</span>
                </li>
              ))}
            </ul>
          </Card>
          <p className="text-body-sm text-ink-muted">
            These costs count once, as this booking, in your budget forecast.
          </p>
        </Section>
      )}

      {kind === "vendor" && candidate && eventVendors && (
        <WorksAt
          workspaceId={wid}
          vendorId={candidate.id}
          vendorName={candidate.name}
          events={eventLabels}
          linkedEventIds={eventVendors.byVendor.get(candidate.id) ?? []}
          canManage={hasCapability(access, "vendors.manage")}
          headingId="works-at"
        />
      )}

      {canEdit && (
        <Section
          id="documents"
          title="Documents"
          count={attachedDocs.length}
          actions={
            isActive && (canUpload || availableDocs.length > 0) ? (
              <div className="flex flex-wrap gap-2">
                {canUpload && (
                  <TrayButton
                    label="Upload a file"
                    title="Upload a file"
                    variant="outline"
                    size="sm"
                  >
                    {uploadForm}
                  </TrayButton>
                )}
                {availableDocs.length > 0 && (
                  <TrayButton
                    label="Attach existing file"
                    title="Attach existing file"
                    variant="outline"
                    size="sm"
                  >
                    <AttachExistingDocumentForm
                      workspaceId={wid}
                      target={`commitment:${commitment.id}`}
                      documents={availableDocs}
                    />
                  </TrayButton>
                )}
              </div>
            ) : null
          }
        >
          {attachedDocs.length === 0 ? (
            <p className="text-body-md text-ink-muted">No contract or receipts attached yet.</p>
          ) : (
            <Card>
              <ul className="divide-y divide-border-hairline">
                {attachedDocs.map((d) => (
                  <li key={d.id} className="py-2">
                    {d.scanStatus === "clean" || unscannedDownloadsAllowed() ? (
                      <a
                        href={`${base}/plan/documents/${d.id}/download`}
                        className={`${link} inline-flex min-h-11 items-center`}
                        download
                      >
                        {d.title}
                      </a>
                    ) : (
                      <span>{d.title} · Download pending a malware scan</span>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </Section>
      )}

      {hasHistory && (
        <Section id="history" title="History">
          <Card className="space-y-4">
            {replacedBy && (
              <p className="text-body-md">
                Replaced by an amendment:{" "}
                <Link href={`${base}/plan/budget/bookings/${replacedBy.id}`} className={link}>
                  {replacedBy.title}, {money(replacedBy.amountMinor)}
                </Link>
              </p>
            )}
            {earlier.length > 0 && (
              <div className="space-y-1">
                <h3 className="text-label-lg font-semibold">Earlier versions</h3>
                <ul className="divide-y divide-border-hairline">
                  {earlier.map((c) => (
                    <li
                      key={c.id}
                      className="flex flex-wrap items-baseline justify-between gap-x-4 py-1"
                    >
                      <Link
                        href={`${base}/plan/budget/bookings/${c.id}`}
                        className={`${link} inline-flex min-h-11 items-center`}
                      >
                        {c.title}
                      </Link>
                      <span className="text-ink-muted tabular-nums">{money(c.amountMinor)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
        </Section>
      )}
    </PageTemplate>
  );
}

/** A labeled part of the booking: heading with its count, optional section actions, then content. */
function Section({
  id,
  title,
  count,
  summary,
  actions,
  children,
}: {
  id: string;
  title: string;
  count?: number;
  summary?: string | undefined;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="scroll-mt-20 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-title">
          {title}
          {count !== undefined && count > 0 && (
            <span className="ml-2 font-sans text-body-md text-ink-muted tabular-nums">
              <span className="sr-only">(</span>
              {count}
              <span className="sr-only">)</span>
            </span>
          )}
        </h2>
        {summary && <p className="text-body-sm text-ink-muted tabular-nums">{summary}</p>}
        {actions}
      </div>
      {children}
    </section>
  );
}

function ReviewRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
      <dt className="text-body-sm text-ink-muted">{label}</dt>
      <dd className="text-body-md wrap-anywhere">{children}</dd>
    </div>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-label-lg text-ink-muted">{label}</dt>
      <dd className="text-body-md font-semibold tabular-nums sm:text-title">{value}</dd>
      {note && <dd className="text-body-sm text-ink-muted">{note}</dd>}
    </div>
  );
}
