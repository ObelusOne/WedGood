import {
  ChevronRight,
  CircleCheck,
  ClipboardList,
  MessagesSquare,
  UserRound,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { PageTemplate } from "@/components/shell/page-template";
import { Card, CardTitle } from "@/components/ui/card";
import { daysBetween, formatDateOnly, parseDateOnly, todayInZone } from "@/domain/dates/date-only";
import { formatMinor } from "@/domain/money/money";
import { nextActions } from "@/domain/home/next-actions";
import { chooseNextUp, leadsWithStep } from "@/domain/home/next-up";
import { targetMeter } from "@/domain/home/metrics";
import { heroPartners } from "@/domain/home/hero";
import { nextEvent } from "@/domain/events/next";
import { NextUpCard } from "@/features/home/next-up-card";
import { previewReschedule } from "@/domain/tasks/schedule";
import { pastDateCount, progress } from "@/domain/tasks/summary";
import { looksDoneTasks } from "@/domain/tasks/signals";
import { loadProgressFacts } from "@/server/plan/progress";
import { addedOn, toScheduled, toSummary } from "@/features/plan/mappers";
import { loadTasks } from "@/server/plan/queries";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadEventLabels } from "@/server/timeline/queries";
import { loadHomeCounts, loadWeddingSettings } from "@/server/workspace/queries";
import { loadAttention } from "@/server/attention/queries";
import { AttentionList, SeeAllLink } from "@/features/attention/attention-list";
import { attentionSummary, pastDateSentence } from "@/domain/attention/attention";
import { buildReplyStrip } from "@/domain/home/reply-strip";
import { ReplyStripCard } from "@/features/home/reply-strip-card";
import { loadEventDemand } from "@/server/events/demand";
import { loadReplyDeadlines } from "@/server/events/reply-dates";
import { loadBudgetInputs, summarizeBudgetInputs } from "@/server/budget/view";
import { buildJourney, permittedJourney } from "@/domain/home/journey";
import { JourneyStrip } from "@/features/home/journey-strip";
import { ReplyMilestones } from "@/features/home/reply-milestones";
import { loadJourneyInput } from "@/server/home/journey";
import { loadGuestPlanProgress } from "@/server/guests/event-lists-read";
import { loadHomeCover } from "@/server/website/queries";
import {
  DashboardHero,
  DashboardMetric,
  DashboardMetrics,
} from "@/features/home/dashboard-overview";

const linkClass =
  "inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4";

