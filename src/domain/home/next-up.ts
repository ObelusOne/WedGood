import type { AttentionItem } from "@/domain/attention/attention";
import { addDays, formatDateOnly, parseDateOnly, type DateOnly } from "@/domain/dates/date-only";
import { formatMinor } from "@/domain/money/money";
import type { HomeAction, HomeActionId } from "@/domain/home/next-actions";
import { JOURNEY_ORDER, type JourneyKey, type JourneyStep } from "@/domain/home/journey";
import { TASK_TOOLS } from "@/domain/tasks/signals";
import { bucketFor } from "@/domain/tasks/summary";

/**
 * Home's Next up (RD-03A, 04-UX-FLOWS "Four reference screens"). Reminders, checklist tasks, setup
 * prompts and the planning journey each suggest things to do; several can mean the same thing (an
 * overdue deposit is a reminder, the journey's "Past due" link and the money step). This merges
 * them into one ordered list:
 *
 * 0. a confirmed overdue payment or invoice,
 * 1. other urgent reminders, tasks past a fixed deadline and checklist dates to review,
 * 2. other reminders, suggested dates that slipped, tasks due within a month and cancellations,
 * 3. missing setup and the journey's current step, in journey order (ADR-074),
 * 4. the rest of the checklist: undated, later, "Catch up" (a suggested date that had passed when
 *    the task was added, RF-01D) and tasks the wedding's data says look done (RF-01C).
 *
 * Within a tier the earliest deadline comes first (undated last), then the source's own order, then
 * the target, so the result never flickers. Suggestions for the same record and action are combined
 * and keep the earliest deadline. Nothing here completes a task or guesses a date. Pure.
 */

export type NextUpTask = {
  id: string;
  title: string;
  status: "open" | "done";
  dueDate: string | null;
  /** Position in the checklist, for undated tasks. */
  order: number;
  templateKey: string | null;
  /** Suggested (follows the wedding date) or fixed (a deadline). Left out means fixed. */
  dateKind?: "relative" | "fixed";
  /** The day it was added, in the wedding's time zone. */
  addedOn?: string | null;
  /** Why the wedding's data says it looks done (`looksDoneReason`), when it does. */
  looksDone?: string | null;
};

/** A cancelled booking whose final amount isn't confirmed. Never a bill (RD-01A). */
export type NextUpCancellation = {
  commitmentId: string;
  title: string;
  heldMinor: number;
  currency: string;
};

export type NextUpInput = {
  today: DateOnly;
  /** Reminders this member may see, dismissals already applied. */
  attention: readonly AttentionItem[];
  tasks: readonly NextUpTask[];
  /** Setup prompts this member can act on (`nextActions`); its overdue summary is ignored. */
  setup: readonly HomeAction[];
  /** The journey with actions already limited to what this member may do. */
  journey: readonly JourneyStep[];
  /** Pass only to members who manage the budget. */
  cancellations: readonly NextUpCancellation[];
  /** Checklist dates waiting for review after a date change; 0 for members who can't edit. */
  datesToReview: number;
  /** Shown when nothing else is suggested. */
  nextEvent: { id: string; name: string; localDate: string } | null;
};

export type NextUpTier = 0 | 1 | 2 | 3 | 4 | 5;

export type NextUpItem = {
  /** The record and action; suggestions with the same target are one. */
  target: string;
  tier: NextUpTier;
  /** The earliest deadline among the combined suggestions. */
  deadline: string | null;
  title: string;
  reason: string;
  cta: string;
  /** Path under the workspace, without a leading slash. */
  path: string;
  /** Set inline on Home rather than by navigating. */
  inline?: "budget" | "guests";
  /** Reminder keys this suggestion stands for, so the Needs attention card doesn't repeat them. */
  attentionKeys: string[];
};

export type NextUp = {
  lead: NextUpItem | null;
  followUps: NextUpItem[];
  /** Reminder keys already shown in Next up. */
  shownAttention: ReadonlySet<string>;
  /** Suggestions not shown, so the full lists stay one step away. */
  remaining: number;
};

export const NEXT_UP_FOLLOW_UPS = 2;
/** Tasks due this many days ahead count as dated work; later ones wait behind setup. */
export const TASK_SOON_DAYS = 30;

const SETUP_TARGETS: Readonly<Record<string, string>> = {
  "set-date": "settings:date",
  "start-checklist": "checklist",
  "set-budget": "settings:budget",
  "set-guest-target": "settings:guests",
  "add-venue": "venue",
  "add-guests": "guest-list",
};

