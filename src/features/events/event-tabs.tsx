"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useSearchParams, useSelectedLayoutSegment } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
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
};

type ChooserProps = Omit<Props, "eventName"> & {
  /** Every event of the wedding, in order, with a short date (or null). */
  events: readonly { id: string; name: string; date: string | null }[];
};

/**
 * "Switch event", in the event's title row (ADR-080): the wedding's events, where another event
 * opens on the same tool when the member has it, otherwise on Venue, and the list says so. The
 * control is as wide as its label, so it shares a phone's row with Edit event. The list opens over
 * the page, so choosing an event never pushes the tool down, on whichever side of the control has
 * room; Escape or a click elsewhere closes it. Nothing to switch to with a single event. Every
 * choice is a link with its own URL, so Back, bookmarks and a direct link work, and a `back` origin
 * rides along.
 */
export function EventChooser(props: ChooserProps) {
  if (props.events.length < 2) return null;
  return (
    // Reading `back` needs the request query; until it is available the links simply omit it.
    <Suspense fallback={<EventList {...props} back={null} />}>
      <EventListWithBack {...props} />
    </Suspense>
  );
}

function EventListWithBack(props: ChooserProps) {
  return <EventList {...props} back={useSearchParams().get("back")} />;
}

function EventList({ base, eventId, tabs, events, back }: ChooserProps & { back: string | null }) {
  const active = useSelectedLayoutSegment() ?? "";
  const eventPath = `${base}/plan/events/${eventId}`;
  const toolLabel = activeToolLabel(tabs, active);
  const fallback = switchFallbackNote(tabs, active);
  const ref = useRef<HTMLDetailsElement>(null);
  const [alignEnd, setAlignEnd] = useState(false);
  // Chosen on the click that opens it, before the list is drawn: near the right edge, the list
  // (18rem, or the screen less 2rem) lines up with the control's right side instead, if it fits.
  const place = () => {
    const details = ref.current;
    if (!details || details.open) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const screen = document.documentElement.clientWidth;
    const width = Math.min(18 * rem, screen - 2 * rem);
    const { left, right } = details.getBoundingClientRect();
    // Only when it then fits: on a narrow phone the control is at the left, and the list stays.
    setAlignEnd(left + width > screen - rem && right - width >= rem);
  };

  // Bound again whenever the disclosure is remounted (another event or tool, see its key).
  useEffect(() => {
    const details = ref.current;
    if (!details) return;
    const onPointer = (event: PointerEvent) => {
      if (details.open && !details.contains(event.target as Node)) details.open = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !details.open) return;
      details.open = false;
      details.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    details.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      details.removeEventListener("keydown", onKey);
    };
  }, [eventId, active]);

  return (
    <details
      // Remounted per event and tool, so it is closed again after choosing.
      key={`event:${eventId}:${active}`}
      ref={ref}
      className="relative"
      data-testid="event-chooser"
    >
      <summary
        onClick={place}
        className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-control border border-border-control bg-surface px-3 text-body-sm font-semibold whitespace-nowrap [&::-webkit-details-marker]:hidden"
      >
        Switch event
        <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
      </summary>
      <div
        className={cn(
          "absolute top-full z-30 mt-1 max-h-[min(24rem,60vh)] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-card border border-border-hairline bg-surface p-1 shadow-ambient-md",
          alignEnd ? "right-0" : "left-0",
        )}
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
      </div>
    </details>
  );
}

/**
 * The tool switcher above the panel (RD-05E): from 768px a row of tabs; below 768px the row would
 * wrap under the bottom bar, so a labeled chooser ("Section: Seating") lists them instead. The event
 * itself is switched in the title row (`EventChooser`). Every choice is a link with its own URL, and
 * a `back` origin rides along.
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

function Switcher({ base, eventId, eventName, tabs, back }: Props & { back: string | null }) {
  const active = useSelectedLayoutSegment() ?? "";
  const eventPath = `${base}/plan/events/${eventId}`;
  const toolLabel = activeToolLabel(tabs, active);
  const navLabel = `${eventName} sections`;

  return (
    <div data-testid="event-switcher">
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
          <span className="block text-label-lg text-ink-muted md:inline md:text-body-md">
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
