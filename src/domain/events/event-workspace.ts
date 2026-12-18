/**
 * The compact event workspace (RD-05E, docs/04-UX-FLOWS.md "Guests to events" and "Keep event choice
 * local to event work"): which tool is open, where each tool and each other event links, and which
 * facts stay in view while the rest of the event's details are folded away.
 *
 * Pure: the layout passes what the member may see; nothing here reads data or decides permissions.
 */
import { cleanPlanBack, withBack } from "@/domain/tasks/return-path";
import { fitSentence, type Fit } from "./location";

/** One tool of the event page. `segment` is the child route ("" is the event's own page, Venue). */
export type EventTool = { segment: string; label: string };

/** Labels of every event tool route, including those a member may not have in their chooser. */
export const EVENT_TOOL_LABELS: Readonly<Record<string, string>> = {
  "": "Venue",
  vendors: "Vendors",
  guests: "Guests",
  meals: "Meals",
  seating: "Seating",
  agenda: "Agenda",
  budget: "Budget",
  shuttles: "Shuttles",
};

/** The open tool's label, even when it is not one the member can pick (a direct link). */
export function activeToolLabel(tools: readonly EventTool[], segment: string): string {
  return tools.find((t) => t.segment === segment)?.label ?? EVENT_TOOL_LABELS[segment] ?? "Venue";
}

/** A tool's URL for this event, carrying a cleaned `back` so the way up survives switching. */
export function eventToolHref(eventPath: string, segment: string, back: string | null): string {
  const href = segment ? `${eventPath}/${segment}` : eventPath;
  const kept = cleanPlanBack(back);
  return kept ? withBack(href, kept) : href;
}

/**
 * Where another event opens: the same tool when the member has it, otherwise the event's Venue.
 * `kept` says which, so the chooser can explain the fallback without naming anything restricted.
 */
export function switchEventHref({
  base,
  eventId,
  segment,
  tools,
  back,
}: {
  base: string;
  eventId: string;
  segment: string;
  tools: readonly EventTool[];
  back: string | null;
}): { href: string; kept: boolean } {
  const kept = tools.some((t) => t.segment === segment);
  return {
    href: eventToolHref(`${base}/plan/events/${eventId}`, kept ? segment : "", back),
    kept,
  };
}

/** The sentence shown when the open tool can't follow to another event; null when it can. */
export function switchFallbackNote(tools: readonly EventTool[], segment: string): string | null {
  if (tools.some((t) => t.segment === segment)) return null;
  return `${activeToolLabel(tools, segment)} isn't one of your tools, so other events open on Venue.`;
}

/**
 * Conflicts that stay in view while the details are folded: the room is short for the planning
 * number, or the chosen venue or space has since been removed from the saved venues. An unknown
 * capacity or count is not a conflict and says nothing here.
 */
export function eventConflicts({
  fit,
  staleVenue,
  staleSpace,
}: {
  fit: Fit;
  staleVenue: boolean;
  staleSpace: boolean;
}): string[] {
  const out: string[] = [];
  if (fit.state === "short") out.push(fitSentence(fit));
  if (staleVenue) out.push("The venue is no longer in your saved venues");
  else if (staleSpace) out.push("The space is no longer at this venue");
  return out;
}

/**
 * The folded details' short current value: where the event is held (or that it isn't chosen yet),
 * and how many open to-dos it has. Missing information is named, never left out.
 */
export function eventDetailsSummary({
  venue,
  space,
  tentative,
  openTodos,
}: {
  venue: string | null;
  space: string | null;
  tentative: boolean;
  openTodos: number;
}): string {
  const where = venue
    ? `${[venue, space].filter(Boolean).join(" · ")}${tentative ? " (tentative)" : ""}`
    : "No venue yet";
  const todos =
    openTodos === 0 ? null : openTodos === 1 ? "1 open to-do" : `${openTodos} open to-dos`;
  return [where, todos].filter(Boolean).join(" · ");
}
