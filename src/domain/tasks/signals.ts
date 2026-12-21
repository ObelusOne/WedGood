/**
 * The checklist follows real progress (FLOW-5, ADR-050). Each suggested task can open the tool that
 * does it, and some can tell from the wedding's data that they look done. The app only suggests;
 * the couple marks a task complete. Pure; keyed by the template's stable keys.
 */

export type TaskTool = { label: string; path: string };

/** Where each suggested task is done. Paths are under the workspace, without a leading slash. */
export const TASK_TOOLS: Readonly<Record<string, TaskTool>> = {
  "decide-budget": { label: "Set your budget", path: "settings/event" },
  "draft-guest-list": { label: "Open the guest list", path: "guests" },
  "choose-season-and-dates": { label: "Add your date", path: "settings/event" },
  "tour-venues": { label: "See your venues", path: "discover/venues" },
  "book-venue": { label: "Compare venues", path: "discover/venues" },
  "shortlist-photographer": {
    label: "See photographers",
    path: "discover/vendors?category=photographer",
  },
  "shortlist-caterer": { label: "See caterers", path: "discover/vendors?category=caterer" },
  "choose-officiant": { label: "See officiants", path: "discover/vendors?category=officiant" },
  "book-music": { label: "See music", path: "discover/vendors?category=music" },
  "plan-attire": { label: "See attire", path: "discover/vendors?category=attire" },
  "plan-florals-decor": { label: "See florists", path: "discover/vendors?category=florist" },
  "plan-accommodation": { label: "Open lodging", path: "plan/lodging" },
  "finalize-guest-list": { label: "Open the guest list", path: "guests" },
  "send-invitations": { label: "Open invitations", path: "guests/invitations" },
  "menu-tasting": { label: "Open meals", path: "plan/meals" },
  "rsvp-deadline": { label: "See replies", path: "guests/invitations" },
  "seating-plan": { label: "Open seating", path: "seating" },
  "share-day-of-timeline": { label: "Open the wedding day", path: "plan/day-of" },
};

export type ProgressFacts = {
  hasDate: boolean;
  hasBudgetTarget: boolean;
  /** Null when this person may not see guest figures; guest tasks then never look done. */
  guests: { onList: number; invited: number; replied: number } | null;
  /** Kinds chosen or booked: "venue" or a vendor category. */
  decided: ReadonlySet<string>;
  /** Kinds booked (a recorded commitment). */
  booked: ReadonlySet<string>;
  /** Food is settled: covered by a chosen or booked record, or the couple's own answer. */
  foodSettled: boolean;
};

/** Why a suggested task looks done, in the couple's words; null when the data doesn't say so. */
export function looksDoneReason(templateKey: string, f: ProgressFacts): string | null {
  const decided = (kind: string, what: string) => (f.decided.has(kind) ? what : null);
  switch (templateKey) {
    case "decide-budget":
      return f.hasBudgetTarget ? "Your budget target is set." : null;
    case "choose-season-and-dates":
      return f.hasDate ? "Your wedding date is set." : null;
    case "draft-guest-list":
      return f.guests && f.guests.onList > 0 ? "Your guest list has started." : null;
    case "tour-venues":
      return decided("venue", "You've chosen a venue.");
    case "book-venue":
      return f.booked.has("venue")
        ? "Your venue is booked."
        : decided("venue", "You've chosen a venue.");
    case "shortlist-photographer":
      return f.decided.has("photographer") || f.decided.has("videographer")
        ? "You've chosen a photographer or videographer."
        : null;
    case "shortlist-caterer":
      return f.foodSettled ? "Food is taken care of." : null;
    case "choose-officiant":
      return decided("officiant", "You've chosen an officiant.");
    case "book-music":
      return decided("music", "You've chosen your music.");
    case "plan-attire":
      return decided("attire", "You've chosen attire.");
    case "plan-florals-decor":
      return decided("florist", "You've chosen a florist.");
    case "send-invitations":
      return f.guests && f.guests.invited > 0 ? "Invitations have gone out." : null;
    case "rsvp-deadline":
      return f.guests && f.guests.invited > 0 && f.guests.replied >= f.guests.invited
        ? "Everyone invited has replied."
        : null;
    default:
      return null;
  }
}

export type TaskHint = {
  tool: TaskTool | null;
  /** Set when the data says the task looks done and the couple hasn't said "not yet". */
  looksDone: string | null;
};

export function taskHint(
  task: { templateKey: string | null; done: boolean; hintDismissed: boolean },
  facts: ProgressFacts,
): TaskHint {
  if (task.templateKey === null || task.done) return { tool: null, looksDone: null };
  return {
    tool: TASK_TOOLS[task.templateKey] ?? null,
    looksDone: task.hintDismissed ? null : looksDoneReason(task.templateKey, facts),
  };
}

/**
 * Which open tasks the wedding's data says look done, with the reason (RF-01C). Home and the
 * checklist use this one list, so a task that looks done is never called overdue on one and
 * "looks done" on the other. A task the couple answered "not yet" is left out. Nothing here
 * completes a task.
 */
export function looksDoneTasks(
  tasks: readonly {
    id: string;
    templateKey: string | null;
    status: "open" | "done";
    hintDismissed: boolean;
  }[],
  facts: ProgressFacts,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of tasks) {
    const { looksDone } = taskHint(
      { templateKey: t.templateKey, done: t.status === "done", hintDismissed: t.hintDismissed },
      facts,
    );
    if (looksDone) out.set(t.id, looksDone);
  }
  return out;
}