export default async function WorkspaceHomePage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const canManageGuests = hasCapability(access, "guests.manage");
  const [
    s,
    tasks,
    counts,
    events,
    attention,
    demand,
    deadlines,
    budgetInputs,
    facts,
    cover,
    guestProgress,
  ] = await Promise.all([
    loadWeddingSettings(access.wedding.id),
    loadTasks(access.wedding.id),
    loadHomeCounts(access.wedding.id),
    loadEventLabels(access.wedding.id),
    loadAttention(access, access.wedding.timezone),
    // Counts only through event_demand's gate: owner/partner, or anyone once totals are shared.
    loadEventDemand(access.wedding.id, {
      canManageGuests,
      shareGuestTotals: access.wedding.shareGuestTotals,
    }),
    // Invitations are owner/partner only; collaborators see counts without reply dates.
    canManageGuests ? loadReplyDeadlines(access.wedding.id) : new Map<string, string[]>(),
    loadBudgetInputs(access.wedding.id),
    // What the data says about progress, so a task that looks done isn't called late (RF-01C).
    loadProgressFacts(access),
    // The website's published cover photo, if there is one (RF-04B).
    loadHomeCover(access.wedding.id),
    // Priorities and event lists name guests: read only for people who manage them (RLS refuses
    // the rest).
    canManageGuests ? loadGuestPlanProgress(access.wedding.id) : null,
  ]);
  const replyStrip = buildReplyStrip(
    events.map((e) => ({
      id: e.id,
      name: e.name,
      localDate: e.localDate,
      timeZone: e.effectiveTimeZone,
    })),
    demand.byEvent,
    deadlines,
    new Date(),
  );
  const base = `/app/${access.wedding.id}`;
  const journey = permittedJourney(
    buildJourney(
      await loadJourneyInput({
        workspaceId: access.wedding.id,
        today: todayInZone(s.timezone),
        settings: {
          date: s.date,
          targetGuestCount: s.targetGuestCount,
          targetBudgetMinor: s.targetBudgetMinor,
        },
        eventIds: events.map((e) => e.id),
        // Guest figures only for those who manage guests (the list is private).
        guests:
          canManageGuests && demand.visible && guestProgress
            ? { onList: counts.guestCount, byEvent: demand.byEvent, progress: guestProgress }
            : null,
        ledger: budgetInputs.ledger,
        currency: s.baseCurrency,
      }),
    ),
    {
      settings: hasCapability(access, "settings.edit"),
      vendors: hasCapability(access, "vendors.manage"),
      guests: canManageGuests,
      budget: hasCapability(access, "budget.manage"),
    },
  );

  const date = s.date ? parseDateOnly(s.date) : null;
  const today = todayInZone(s.timezone);
  const days = date ? daysBetween(today, date) : null;
  const summaries = tasks.map((t) => toSummary(t, s.timezone));
  const looksDone = looksDoneTasks(tasks, facts);
  // One count for Home and Needs attention: fixed deadlines and suggested dates that slipped.
  // "Catch up" tasks and ones that look done are not late.
  const past = pastDateCount(summaries, today, new Set(looksDone.keys()));
  const pastDate = past.fixed + past.suggested;
  const { done, total } = progress(summaries);
  const canEditPlan = hasCapability(access, "plan.edit");
  const canSettings = hasCapability(access, "settings.edit");
  const canBudget = hasCapability(access, "budget.manage");
  const drift = canEditPlan ? previewReschedule(s.date, tasks.map(toScheduled)).moves.length : 0;

  // Missing facts become gentle, ordered prompts, never defaults (src/domain/home).
  const setup = nextActions({
    hasDate: s.date !== null,
    hasBudgetTarget: s.targetBudgetMinor !== null,
    hasGuestTarget: s.targetGuestCount !== null,
    checklistTotal: total,
    overdueCount: pastDate,
    venueCount: counts.venueCount,
    guestCount: counts.guestCount,
    can: {
      settings: canSettings,
      plan: canEditPlan,
      guests: canManageGuests,
      vendors: hasCapability(access, "vendors.manage"),
    },
  });

  // One ranked list from reminders, tasks, setup and the journey (RD-03A): no suggestion twice.
  const nextUp = chooseNextUp({
    today,
    attention: attention.visible,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      dueDate: t.dueDate,
      order: t.sortOrder,
      templateKey: t.templateKey,
      dateKind: t.dateKind,
      addedOn: addedOn(t.createdAt, s.timezone),
      looksDone: looksDone.get(t.id) ?? null,
    })),
    setup,
    journey,
    // A cancellation whose final amount isn't known is a review, never a bill (RD-01A).
    cancellations: canBudget
      ? budgetInputs.ledger.commitments
          .filter((c) => c.status === "cancelled" && c.cancelOwedMinor === null)
          .map((c) => ({
            commitmentId: c.id,
            title: c.title,
            heldMinor: c.amountMinor,
            currency: c.currency,
          }))
      : [],
    datesToReview: drift,
    nextEvent: nextEvent(
      events.flatMap((e) =>
        e.localDate ? [{ id: e.id, name: e.name, localDate: e.localDate }] : [],
      ),
      today,
    ),
  });
  const ATTENTION_SHOWN = 3;
  const attentionRest = attention.visible.filter((i) => !nextUp.shownAttention.has(i.key));
  const attentionInNextUp = attention.visible.length - attentionRest.length;

  const budget = summarizeBudgetInputs(budgetInputs, s);
  const money = (minor: number) => formatMinor(minor, s.baseCurrency);
  const hasForecast = budget.items.length > 0 || budget.committedMinor > 0;
  const budgetTarget = s.targetBudgetMinor === null ? null : money(s.targetBudgetMinor);
  const forecast = hasForecast
    ? `${budget.incomplete ? "At least " : ""}${money(budget.forecastMinor)}`
    : null;
  // The forecast against the target. Past it, say by how much ("at least" while costs are unknown).
  const budgetMeter =
    hasForecast && s.targetBudgetMinor !== null
      ? targetMeter(budget.forecastMinor, s.targetBudgetMinor)
      : null;
  const budgetOver =
    budgetMeter?.over && s.targetBudgetMinor !== null
      ? `${budget.incomplete ? "at least " : ""}${money(budget.forecastMinor - s.targetBudgetMinor)} over`
      : null;
  const forecastNote = [
    forecast && budgetTarget
      ? `Target ${budgetTarget}${budgetOver ? `, ${budgetOver}` : ""}`
      : null,
    budget.unconfirmedCancellationCount > 0
      ? `Cancellation amount not confirmed: ${money(budget.unconfirmedCancellationMinor)} held in forecast`
      : null,
  ]
    .filter(Boolean)
    .join(". ");
  const guestTarget = s.targetGuestCount;
  const guestCount = canManageGuests ? counts.guestCount : null;
  const guestMeter = guestCount !== null ? targetMeter(guestCount, guestTarget) : null;
  const eventSettings = `${base}/settings/event`;
  const planHref = `${base}/plan`;

  return (
    <PageTemplate
      kind="list"
      header={
        <DashboardHero
          name={s.name}
          partners={heroPartners(s.name, s.partnerOneName, s.partnerTwoName)}
          date={date ? formatDateOnly(date) : null}
          location={s.location}
          days={days}
          photo={cover}
          settings={{
            href: eventSettings,
            label: canSettings ? "Edit event details" : "View event details",
          }}
        />
      }
      railLabel="Summary"
      rail={
        <div className="min-w-0 space-y-4" data-testid="home-rail">
          <DashboardMetrics stacked>
            <DashboardMetric
              icon={ClipboardList}
              label="Tasks completed"
              value={total > 0 ? `${done} / ${total}` : "No tasks yet"}
              href={planHref}
              meter={total > 0 ? targetMeter(done, total) : null}
            />
            <DashboardMetric
              icon={Wallet}
              label={forecast ? "Budget forecast" : "Budget target"}
              value={forecast ?? budgetTarget ?? "To be set"}
              note={forecastNote || undefined}
              href={`${planHref}/budget`}
              meter={budgetMeter && { percent: budgetMeter.percent, alert: budgetMeter.over }}
            />
            <DashboardMetric
              icon={Users}
              label={guestCount !== null ? "Guests on your list" : "Guest target"}
              value={guestCount !== null ? String(guestCount) : String(guestTarget ?? "To be set")}
              note={
                guestCount !== null && guestTarget !== null
                  ? `Target ${guestTarget}${guestMeter?.over ? `, ${guestCount - guestTarget} over` : ""}`
                  : undefined
              }
              href={canManageGuests ? `${base}/guests` : eventSettings}
              meter={guestMeter}
            />
          </DashboardMetrics>
          <Card as="section" aria-labelledby="home-events">
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <CardTitle id="home-events">Your events</CardTitle>
              <Link href={`${planHref}/events`} className={linkClass}>
                {events.length > 4 ? "See all events" : "Open events"}
              </Link>
            </div>
            {events.length === 0 ? (
              <p className="mt-2 text-body-sm text-ink-muted">No events yet.</p>
            ) : (
              <ul className="mt-1 divide-y divide-border-hairline border-t border-border-hairline">
                {events.slice(0, 4).map((e) => (
                  <li key={e.id}>
                    <Link
                      href={`${planHref}/events/${e.id}`}
                      className="flex min-h-11 items-center justify-between gap-3 rounded-hairline py-2 text-body-md hover:text-action-emphasis"
                    >
                      <span className="min-w-0 wrap-anywhere">{e.name}</span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-4 shrink-0 text-action-emphasis"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <nav aria-label="People and sharing" className="px-1">
            <ul className="divide-y divide-border-hairline">
              {[
                {
                  href: `${base}/settings/members`,
                  icon: UserRound,
                  label: hasCapability(access, "members.manage")
                    ? "Manage people and invitations"
                    : "See who has access",
                },
                {
                  href: `${base}/shared`,
                  icon: MessagesSquare,
                  label: "Shared choices and comments",
                },
              ].map(({ href, icon: Icon, label }) => (
                <li key={href}>
                  <Link
                    href={href}
                    className="flex min-h-11 items-center gap-3 py-2 text-body-sm font-semibold text-ink hover:text-action-emphasis"
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0 text-action-secondary" />
                    <span className="min-w-0 grow">{label}</span>
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 shrink-0 text-action-emphasis"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      }
    >
      <div className="min-w-0 space-y-3 sm:space-y-4">
        {facts.guests && (
          <ReplyMilestones
            workspaceId={access.wedding.id}
            invited={facts.guests.invited}
            replied={facts.guests.replied}
          />
        )}
        <JourneyStrip
          steps={journey}
          base={base}
          summaryInNextUp={leadsWithStep(nextUp, journey)}
        />
        <NextUpCard
          nextUp={nextUp}
          base={base}
          quickSet={{
            workspaceId: access.wedding.id,
            version: s.version,
            currency: s.baseCurrency,
          }}
          checklistHref={total > 0 ? planHref : null}
        />
        {attention.visible.length === 0 && pastDate === 0 ? (
          // Nothing to do: one calm line, not a full card of empty space.
          <Card
            as="section"
            aria-labelledby="home-attention"
            data-testid="home-attention"
            className="flex items-center gap-3 px-4 py-3 sm:px-6 sm:py-4"
          >
            <CircleCheck aria-hidden="true" className="size-5 shrink-0 text-action-secondary" />
            <div className="flex min-w-0 grow flex-wrap items-baseline gap-x-3">
              <CardTitle id="home-attention">Needs attention</CardTitle>
              <p className="text-body-sm text-ink-muted">{attentionSummary(0, 0)}</p>
            </div>
            {/* Dismissed reminders stay one step away. */}
            <div className="shrink-0 [&>p]:mt-0">
              <SeeAllLink
                base={base}
                total={0}
                shown={0}
                hidden={attention.actKinds.length > 0 ? attention.dismissed.length : 0}
              />
            </div>
          </Card>
        ) : (
          <Card as="section" aria-labelledby="home-attention" data-testid="home-attention">
            <CardTitle id="home-attention">Needs attention</CardTitle>
            <p className="mt-1 text-body-sm text-ink-muted">
              {attentionSummary(attention.visible.length, pastDate)}
              {attentionInNextUp > 0 &&
                (attentionInNextUp === attention.visible.length
                  ? attentionInNextUp === 1
                    ? " It's in Next up."
                    : " They're in Next up."
                  : ` ${attentionInNextUp} ${attentionInNextUp === 1 ? "is" : "are"} in Next up.`)}
              {attention.visible.length > 0 && pastDate > 0 && ` ${pastDateSentence(pastDate)}`}
            </p>
            {attentionRest.length > 0 && (
              <div className="mt-3">
                <AttentionList
                  items={attentionRest.slice(0, ATTENTION_SHOWN)}
                  base={base}
                  workspaceId={access.wedding.id}
                  actKinds={attention.actKinds}
                />
              </div>
            )}
            <SeeAllLink
              base={base}
              total={attention.visible.length}
              shown={Math.min(attentionRest.length, ATTENTION_SHOWN)}
              hidden={attention.actKinds.length > 0 ? attention.dismissed.length : 0}
            />
          </Card>
        )}
        {replyStrip.rows.length > 0 && (
          <ReplyStripCard strip={replyStrip} base={base} canManageGuests={canManageGuests} />
        )}
      </div>
    </PageTemplate>
  );
}
