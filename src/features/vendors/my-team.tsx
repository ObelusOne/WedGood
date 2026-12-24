import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleDollarSign,
  Users,
} from "lucide-react";
import Link from "next/link";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { TrayButton } from "@/components/ui/tray";
import { buildTeam, openProgress, teamSummary } from "@/domain/candidates/team";
import { holdAlert } from "@/domain/candidates/record-header";
import type { DateOnly } from "@/domain/dates/date-only";
import { isActiveStage } from "@/domain/proposals/stages";
import { formatDateOnly, parseDateOnly, todayInZone } from "@/domain/dates/date-only";
import { formatMinor } from "@/domain/money/money";
import { DashboardMetric, DashboardMetrics } from "@/features/home/dashboard-overview";
import { viewCommitment, type CommitmentView } from "@/features/ledger/view";
import { VendorsTabs } from "@/features/vendors/vendors-tabs";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadCandidates, type CandidateRecord } from "@/server/candidates/queries";
import { loadLedger } from "@/server/ledger/queries";
import { loadWeddingSettings } from "@/server/workspace/queries";
import { warningText, type NeedCoverage } from "@/domain/inclusions/coverage";
import { WeddingNeedForm } from "@/features/inclusions/inclusion-forms";
import { loadCoverage } from "@/server/inclusions/queries";
import { loadQuoteSummaries } from "@/server/proposals/queries";
import { CollectionEmpty } from "@/components/ui/collection-empty";

const link = "font-semibold text-action-emphasis underline underline-offset-4";

/**
 * The Vendors landing page: the team the couple has booked (venue first) with what each booking
 * costs and what's due next, then the kinds of vendor still open. Amounts come from the same
 * booking records as Money, which every member can already read.
 */