/**
 * The journey step each setup prompt belongs to, so missing setup and the journey's current step
 * follow one order (ADR-074): the basics and the checklist, your events, the guest list, then the
 * venue and date.
 */
const SETUP_STEPS: Readonly<Record<Exclude<HomeActionId, "overdue">, JourneyKey>> = {
  "set-budget": "basics",
  "set-guest-target": "basics",
  "start-checklist": "basics",
  "add-guests": "guestList",
  "add-venue": "venue",
  "set-date": "venue",
};

/** Within tier 3: a step's setup prompts in their own order, then the step itself. */
const journeyOrder = (key: JourneyKey, within: number) => JOURNEY_ORDER.indexOf(key) * 10 + within;

/** Suggested tasks that mean the same as a setup prompt or a journey step. */
const TASK_TARGETS: Readonly<Record<string, string>> = {
  "choose-season-and-dates": "settings:date",
  "decide-budget": "settings:budget",
  "draft-guest-list": "guest-list",
  "tour-venues": "venue",
  "book-venue": "venue",
  "send-invitations": "invite",
  "rsvp-deadline": "replies",
  "share-day-of-timeline": "day-of",
};

export function taskTarget(task: Pick<NextUpTask, "id" | "templateKey">): string {
  const key = task.templateKey;
  if (key) {
    const known = TASK_TARGETS[key];
    if (known) return known;
    const category = TASK_TOOLS[key]?.path.match(/^discover\/vendors\?category=([\w-]+)$/)?.[1];
    if (category) return `vendor:${category}`;
  }
  return `task:${task.id}`;
}

export function attentionTarget(item: AttentionItem): string {
  switch (item.kind) {
    case "payment_due":
      // The path names the booking; every installment on it is one "pay this booking".
      return `pay:${item.path.split("/").pop() ?? item.subjectId}`;
    case "chosen_unbooked":
      return `book:${item.subjectId}`;
    default:
      return `${item.kind}:${item.subjectId}`;
  }
}

const longDate = (iso: string) => formatDateOnly(parseDateOnly(iso));

type Candidate = NextUpItem & { order: number };

function candidates(input: NextUpInput): Candidate[] {
  const out: Candidate[] = [];
  const today = input.today;

  input.attention.forEach((a, i) => {
    const money = a.kind === "payment_due" || a.kind === "invoice_due";
    const overdue = a.dueOn !== null && a.dueOn < today;
    out.push({
      target: attentionTarget(a),
      tier: money && overdue ? 0 : a.severity === "action" ? 1 : 2,
      deadline: a.dueOn,
      title: a.title,
      reason: a.detail,
      cta: a.cta,
      path: a.path,
      attentionKeys: [a.key],
      order: i,
    });
  });

  if (input.datesToReview > 0) {
    const n = input.datesToReview;
    out.push({
      target: "review-dates",
      tier: 1,
      deadline: null,
      title: "Your wedding date changed",
      reason: `${n} checklist ${n === 1 ? "date needs" : "dates need"} review. Nothing moves until you confirm.`,
      cta: "Review the new dates",
      path: "plan/review-dates",
      attentionKeys: [],
      order: 0,
    });
  }

  const soon = addDays(today, TASK_SOON_DAYS);
  input.tasks.forEach((t) => {
    if (t.status !== "open") return;
    const due = t.dueDate;
    const bucket = bucketFor(
      {
        id: t.id,
        title: t.title,
        status: t.status,
        dueDate: due,
        order: t.order,
        ...(t.dateKind && { dateKind: t.dateKind }),
        addedOn: t.addedOn ?? null,
      },
      today,
    );
    // The data says it's done, so it isn't late: the couple only has to confirm it (RF-01C).
    const looksDone = t.looksDone ?? null;
    let tier: NextUpTier = due === null ? 4 : due <= soon ? 2 : 4;
    let reason =
      due === null
        ? "On your checklist, no date yet."
        : bucket === "upcoming"
          ? `Due ${longDate(due)}.`
          : "";
    if (looksDone) {
      tier = 4;
      reason = `Looks done. ${looksDone} Mark it complete when you're ready.`;
    } else if (bucket === "overdue") {
      tier = 1;
      reason = `Overdue since ${longDate(due!)}.`;
    } else if (bucket === "pastSuggested") {
      tier = 2;
      reason = `Past its suggested date, ${longDate(due!)}.`;
    } else if (bucket === "catchUp") {
      tier = 4;
      reason = `Suggested for ${longDate(due!)}, before you started. No rush.`;
    }
    out.push({
      target: taskTarget(t),
      tier,
      deadline: due,
      title: t.title,
      reason,
      cta: looksDone ? "Review in checklist" : "Open in checklist",
      path: `plan#task-${t.id}`,
      attentionKeys: [],
      order: t.order,
    });
  });

  input.cancellations.forEach((c, i) => {
    out.push({
      target: `cancel:${c.commitmentId}`,
      tier: 2,
      deadline: null,
      title: `${c.title}: cancellation amount not confirmed`,
      reason: `We're keeping ${formatMinor(c.heldMinor, c.currency)} in your forecast until you know the final amount. Nothing is due.`,
      cta: "Review cancellation",
      path: `plan/budget/bookings/${c.commitmentId}`,
      attentionKeys: [],
      order: i,
    });
  });

  input.setup.forEach((s, i) => {
    if (s.id === "overdue") return; // the overdue tasks themselves are listed
    out.push({
      target: SETUP_TARGETS[s.id] ?? `setup:${s.id}`,
      tier: 3,
      deadline: null,
      title: s.title,
      reason: s.reason,
      cta: s.cta,
      path: s.path,
      ...(s.inline && { inline: s.inline }),
      attentionKeys: [],
      order: journeyOrder(SETUP_STEPS[s.id], i),
    });
  });

  // The journey's current step, unless it is the basics: the setup prompts say that more precisely.
  const now = input.journey.find((s) => s.status === "now");
  if (now && now.key !== "basics" && now.action) {
    out.push({
      target: now.action.target,
      tier: 3,
      deadline: now.action.dueOn ?? null,
      title: now.label,
      reason: now.summary,
      cta: now.action.label,
      path: now.action.path,
      attentionKeys: [],
      order: journeyOrder(now.key, 9),
    });
  }
  return out;
}

