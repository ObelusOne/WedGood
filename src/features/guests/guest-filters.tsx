"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { FilterBar, type FilterChip } from "@/components/ui/filter-bar";
import { ScopeSelect } from "@/components/ui/scope-select";
import { SelectField } from "@/components/ui/select-field";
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
  allTags,
  events,
  event,
  reply,
  asksMeal,
  showArchived,
  presentation,
  clearHref,
  view,
}: {
  base: string;
  q: string;
  age: string;
  tag: string;
  allTags: readonly string[];
  /** Events the replies can be shown for. Empty hides the selector. */
  events: readonly { id: string; name: string }[];
  event: string;
  /** With an event chosen, that event's filters; with none, the across-all-events ones. */
  reply: ReplyFilter | OverallReplyFilter | "";
  /** The chosen event offers meal choices; otherwise "without a meal" is not offered. */
  asksMeal: boolean;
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
  const current: Record<string, string | null | undefined> = { ...keep, q, event, reply, age, tag };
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
          events.length > 0 ? "lg:grid-cols-3" : "lg:grid-cols-2",
        )}
      >
        {events.length > 0 && (
          <>
            <SelectField label="Reply" name="reply" defaultValue={reply}>
              <option value="">Any reply</option>
              {event === ""
                ? OVERALL_REPLY_FILTERS.map((f) => (
                    <option key={f} value={f}>
                      {OVERALL_REPLY_LABELS[f]}
                    </option>
                  ))
                : REPLY_FILTERS.filter((f) => asksMeal || f !== "no_meal").map((f) => (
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
