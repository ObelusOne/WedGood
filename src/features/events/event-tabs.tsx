"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useSearchParams, useSelectedLayoutSegment } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import {
  activeToolLabel,
  eventToolHref,
  switchEventHref,
  switchFallbackNote,
} from "@/domain/events/event-workspace";
import { cn } from "@/lib/cn";
import type { EventTab } from "./event-tab-list";

type Props = {
  base: string;
  eventId: string;
  eventName: string;
  tabs: readonly EventTab[];
  /** Every event of the wedding, in order, with a short date (or null). */
  events: readonly { id: string; name: string; date: string | null }[];
};

/**
 * The event and tool switcher above the panel (RD-05E). Every choice is a link with its own URL, so
 * Back, bookmarks and a direct link work, and a planning-list `back` rides along.
 *
 * - Event: a labeled chooser ("Event: Reception") listing the wedding's events; another event opens
 *   on the same tool when the member has it, otherwise on Venue, and the chooser says so.
 * - Tool: from 768px a row of tabs; below 768px the row would wrap under the bottom bar, so a labeled
 *   chooser ("Section: Seating") lists them instead.
 */
export function EventTabNav(props: Props) {
  return (
    // Reading `back` needs the request query; until it is available the links simply omit it.
    <Suspense fallback={<Switcher {...props} back={null} />}>
      <SwitcherWithBack {...props} />
    </Suspense>
  );
}

function SwitcherWithBack(props: Props) {
  return <Switcher {...props} back={useSearchParams().get("back")} />;
}

function Switcher({
  base,
  eventId,
  eventName,
  tabs,
  events,
  back,
}: Props & { back: string | null }) {
  const active = useSelectedLayoutSegment() ?? "";
  const eventPath = `${base}/plan/events/${eventId}`;
  const toolLabel = activeToolLabel(tabs, active);
  const fallback = switchFallbackNote(tabs, active);
  const navLabel = `${eventName} sections`;

  return (
    <div
      className={cn(
        "grid gap-2 md:flex md:flex-col md:gap-3",
        // On phones the two choosers share a row; once either opens, each takes the full width.
        events.length > 1 && "grid-cols-2 [&:has(>details[open])>details]:col-span-2",
      )}
      data-testid="event-switcher"
    >
      {events.length > 1 && (
        <Chooser
          // Remounted per event and tool, so it is closed again after choosing.
          key={`event:${eventId}:${active}`}
          label="Event"
          value={eventName}
          testId="event-chooser"
          className="md:self-start md:min-w-72"
        >
          <nav aria-label="Events">
            <ul className="grid gap-0.5">
              {events.map((e) => {
                const current = e.id === eventId;
                const { href } = switchEventHref({
                  base,
                  eventId: e.id,
                  segment: active,
                  tools: tabs,
                  back,
                });
                return (
                  <li key={e.id}>
                    <ChooserLink
                      href={current ? eventToolHref(eventPath, active, back) : href}
                      current={current}
                    >
                      <span className="min-w-0 wrap-anywhere">{e.name}</span>
                      {e.date && (
                        <span className="shrink-0 text-body-sm font-normal text-ink-muted">
                          {e.date}
                        </span>
                      )}
                    </ChooserLink>
                  </li>
                );
              })}
            </ul>
          </nav>
          <p className="px-3 pt-1 pb-2 text-body-sm text-ink-muted">
            {fallback ?? `Other events open on ${toolLabel}.`}
          </p>
        </Chooser>
      )}

      <Chooser
        key={`tool:${eventId}:${active}`}
        label="Section"
        value={toolLabel}
        testId="section-chooser"
        className="md:hidden"
      >
        <nav aria-label={navLabel}>
          <ul className="grid gap-0.5">
            {tabs.map((tab) => (
              <li key={tab.segment || "venue"}>
                <ChooserLink
                  href={eventToolHref(eventPath, tab.segment, back)}
                  current={tab.segment === active}
                >
                  {tab.label}
                </ChooserLink>
              </li>
            ))}
          </ul>
        </nav>
      </Chooser>

      <nav aria-label={navLabel} data-testid="event-tabs" className="hidden md:block">
        <ul className="flex flex-wrap gap-x-1 border-b border-border-hairline">
          {tabs.map((tab) => {
            const current = tab.segment === active;
            return (
              <li key={tab.segment || "venue"}>
                <Link
                  href={eventToolHref(eventPath, tab.segment, back)}
                  scroll={false}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "-mb-px inline-flex min-h-12 items-center border-b-2 px-3 text-label-lg font-semibold whitespace-nowrap",
                    current
                      ? "border-action-emphasis text-action-emphasis"
                      : "border-transparent text-ink-muted hover:border-border-control hover:text-ink",
                  )}
                >
                  {tab.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

/** A labeled disclosure that lists links; its summary shows the label and the current value. */
function Chooser({
  label,
  value,
  testId,
  className,
  children,
}: {
  label: string;
  value: string;
  testId: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details className={cn("min-w-0", className)} data-testid={testId}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 rounded-control border border-border-control bg-surface px-3 py-1 text-body-md font-semibold [&::-webkit-details-marker]:hidden">
        {/* Label above the value in a half-width phone cell; "Event: Reception" on one line from 768px. */}
        <span className="min-w-0">
          <span className="block text-label-md text-ink-muted md:inline md:text-body-md">
            {label}
            <span className="sr-only md:not-sr-only">: </span>
          </span>
          <span className="block truncate md:inline">{value}</span>
        </span>
        <ChevronDown aria-hidden="true" className="size-5 shrink-0" />
      </summary>
      <div className="mt-1 rounded-control border border-border-hairline bg-surface p-1">
        {children}
      </div>
    </details>
  );
}

function ChooserLink({
  href,
  current,
  children,
}: {
  href: string;
  current: boolean;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={current ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center justify-between gap-3 rounded-control px-3 text-body-md",
        current
          ? "bg-nav-selected-bg font-semibold text-nav-selected"
          : "text-ink hover:bg-surface-sunken",
      )}
    >
      {children}
    </Link>
  );
}
