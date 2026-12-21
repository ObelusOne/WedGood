import { todayInZone } from "@/domain/dates/date-only";
import type { ScheduledTask } from "@/domain/tasks/schedule";
import type { SummaryTask } from "@/domain/tasks/summary";
import type { TaskRecord } from "@/server/plan/queries";

export const toScheduled = (t: TaskRecord): ScheduledTask => ({
  id: t.id,
  title: t.title,
  status: t.status,
  dateKind: t.dateKind,
  offsetDays: t.offsetDays,
  dueDate: t.dueDate,
  version: t.version,
});

/** `timeZone` is the wedding's: "added today" means today where the couple is (RF-01D). */
export const toSummary = (t: TaskRecord, timeZone: string): SummaryTask => ({
  id: t.id,
  title: t.title,
  status: t.status,
  dueDate: t.dueDate,
  order: t.sortOrder,
  dateKind: t.dateKind,
  addedOn: addedOn(t.createdAt, timeZone),
});

/** The day an instant falls on in a zone, or null when the instant can't be read. */
export function addedOn(createdAt: string, timeZone: string): string | null {
  const at = new Date(createdAt);
  return Number.isNaN(at.getTime()) ? null : todayInZone(timeZone, at);
}
