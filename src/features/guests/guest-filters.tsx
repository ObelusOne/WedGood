"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { FilterBar, type FilterChip } from "@/components/ui/filter-bar";
import { ScopeSelect } from "@/components/ui/scope-select";
import { SelectField } from "@/components/ui/select-field";
import { PRIORITY_TIERS, TIER_LABELS, isPriorityTier } from "@/domain/guests/priority";
import {
  OVERALL_REPLY_FILTERS,
  OVERALL_REPLY_LABELS,
  REPLY_FILTERS,
  REPLY_FILTER_LABELS,
  isOverallReplyFilter,
  type OverallReplyFilter,
  type ReplyFilter,
} from "@/domain/guests/replies";

/**
 * The guest list's toolbar, in the shared filter bar: search, the event whose replies to show
 * (scope, always in view), Filters and View. Filters apply as you type or choose and show as
 * removable chips (see FilterBar). Clear filters keeps the event, archive state, view and sort.
 */
export function GuestFilters({
  base,
  q,
  age,
  tag,
  priority = "",
  side = "",
  party = "",
  sides = [],
  on = "",
  listsShown = false,
  allTags,
  events,
  event,
  reply,
  asksMeal,
  anyNotSent = false,
  showArchived,
  presentation,
  clearHref,
  view,
}: {
  base: string;
  q: string;
  age: string;
  tag: string;
  /** Priority tier (ADR-073), "none" for not set, or "" for any. */
  priority?: string;
  /** A side's id (ADR-077), "none" for no side, or "" for any. */
  side?: string;
  /** "yes" or "no" for the wedding party, or "" for anyone. */
  party?: string;
  sides?: readonly { id: string; name: string }[];
  /** "On the guest list for" (ADR-075): an event's id, "none" for no event, or "" for any. */
  on?: string;
  /** Event guest lists can be filtered (there are events and this is not the archive). */
  listsShown?: boolean;
  allTags: readonly string[];
  /** Events the replies can be shown for. Empty hides the selector. */
  events: readonly { id: string; name: string }[];
  event: string;
  /** With an event chosen, that event's filters; with none, the across-all-events ones. */
  reply: ReplyFilter | OverallReplyFilter | "";
  /** The chosen event offers meal choices; otherwise "without a meal" is not offered. */
  asksMeal: boolean;
  /** Someone's invitation is prepared and not sent (ADR-078); otherwise that choice is not offered. */
  anyNotSent?: boolean;
  showArchived: boolean;
  /** How the list is shown for this visit (`layout`, `spacing`, `sort`, `dir`), kept throughout. */
  presentation: Readonly<Record<string, string | undefined>>;
  /** The list with every filter dropped and scope, archive state and presentation kept. */
  clearHref: string;
  /** The View control. */
  view?: ReactNode;
}) {
  const action = `${base}/guests`;
  // The event is a visible field of the form itself, so it is not a hidden kept value.
  const keep = { view: showArchived ? "archived" : null, ...presentation };
  const current: Record<string, string | null | undefined> = {
    ...keep,
    q,
    event,
    reply,
    age,
    tag,
    priority,
    side,
    party,
    on,
  };
  const href = (...drop: string[]) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(current)) if (v && !drop.includes(k)) params.set(k, v);
    // "Without a meal" and "not seated" belong to one event, so they go with it.
    if (!params.has("event") && !isOverallReplyFilter(params.get("reply"))) params.delete("reply");
    return params.size ? `${action}?${params}` : action;
  };
  const replyLabel =
    reply === ""
      ? ""
      : isOverallReplyFilter(reply)
        ? OVERALL_REPLY_LABELS[reply]
        : REPLY_FILTER_LABELS[reply];
  const chips: FilterChip[] = [
    replyLabel && { key: "reply", label: replyLabel, href: href("reply") },
    age && { key: "age", label: age === "child" ? "Children" : "Adults", href: href("age") },
    tag && { key: "tag", label: `Tag: ${tag}`, href: href("tag") },
    on !== "" && {
      key: "on",
      label:
        on === "none"
          ? "On no event"
          : `On: ${events.find((e) => e.id === on)?.name ?? "an event"}`,
      href: href("on"),
    },
    isPriorityTier(priority) && {
      key: "priority",
      label: `Priority: ${TIER_LABELS[priority]}`,
      href: href("priority"),
    },
    side !== "" && {
      key: "side",
      label:
        side === "none" ? "No side" : `Side: ${sides.find((s) => s.id === side)?.name ?? "a side"}`,
      href: href("side"),
    },
    party !== "" && {
      key: "party",
      label: party === "yes" ? "In the wedding party" : "Not in the wedding party",
      href: href("party"),
    },
  ].filter((c): c is FilterChip => typeof c === "object" && c !== null);

  return (
    <FilterBar
      action={action}
      label="Filter guests"
      search={{
        name: "q",
        label: "Search by name or email",
        placeholder: "Search guests",
        defaultValue: q,
      }}
      keep={keep}
      chips={chips}
      clearHref={clearHref}
      prepare={dropMismatchedReply}
      scope={
        events.length > 0 ? (
          <ScopeSelect
            label="Show replies for"
            name="event"
            defaultValue={event}
            className="w-full sm:w-auto sm:max-w-xs"
          >
            <option value="">All events</option>
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </ScopeSelect>
        ) : undefined
      }
      view={view}
    >
      <div
        className={cn(
          "grid items-start gap-3 sm:grid-cols-2",
          events.length > 0 ? "lg:grid-cols-4" : "lg:grid-cols-3",
        )}
      >
        {events.length > 0 && (
          <>
            <SelectField label="Reply" name="reply" defaultValue={reply}>
              <option value="">Any reply</option>
              {event === ""
                ? OVERALL_REPLY_FILTERS.filter(
                    (f) => f !== "not_sent" || anyNotSent || reply === f,
                  ).map((f) => (
                    <option key={f} value={f}>
                      {OVERALL_REPLY_LABELS[f]}
                    </option>
                  ))
                : REPLY_FILTERS.filter(
                    (f) =>
                      (asksMeal || f !== "no_meal") &&
                      (f !== "not_sent" || anyNotSent || reply === f),
                  ).map((f) => (
                    <option key={f} value={f}>
                      {REPLY_FILTER_LABELS[f]}
                    </option>
                  ))}
            </SelectField>
          </>
        )}
        <SelectField label="Adult or child" name="age" defaultValue={age}>
          <option value="">Everyone</option>
          <option value="adult">Adults</option>
          <option value="child">Children</option>
        </SelectField>
        {listsShown && events.length > 0 && (
          <SelectField label="On the guest list for" name="on" defaultValue={on}>
            <option value="">Any event or none</option>
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
            <option value="none">No event yet</option>
          </SelectField>
        )}
        <SelectField label="Priority" name="priority" defaultValue={priority}>
          <option value="">Any priority</option>
          {PRIORITY_TIERS.map((t) => (
            <option key={t} value={t}>
              {TIER_LABELS[t]}
            </option>
          ))}
        </SelectField>
        {sides.length > 0 && (
          <SelectField label="Side" name="side" defaultValue={side}>
            <option value="">Any side</option>
            {sides.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            <option value="none">No side</option>
          </SelectField>
        )}
        <SelectField label="Wedding party" name="party" defaultValue={party}>
          <option value="">Anyone</option>
          <option value="yes">In the wedding party</option>
          <option value="no">Not in the wedding party</option>
        </SelectField>
        <SelectField label="Tag" name="tag" defaultValue={tag}>
          <option value="">All tags</option>
          {allTags.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </SelectField>
      </div>
    </FilterBar>
  );
}

/** "Without a meal" and "not seated" belong to one event, so they don't survive choosing none. */
function dropMismatchedReply(params: URLSearchParams) {
  if (!params.has("event") && !isOverallReplyFilter(params.get("reply"))) params.delete("reply");
}