const rank = (a: Candidate, b: Candidate): number => {
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (a.deadline !== b.deadline) {
    if (a.deadline === null) return 1;
    if (b.deadline === null) return -1;
    return a.deadline < b.deadline ? -1 : 1;
  }
  if (a.order !== b.order) return a.order - b.order;
  return a.target < b.target ? -1 : a.target > b.target ? 1 : 0;
};

/** Every suggestion, combined by target and in order. */
export function rankNextUp(input: NextUpInput): NextUpItem[] {
  const groups = new Map<string, Candidate[]>();
  for (const c of candidates(input)) {
    const group = groups.get(c.target);
    if (group) group.push(c);
    else groups.set(c.target, [c]);
  }
  const merged: Candidate[] = [];
  for (const group of groups.values()) {
    const [best, ...rest] = [...group].sort(rank);
    if (!best) continue;
    const dates = group.map((c) => c.deadline).filter((d): d is string => d !== null);
    const deadline = dates.length > 0 ? dates.reduce((m, d) => (d < m ? d : m)) : null;
    merged.push({
      ...best,
      deadline,
      attentionKeys: [...best.attentionKeys, ...rest.flatMap((c) => c.attentionKeys)],
    });
  }
  return merged.sort(rank).map((c): NextUpItem => {
    const item: NextUpItem = {
      target: c.target,
      tier: c.tier,
      deadline: c.deadline,
      title: c.title,
      reason: c.reason,
      cta: c.cta,
      path: c.path,
      attentionKeys: c.attentionKeys,
    };
    if (c.inline) item.inline = c.inline;
    return item;
  });
}

export function chooseNextUp(input: NextUpInput): NextUp {
  const ranked = rankNextUp(input);
  const event = input.nextEvent;
  if (ranked.length === 0 && event) {
    // Nothing due: the next event is the most useful thing to open.
    return {
      lead: {
        target: `event:${event.id}`,
        tier: 5,
        deadline: event.localDate,
        title: `Next: ${event.name}`,
        reason: `${longDate(event.localDate)}. Nothing else needs you right now.`,
        cta: "Open the event",
        path: `plan/events/${event.id}`,
        attentionKeys: [],
      },
      followUps: [],
      shownAttention: new Set(),
      remaining: 0,
    };
  }
  const shown = ranked.slice(0, 1 + NEXT_UP_FOLLOW_UPS);
  return {
    lead: shown[0] ?? null,
    followUps: shown.slice(1),
    shownAttention: new Set(shown.flatMap((i) => i.attentionKeys)),
    remaining: ranked.length - shown.length,
  };
}

/**
 * Whether Next up already leads with the journey's current step (same target), so "Your planning"
 * above it can name the step without repeating its sentence.
 */
export function leadsWithStep(nextUp: Pick<NextUp, "lead">, journey: readonly JourneyStep[]) {
  const now = journey.find((s) => s.status === "now");
  return !!now?.action && nextUp.lead?.target === now.action.target;
}
