import { listFitSentence, type ListFit, type VenueListGroups } from "@/domain/venues/headcount";
import { cn } from "@/lib/cn";

const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

function FitList({ fits }: { fits: readonly (ListFit & { here?: boolean })[] }) {
  return (
    <ul className="divide-y divide-border-hairline rounded-card border border-border-hairline">
      {fits.map((f) => (
        <li
          key={f.key}
          data-testid="guest-list-fit"
          className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2"
        >
          <span className="min-w-0 wrap-anywhere">
            <span className="font-semibold">{f.name}</span>
            {f.here && <span className="text-ink-muted"> (held here)</span>}
            <span className="text-body-sm text-ink-muted"> · {guests(f.guests)}</span>
          </span>
          <span
            className={cn(
              "text-body-md",
              f.fit.state === "short" ? "font-semibold text-danger" : "text-ink-muted",
            )}
          >
            {listFitSentence(f.fit)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * How a venue fits each event's guest list and each priority level (ADR-076). Shown only to
 * members who manage guests; the caller passes empty groups for everyone else.
 */
export function GuestListFits({ groups }: { groups: VenueListGroups }) {
  if (groups.events.length === 0 && groups.levels.length === 0) return null;
  return (
    <div className="space-y-3" data-testid="guest-list-fits">
      <h3 className="text-label-lg font-semibold">Your guest lists</h3>
      {groups.events.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-body-sm text-ink-muted">Each event&apos;s list</h4>
          <FitList fits={groups.events} />
        </div>
      )}
      {groups.levels.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-body-sm text-ink-muted">Your whole list by priority</h4>
          <FitList fits={groups.levels} />
        </div>
      )}
    </div>
  );
}
