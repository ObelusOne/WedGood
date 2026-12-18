import type { ReactNode } from "react";
import { CalendarDays, ChevronRight, MapPin, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Ornament } from "@/components/ui/ornament";

export function DashboardHero({
  name,
  date,
  location,
  days,
  settings,
}: {
  name: string;
  date: string | null;
  location?: string | null;
  days: number | null;
  settings?: { href: string; label: string };
}) {
  return (
    // Phones: name and facts, then the countdown and the details link share one row (RD-03A).
    // Wider: the countdown sits to the right of everything.
    <header className="relative isolate grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 overflow-hidden rounded-panel border border-border-hairline bg-surface px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-6 sm:px-8 sm:py-5">
      <div className="col-span-2 min-w-0 sm:col-span-1 sm:row-start-1">
        <Ornament className="mb-1 hidden max-w-25 sm:block" />
        <h1 className="font-serif text-headline-mobile wrap-anywhere sm:text-headline-lg lg:text-display-mobile">
          {name}
        </h1>
        <div className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-1 text-body-sm text-ink-muted">
          <p className="flex min-w-0 items-start gap-1.5">
            <CalendarDays aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {date ?? "Date to be decided"}
          </p>
          {location && (
            <p className="flex min-w-0 items-start gap-1.5 wrap-anywhere">
              <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {location}
            </p>
          )}
        </div>
      </div>
      {settings && (
        <Link
          href={settings.href}
          className="tool-link justify-self-start text-action-emphasis max-sm:col-start-2 max-sm:row-start-2 max-sm:justify-self-end sm:col-start-1 sm:row-start-2"
        >
          {settings.label}
        </Link>
      )}
      {days !== null && (
        <div className="relative mt-1 min-w-0 shrink-0 justify-self-start rounded-full max-sm:col-start-1 max-sm:row-start-2 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 bg-nav-selected-bg px-3 py-0.5 text-action-emphasis sm:w-32 sm:rounded-card sm:border sm:border-border-hairline sm:bg-surface sm:px-4 sm:py-3 sm:text-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-12 -inset-y-12 -z-10 hidden rounded-t-[50%] border border-border-hairline sm:block"
          />
          {days === 0 ? (
            <p className="font-serif text-headline-sm sm:text-headline-md">Wedding day</p>
          ) : (
            <p className="flex items-baseline gap-2 sm:block">
              <span className="font-serif text-headline-sm tabular-nums sm:block sm:text-headline-lg">
                {Math.abs(days)}
              </span>{" "}
              <span className="text-body-sm font-semibold">
                {Math.abs(days) === 1 ? "day" : "days"} {days > 0 ? "to go" : "ago"}
              </span>
            </p>
          )}
        </div>
      )}
    </header>
  );
}

export function DashboardMetrics({
  children,
  stacked = false,
}: {
  children: ReactNode;
  /** One column at every width, for a narrow supporting rail (Home, RD-03A). */
  stacked?: boolean;
}) {
  return (
    <ul
      aria-label="Planning overview"
      className={
        stacked
          ? "record-list grid divide-y"
          : "record-list grid divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0"
      }
    >
      {children}
    </ul>
  );
}

export function DashboardMetric({
  icon: Icon,
  label,
  value,
  note,
  href,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  note?: string | undefined;
  href?: string;
}) {
  const content = (
    <>
      <span className="grid size-8 shrink-0 place-items-center text-action-secondary sm:size-9">
        <Icon aria-hidden="true" className="size-4" strokeWidth={1.7} />
      </span>
      <span className="min-w-0 grow">
        <span className="block text-body-sm font-semibold text-ink-muted">{label}</span>
        <span className="block font-serif text-headline-sm wrap-anywhere tabular-nums sm:text-headline-md">
          {value}
        </span>
        {note && <span className="block text-body-sm text-ink-muted">{note}</span>}
      </span>
    </>
  );
  const layout = "flex h-full items-start gap-3 rounded-control p-3 sm:px-4 sm:py-4";
  return (
    <li className="min-w-0">
      {href ? (
        <Link href={href} className={`${layout} hover:bg-surface-sunken`}>
          {content}
          <ChevronRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-action-emphasis" />
        </Link>
      ) : (
        <div className={layout}>{content}</div>
      )}
    </li>
  );
}
