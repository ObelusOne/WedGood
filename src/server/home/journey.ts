import "server-only";
import { buildTeam } from "@/domain/candidates/team";
import type { DateOnly } from "@/domain/dates/date-only";
import type { EventDemand } from "@/domain/events/demand";
import type { JourneyInput } from "@/domain/home/journey";
import { isActiveStage } from "@/domain/proposals/stages";
import { netPaid, scheduledPayments } from "@/features/ledger/view";
import { loadCandidates } from "@/server/candidates/queries";
import { loadEventLocations } from "@/server/events/location";
import type { GuestPlanProgress } from "@/server/guests/event-lists-read";
import { loadCoverage } from "@/server/inclusions/queries";
import type { LedgerData } from "@/server/ledger/queries";

/**
 * The facts behind Home's journey strip (FLOW-4), from data Home already has plus saved records and
 * event places. Guest figures are passed only when this person may see them.
 */
export async function loadJourneyInput(input: {
  workspaceId: string;
  today: DateOnly;
  settings: {
    date: string | null;
    targetGuestCount: number | null;
    targetBudgetMinor: number | null;
  };
  eventIds: readonly string[];
  /** Null when this person may not see guest figures. */
  guests: {
    onList: number;
    byEvent: ReadonlyMap<string, EventDemand>;
    progress: GuestPlanProgress;
  } | null;
  ledger: LedgerData;
  currency: string;
}): Promise<JourneyInput> {
  const [candidates, locations] = await Promise.all([
    loadCandidates(input.workspaceId),
    loadEventLocations(input.workspaceId),
  ]);
  const { coverage } = await loadCoverage(input.workspaceId, candidates);
  const team = buildTeam(candidates, coverage);
  const bookedVenue = team.booked.find((g) => g.category === "venue")?.members[0] ?? null;
  const chosenVenue = team.chosen.find((g) => g.category === "venue")?.members[0] ?? null;

  const active = input.ledger.commitments.filter((c) => c.status === "active");
  const committedMinor = active.reduce((sum, c) => sum + c.amountMinor, 0);
  const paidMinor = active.reduce(
    (sum, c) => sum + netPaid(input.ledger.payments.filter((p) => p.commitmentId === c.id)),
    0,
  );
  const due = scheduledPayments(input.ledger, input.today)
    .filter((r) => r.outstandingMinor > 0)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0];

  let invited = 0;
  let replied = 0;
  for (const d of input.guests?.byEvent.values() ?? []) {
    invited += d.invited;
    replied += d.yes + d.no;
  }

  return {
    basics: {
      guestTarget: input.settings.targetGuestCount,
      hasBudgetTarget: input.settings.targetBudgetMinor !== null,
    },
    venue: {
      date: input.settings.date,
      booked: bookedVenue ? { name: bookedVenue.name } : null,
      chosen: chosenVenue ? { id: chosenVenue.id, name: chosenVenue.name } : null,
      options: candidates.filter((c) => c.kind === "venue" && isActiveStage(c.stage)).length,
    },
    vendors: {
      decided: new Set(
        [...team.booked, ...team.chosen].map((g) => g.category).filter((c) => c !== "venue"),
      ).size,
      open: team.open
        .filter((o) => o.kind !== "venue")
        .map((o) => ({ label: o.label, category: o.category })),
    },
    guests: input.guests
      ? {
          onList: input.guests.onList,
          invited,
          replied,
          prioritized: input.guests.progress.prioritized,
          onEvents: input.guests.progress.onEvents,
        }
      : null,
    days: {
      events: input.eventIds.length,
      withPlace: input.eventIds.filter((id) => locations.has(id)).length,
    },
    money:
      active.length === 0
        ? null
        : {
            currency: input.currency,
            committedMinor,
            paidMinor,
            nextDue: due
              ? {
                  commitmentId: due.commitmentId,
                  bookingTitle: due.bookingTitle,
                  dueOn: due.dueOn,
                  outstandingMinor: due.outstandingMinor,
                  overdue: due.dueOn < input.today,
                }
              : null,
          },
  };
}
