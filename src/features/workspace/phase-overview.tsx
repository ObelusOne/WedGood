import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { planningPhases, type PhaseKey } from "@/components/shell/nav-groups";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { ButtonLink } from "@/components/ui/button";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { formatDateOnly, parseDateOnly, todayInZone } from "@/domain/dates/date-only";
import { formatMinorDisplay } from "@/domain/money/money";
import { nextSteps, progress } from "@/domain/tasks/summary";
import { moneyStanding } from "@/domain/budget/standing";
import { paymentsDue } from "@/domain/ledger/payments-due";
import { NextPayment, StandingFigures } from "@/features/budget/money-standing";
import { CategoryBreakdown, ForecastBar, PaymentBar } from "@/features/budget/money-pictures";
import { categoryBars, forecastPicture, paymentPicture } from "@/domain/budget/overview-charts";
import { scheduledPayments, unconfirmedCancellationHref } from "@/features/ledger/view";
import { toSummary } from "@/features/plan/mappers";
import { PRESETS } from "@/domain/packages/catalog";
import { RecentPackages } from "@/features/packages/recent-packages";
import {
  hasCapability,
  requireWorkspace,
  type WorkspaceAccess,
} from "@/server/auth/workspace-guard";
import { loadPackages, packageFreshness } from "@/server/packages/queries";
import { loadBudgetInputs, summarizeBudgetInputs } from "@/server/budget/view";
import { loadTasks } from "@/server/plan/queries";
import { loadEventLabels } from "@/server/timeline/queries";
import { workspaceNavigation } from "@/server/workspace/navigation";
import { GuestsDashboard } from "@/features/guests/guests-dashboard";
import { GUESTS_TAB_PATHS, GuestsTabs } from "@/features/guests/guests-tabs";
import { loadGuestsDashboard } from "@/server/guests/dashboard-read";
import { loadPerGuestCostInputs } from "@/server/guests/tier-figures-read";
import { loadWeddingSettings } from "@/server/workspace/queries";

const descriptions: Record<PhaseKey, string> = {
  vendors: "Find, compare and book the venue and vendors that fit your plans.",
  plan: "Your checklist, events and the wedding day itself.",
  guests: "Your guests at a glance: who’s on the list, who’s coming and what still needs doing.",
  money: "See what you expect to spend, what’s been paid and what’s due.",
  share: "Turn your plans into handoffs for the people helping you.",
};

