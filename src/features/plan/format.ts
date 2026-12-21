import type { TaskBucket } from "@/domain/tasks/summary";
import {
  daysBetween,
  formatDateOnly,
  parseDateOnly,
  type DateOnly,
} from "@/domain/dates/date-only";

const SHORT: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };

export function shortDate(date: string): string {
  return formatDateOnly(parseDateOnly(date), "en-US", SHORT);
}

/** "Due Mar 3, 2027 · in 12 days", "Overdue since Mar 3, 2027", or "No date yet". Never guesses a date. */
export function dueLabel(dueDate: string | null, today: DateOnly, done = false): string {
  if (dueDate === null) return "No date yet";
  const text = shortDate(dueDate);
  if (done) return `Was due ${text}`;
  const days = daysBetween(today, parseDateOnly(dueDate));
  if (days < 0) return `Overdue since ${text}`;
  if (days === 0) return `Due today, ${text}`;
  if (days === 1) return `Due tomorrow, ${text}`;
  return `Due ${text}`;
}

/** True only for an open task with a date before today; undated tasks are never overdue. */
export function isOverdue(dueDate: string | null, today: DateOnly, done = false): boolean {
  return !done && dueDate !== null && daysBetween(today, parseDateOnly(dueDate)) < 0;
}

/**
 * How a task's date reads and how loudly (RF-01D, D3). Red ("danger") is only for a fixed deadline
 * that has passed. A suggested date that slipped is "pending"; one that had passed before the task
 * was added is calm. Done tasks, undated tasks and tasks that look done never have a tone.
 */
export function taskDateStanding(
  bucket: TaskBucket,
  dueDate: string | null,
  today: DateOnly,
  done = false,
  looksDone = false,
): { label: string; tone: "danger" | "pending" | "calm" } {
  const label = dueLabel(dueDate, today, done);
  if (done || dueDate === null) return { label, tone: "calm" };
  // The data says the work is done, so the date isn't a reproach (RF-01C); the row's "Looks done"
  // line carries the rest.
  if (looksDone && (bucket === "overdue" || bucket === "pastSuggested" || bucket === "catchUp")) {
    return { label: `Date was ${shortDate(dueDate)}`, tone: "calm" };
  }
  if (bucket === "overdue") return { label, tone: "danger" };
  if (bucket === "pastSuggested") {
    return { label: `Past suggested date, ${shortDate(dueDate)}`, tone: "pending" };
  }
  if (bucket === "catchUp") return { label: `Suggested for ${shortDate(dueDate)}`, tone: "calm" };
  return { label, tone: "calm" };
}