export async function MyTeam({ workspaceId }: { workspaceId: string }) {
  const access = await requireWorkspace(workspaceId);
  const id = access.wedding.id;
  const base = `/app/${id}`;
  const [settings, candidates, ledger, quotes] = await Promise.all([
    loadWeddingSettings(id),
    loadCandidates(id),
    loadLedger(id),
    loadQuoteSummaries(id),
  ]);
  const quoted = new Set(quotes.filter((q) => q.available).map((q) => q.candidateId));
  // Options in play for an open kind that have at least one open quote (FLOW-4).
  const withQuotes = (kind: string, category: string | null) =>
    category === null
      ? 0
      : candidates.filter(
          (c) =>
            c.kind === kind &&
            (kind === "venue" || c.category === category) &&
            isActiveStage(c.stage) &&
            quoted.has(c.id),
        ).length;
  const today = todayInZone(settings.timezone);
  const bookings = new Map<string, CommitmentView>();
  for (const commitment of ledger.commitments) {
    if (commitment.status === "active" && commitment.candidateId)
      bookings.set(commitment.candidateId, viewCommitment(ledger, commitment, today));
  }
  const { coverage } = await loadCoverage(id, candidates);
  const team = buildTeam(candidates, coverage);
  const coveredCount = coverage.needs.filter((n) => n.state !== "open").length;
  const canManage = hasCapability(access, "vendors.manage");
  const canBook = canManage && hasCapability(access, "budget.manage");

  return (
    <PageTemplate
      kind="list"
      header={
        <>
          <VendorsTabs base={base} active="team" />
          <PageHeader title="My team" detail={teamSummary(team)} inline />
        </>
      }
    >
      {coverage.warnings.length > 0 && (
        <Card as="section" aria-labelledby="team-warnings" className="space-y-3">
          <CardTitle id="team-warnings">Worth a check</CardTitle>
          <ul className="space-y-2">
            {coverage.warnings.map((w) => (
              <li
                key={`${w.kind}-${w.need.key}-${w.kind === "must_use_conflict" ? `${w.requiredBy.id}-${w.other.id}` : ""}`}
                className="flex items-start gap-2 text-body-md"
              >
                <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-ink-muted" />
                <span className="min-w-0">
                  {warningText(w)}{" "}
                  <Link
                    href={`${base}/discover/${w.kind === "must_use_conflict" ? w.requiredBy.id : w.records[0]!.id}?tab=included`}
                    className={link}
                  >
                    See what’s included
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {team.open.length > 0 && (
        <Card as="section" aria-labelledby="team-open" className="space-y-2">
          <CardTitle id="team-open">Still to choose</CardTitle>
          <ul className="divide-y divide-border-hairline">
            {team.open.map((open) => (
              <li key={open.key}>
                <Link
                  href={
                    open.kind === "venue"
                      ? `${base}/discover/venues`
                      : open.category
                        ? `${base}/discover/vendors?category=${open.category}`
                        : `${base}/discover/vendors`
                  }
                  className="flex min-h-12 items-center justify-between gap-3 py-2 hover:bg-surface-sunken"
                >
                  <span className="min-w-0">
                    <span className="block font-semibold text-action-emphasis">{open.label}</span>
                    {open.reason && (
                      <span className="block text-body-sm text-ink">{open.reason}</span>
                    )}
                    <span className="block text-body-sm text-ink-muted" data-testid="open-progress">
                      {openProgress(open.inPlay, withQuotes(open.kind, open.category))}
                    </span>
                  </span>
                  <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-ink-muted" />
                </Link>
              </li>
            ))}
          </ul>
          {canManage && (
            <div className="flex flex-wrap gap-2 pt-2">
              <ButtonLink href={`${base}/discover/venues?addVenue=1`} variant="outline">
                Add a venue
              </ButtonLink>
              <ButtonLink href={`${base}/discover/vendors?addVendor=1`} variant="outline">
                Add a vendor
              </ButtonLink>
            </div>
          )}
        </Card>
      )}

      {team.chosen.length > 0 && (
        <Card as="section" aria-labelledby="team-chosen" className="space-y-4">
          <div className="space-y-1">
            <CardTitle id="team-chosen">Chosen, not booked yet</CardTitle>
            <p className="text-body-sm text-ink-muted">
              You’ve picked these. Sign with them, then record the booking.
            </p>
          </div>
          <div className="space-y-5">
            {team.chosen.map((group) => (
              <section key={group.category} aria-labelledby={`chosen-${group.category}`}>
                <h3
                  id={`chosen-${group.category}`}
                  className="mb-1 text-label-lg font-semibold text-ink-muted"
                >
                  {group.label}
                </h3>
                <ul className="divide-y divide-border-hairline">
                  {group.members.map((member) => (
                    <ChosenMember
                      key={member.id}
                      base={base}
                      member={member}
                      canBook={canBook}
                      today={today}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </Card>
      )}

      <Card as="section" aria-labelledby="team-booked" className="space-y-4">
        <CardTitle id="team-booked">Booked</CardTitle>
        {team.booked.length === 0 ? (
          <CollectionEmpty
            kind="none"
            variant="plain"
            title="Nothing booked yet"
            help="When you record a booking, it appears here with what’s paid and what’s due."
            action={
              canManage &&
              team.open.length === 0 &&
              team.chosen.length === 0 && (
                <ButtonLink href={`${base}/discover/venues?addVenue=1`} variant="outline">
                  Save your first venue
                </ButtonLink>
              )
            }
          />
        ) : (
          <div className="space-y-5">
            {team.booked.map((group) => (
              <section key={group.category} aria-labelledby={`team-${group.category}`}>
                <h3
                  id={`team-${group.category}`}
                  className="mb-1 text-label-lg font-semibold text-ink-muted"
                >
                  {group.label}
                </h3>
                <ul className="divide-y divide-border-hairline">
                  {group.members.map((member) => (
                    <TeamMember
                      key={member.id}
                      base={base}
                      member={member}
                      booking={bookings.get(member.id)}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Card>

      <Card as="section" aria-labelledby="team-needs" className="space-y-3">
        <div className="space-y-1">
          <CardTitle id="team-needs">Every need</CardTitle>
          <p className="text-body-sm text-ink-muted">
            {coveredCount} of {coverage.needs.length} settled by who you’ve chosen or booked, or by
            you. Mark the ones you’re handling yourselves or don’t need.
          </p>
        </div>
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold text-action-emphasis [&::-webkit-details-marker]:hidden">
            <ChevronDown
              aria-hidden="true"
              className="size-5 shrink-0 transition-transform group-open:rotate-180"
            />
            Show every need
          </summary>
          <ul className="mt-3 divide-y divide-border-hairline">
            {coverage.needs.map((n) => (
              <NeedRow
                key={n.need.key}
                base={base}
                workspaceId={id}
                coverage={n}
                canManage={canManage}
              />
            ))}
          </ul>
        </details>
      </Card>

      <section aria-labelledby="team-targets" className="space-y-2">
        <h2 id="team-targets" className="text-label-lg font-semibold text-ink-muted">
          What you’re planning for
        </h2>
        <DashboardMetrics>
          <DashboardMetric
            icon={CalendarDays}
            label="Wedding date"
            value={settings.date ? formatDateOnly(parseDateOnly(settings.date)) : "Still deciding"}
            note={settings.location ?? undefined}
            href={`${base}/settings/event`}
          />
          <DashboardMetric
            icon={Users}
            label="Guest target"
            value={settings.targetGuestCount?.toLocaleString("en-US") ?? "Set a target"}
            href={`${base}/settings/event`}
          />
          <DashboardMetric
            icon={CircleDollarSign}
            label="Budget target"
            value={
              settings.targetBudgetMinor === null
                ? "Set a target"
                : formatMinor(settings.targetBudgetMinor, settings.baseCurrency)
            }
            href={`${base}/settings/event`}
          />
        </DashboardMetrics>
      </section>
    </PageTemplate>
  );
}

function TeamMember({
  base,
  member,
  booking,
}: {
  base: string;
  member: CandidateRecord;
  booking: CommitmentView | undefined;
}) {
  const email = member.contactEmail ?? member.generalEmail;
  const contact = [member.contactName, email].filter(Boolean);
  return (
    <li className="space-y-1 py-3">
      <Link href={`${base}/discover/${member.id}`} className={`${link} wrap-anywhere`}>
        {member.name}
      </Link>
      {contact.length > 0 && (
        <p className="text-body-sm text-ink-muted wrap-anywhere">
          {member.contactName}
          {member.contactName && email && " · "}
          {email && (
            <a href={`mailto:${email}`} className="underline underline-offset-4">
              {email}
            </a>
          )}
        </p>
      )}
      {booking ? (
        <BookingLine base={base} booking={booking} />
      ) : (
        <p className="text-body-sm text-ink-muted">No booking amount recorded yet.</p>
      )}
    </li>
  );
}

function ChosenMember({
  base,
  member,
  canBook,
  today,
}: {
  base: string;
  member: CandidateRecord;
  canBook: boolean;
  today: DateOnly;
}) {
  // The same hold wording as the record: a hold that has passed never reads as current.
  const hold = holdAlert({ stage: member.stage, today, heldUntil: member.heldUntil });
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <Link
          href={`${base}/discover/${member.id}`}
          className={`${link} inline-flex min-h-11 items-center wrap-anywhere`}
        >
          {member.name}
        </Link>
        {hold && (
          <Badge tone={hold.tone} sentence>
            {hold.text}
          </Badge>
        )}
      </span>
      {canBook && (
        <Link
          href={`${base}/discover/${member.id}/book`}
          aria-label={`Record the booking for ${member.name}`}
          className="inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4"
        >
          Record the booking
        </Link>
      )}
    </li>
  );
}

function BookingLine({ base, booking }: { base: string; booking: CommitmentView }) {
  const { commitment } = booking;
  const money = (amount: number) => formatMinor(amount, commitment.currency);
  const next = booking.schedule.rows.find((row) => row.status !== "covered");
  const parts = [`${money(commitment.amountMinor)} booked`, `${money(booking.netPaidMinor)} paid`];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm">
      <span className="tabular-nums">{parts.join(" · ")}</span>
      {booking.outstandingMinor === 0 ? (
        <Badge tone="confirmed">Paid in full</Badge>
      ) : next ? (
        <Badge tone={next.status === "overdue" ? "danger" : "pending"}>
          {next.status === "overdue" ? "Past due" : "Next"}{" "}
          {money(next.amountMinor - next.coveredMinor)} · {formatDateOnly(next.dueOn)}
        </Badge>
      ) : (
        <span className="text-ink-muted">{money(booking.outstandingMinor)} still to pay</span>
      )}
      <Link
        href={`${base}/plan/budget/bookings/${commitment.id}`}
        className="inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4"
      >
        Booking details
      </Link>
    </div>
  );
}

const NEED_STATE: Record<NeedCoverage["state"], string> = {
  booked: "Booked",
  chosen: "Chosen, not booked",
  diy: "You’re handling it",
  not_needed: "Not needed",
  open: "Still open",
};

/** One need on the Every need list: who covers it, or the couple's own answer. */
function NeedRow({
  base,
  workspaceId,
  coverage,
  canManage,
}: {
  base: string;
  workspaceId: string;
  coverage: NeedCoverage;
  canManage: boolean;
}) {
  const { need, state, providers, setting } = coverage;
  return (
    <li
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2"
      data-testid={`every-need-${need.key}`}
    >
      <span className="min-w-0 space-y-0.5">
        <span className="block text-body-md font-semibold">{need.label}</span>
        <span className="block text-body-sm text-ink-muted">
          {NEED_STATE[state]}
          {providers.length > 0 && (
            <>
              {": "}
              {providers.map((p, i) => (
                <span key={p.id}>
                  {i > 0 && ", "}
                  <Link href={`${base}/discover/${p.id}?tab=included`} className={link}>
                    {p.name}
                  </Link>
                </span>
              ))}
            </>
          )}
          {providers.length === 0 && setting?.note && ` · ${setting.note}`}
        </span>
      </span>
      {canManage && providers.length === 0 && (
        <TrayButton
          label="Change"
          ariaLabel={`Change ${need.label}`}
          title={need.label}
          description="Who covers this need. A venue or vendor that includes it shows on its own."
          variant="outline"
          size="sm"
        >
          <WeddingNeedForm
            workspaceId={workspaceId}
            need={need.key}
            needLabel={`Do you still need ${need.label.toLowerCase()}?`}
            version={setting?.version ?? 0}
            status={setting?.status ?? null}
            note={setting?.note ?? null}
          />
        </TrayButton>
      )}
    </li>
  );
}