export async function PhaseOverview({
  phase,
  workspaceId,
}: {
  phase: PhaseKey;
  workspaceId: string;
}) {
  const access = await requireWorkspace(workspaceId);
  const id = access.wedding.id;
  const base = `/app/${id}`;
  const pages = workspaceNavigation(access)[phase] ?? [];
  // Only Plan's old overview keeps cards for its tools. Guests' overview is its Dashboard tab, stats
  // only (ADR-077, GC-7); Money and Share open on these overviews, and the sidebar and the phone
  // chooser already list their pages, so cards would repeat the menu (ADR-080).
  const cards = phase === "plan" || phase === "vendors";
  const nothing =
    phase === "share" ? !hasCapability(access, "exports.create") : cards && pages.length === 0;
  const guestTabs = phase === "guests" && pages.some((page) => page.path === GUESTS_TAB_PATHS.list);
  const title = phase === "guests" ? "Dashboard" : planningPhases[phase].label;

  return (
    <PageTemplate
      kind="list"
      header={
        <>
          {guestTabs && <GuestsTabs base={base} active="dashboard" />}
          <PageHeader title={title} detail={descriptions[phase]} />
        </>
      }
    >
      {phase === "plan" && <PlanSummary id={id} base={base} timezone={access.wedding.timezone} />}
      {phase === "money" && <MoneySummary id={id} base={base} />}
      {phase === "guests" && <GuestsSummary access={access} base={base} />}
      {phase === "share" && hasCapability(access, "exports.create") && (
        <ShareSummary id={id} base={base} />
      )}
      {cards && pages.length > 0 && (
        <ul
          aria-label={`${planningPhases[phase].label} tools`}
          className="grid gap-3 sm:grid-cols-2"
        >
          {pages.map((tool) => (
            <li key={tool.path} className="min-w-0">
              <Link
                href={`${base}/${tool.path}`}
                className="flex min-h-16 items-center justify-between gap-3 rounded-card border border-border-hairline bg-surface px-4 py-3 hover:bg-surface-sunken"
              >
                <span className="space-y-1">
                  <span className="block font-semibold text-action-emphasis">{tool.label}</span>
                  {tool.description && (
                    <span className="block text-body-sm text-ink-muted">{tool.description}</span>
                  )}
                </span>
                <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-ink-muted" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {nothing && (
        <CollectionEmpty
          kind="none"
          title="No tools for your role here"
          help="Ask a workspace owner if you need access to this section."
        />
      )}
      {phase === "share" && <EventLinks id={id} base={base} handoff />}
    </PageTemplate>
  );
}

/**
 * Share's first view (RD-07B): who a package is for, then the copies already made with their
 * downloads and whether the plan has moved since. Only owners and partners can make or read them.
 */
async function ShareSummary({ id, base }: { id: string; base: string }) {
  const recent = (await loadPackages(id)).slice(0, 3);
  const freshness = await packageFreshness(id, recent);
  return (
    <>
      <RecentPackages
        base={base}
        packages={recent}
        freshness={freshness}
        headingId="share-recent"
        heading="Recent packages"
        allHref={`${base}/plan/packages`}
      />
      <section aria-labelledby="share-recipients" className="space-y-2">
        <h2 id="share-recipients" className="text-title">
          Make a package for
        </h2>
        <ul className="divide-y divide-border-hairline" data-testid="share-recipients">
          {PRESETS.map((p) => (
            <li key={p.id}>
              <Link
                href={`${base}/plan/packages/new?preset=${p.id}`}
                className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-2 text-body-md"
              >
                <span className="font-semibold text-action-emphasis">{p.label}</span>
                <span className="text-body-sm text-ink-muted">
                  {p.recipient ? `For ${p.recipient}` : "Choose the sections yourself"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

async function PlanSummary({ id, base, timezone }: { id: string; base: string; timezone: string }) {
  const tasks = (await loadTasks(id)).map((t) => toSummary(t, timezone));
  const { done, total } = progress(tasks);
  const [next] = nextSteps(tasks, todayInZone(timezone), 1);
  return (
    <div className="grid gap-3 sm:grid-cols-2 sm:items-start">
      <EventLinks id={id} base={base} />
      <section aria-labelledby="plan-progress" className="space-y-2">
        <h2 id="plan-progress" className="text-title">
          Checklist progress
        </h2>
        <p className="text-body-md text-ink-muted">
          {total
            ? `${done} of ${total} tasks complete`
            : "Your checklist is ready for its first task."}
        </p>
        {next && (
          <Link href={`${base}/plan#task-${next.id}`} className="tool-link text-action-emphasis">
            {next.title}
          </Link>
        )}
        <p className="border-t border-border-hairline pt-2 text-body-sm text-ink-muted">
          <a
            href={`${base}/plan/calendar.ics`}
            download
            className="tool-link font-semibold text-action-emphasis"
          >
            Download calendar (.ics)
          </a>{" "}
          A snapshot of your event dates and agenda for your own calendar app.
        </p>
      </section>
    </div>
  );
}

async function EventLinks({
  id,
  base,
  handoff = false,
}: {
  id: string;
  base: string;
  handoff?: boolean;
}) {
  const [events, access] = await Promise.all([loadEventLabels(id), requireWorkspace(id)]);
  const canAddEvent = hasCapability(access, "guests.manage");
  return (
    <section aria-labelledby="phase-events" className="space-y-2">
      <h2 id="phase-events" className="text-title">
        {handoff ? "Coordinator handoffs" : "Your events"}
      </h2>
      {events.length > 0 ? (
        <ul className="divide-y divide-border-hairline">
          {events.map((event) => (
            <li key={event.id}>
              <Link
                href={
                  handoff
                    ? `${base}/plan/day-of/${event.id}/handoff`
                    : `${base}/plan/events/${event.id}`
                }
                className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 py-2 text-body-sm"
              >
                <span className="font-semibold text-action-emphasis wrap-anywhere">
                  {event.name}
                </span>
                <span className="text-ink-muted">
                  {event.localDate
                    ? formatDateOnly(parseDateOnly(event.localDate))
                    : "Date to be decided"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <CollectionEmpty
          kind="none"
          title="No events yet"
          help={
            canAddEvent
              ? handoff
                ? "Add an event, such as your ceremony or reception, and its coordinator handoff appears here."
                : "Add an event, such as your ceremony or reception."
              : handoff
                ? "Each event's coordinator handoff appears here once the owner or a partner adds the event."
                : "Events appear here once the owner or a partner adds them."
          }
          action={
            canAddEvent && (
              <ButtonLink href={`${base}/plan/events?add=1`} variant="outline">
                Add an event
              </ButtonLink>
            )
          }
        />
      )}
    </section>
  );
}

/**
 * Money's first view (RD-06C, docs/04-UX-FLOWS.md): the next confirmed payment, then the same
 * figures as Budget and Bookings, from the same summary, with direct access to the costs.
 */
async function MoneySummary({ id, base }: { id: string; base: string }) {
  const [settings, inputs] = await Promise.all([loadWeddingSettings(id), loadBudgetInputs(id)]);
  const summary = summarizeBudgetInputs(inputs, settings);
  const due = paymentsDue(scheduledPayments(inputs.ledger, todayInZone(settings.timezone)));
  const money = (amount: number) => formatMinorDisplay(amount, settings.baseCurrency);
  const standing = moneyStanding(summary, money);
  const started =
    inputs.budget.items.length > 0 ||
    inputs.ledger.commitments.some((c) => c.status === "active" || c.status === "cancelled") ||
    summary.netPaidMinor > 0;
  const activeBookings = inputs.ledger.commitments.filter((c) => c.status === "active").length;
  // Pictures of the same summary "Where you stand" prints (ADR-080 amendment, 2026-12-30).
  const forecast = forecastPicture(summary);
  const paying = paymentPicture(summary);
  const categories = categoryBars(summary.categories);

  return (
    <>
      <NextPayment
        due={due}
        money={money}
        bookingHref={(commitmentId) => `${base}/plan/budget/bookings/${commitmentId}`}
        allHref={`${base}/plan/budget/bookings`}
      />
      {started ? (
        <section aria-labelledby="money-standing" className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h2 id="money-standing" className="text-title">
              Where you stand
            </h2>
            <Link
              href={`${base}/plan/budget#cats`}
              className="tool-link inline-flex min-h-11 items-center font-semibold text-action-emphasis"
            >
              See your costs
            </Link>
          </div>
          <StandingFigures
            standing={standing}
            links={{
              costs: `${base}/plan/budget#cats`,
              cancellations: unconfirmedCancellationHref(inputs.ledger, base) ?? undefined,
            }}
            extra={
              (forecast || paying) && (
                <div
                  className={`grid gap-x-8 gap-y-5 border-t border-border-hairline px-3 py-4 sm:px-4 ${forecast && paying ? "lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : ""}`}
                  data-testid="money-pictures"
                >
                  {forecast && <ForecastBar picture={forecast} money={money} />}
                  {paying && <PaymentBar picture={paying} money={money} />}
                </div>
              )
            }
          />
          {!due.next && activeBookings > 0 && (
            <p className="text-body-md text-ink-muted" data-testid="no-payments-due">
              No payments due on your booking schedules.
            </p>
          )}
        </section>
      ) : null}
      {started && categories.bars.length > 0 && (
        <section aria-labelledby="money-categories-heading" className="space-y-3">
          <h2 id="money-categories-heading" className="text-title">
            Where it&rsquo;s going
          </h2>
          <CategoryBreakdown {...categories} money={money} costsHref={`${base}/plan/budget#cats`} />
        </section>
      )}
      {!started && (
        <CollectionEmpty
          kind="none"
          headingLevel={2}
          title="Start with your costs"
          help="Add what you expect to spend. Leave an amount blank until you know it; it’s never counted as zero."
          action={
            <ButtonLink href={`${base}/plan/budget`} variant="outline">
              Open the budget
            </ButtonLink>
          }
          testId="money-start"
        />
      )}
    </>
  );
}

/**
 * The Guests dashboard (ADR-076, GC-3), above the section's tools. Read-only: the headcount by
 * priority is shown without "Use as guest target", which stays on the guest list.
 */
async function GuestsSummary({ access, base }: { access: WorkspaceAccess; base: string }) {
  const id = access.wedding.id;
  const data = await loadGuestsDashboard(access);
  const [settings, costs] = data.guests
    ? await Promise.all([loadWeddingSettings(id), loadPerGuestCostInputs(id).catch(() => null)])
    : [null, null];
  return (
    <GuestsDashboard
      base={base}
      data={data}
      tiers={
        settings
          ? {
              filtered: false,
              target: settings.targetGuestCount,
              room: null,
              costs,
              setTarget: null,
            }
          : null
      }
    />
  );
}
