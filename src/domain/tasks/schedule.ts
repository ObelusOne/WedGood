/**
 * Task scheduling rules (docs/07-DOMAIN-RULES.md "Tasks, dates and timeline").
 * `relative` tasks follow the wedding date through a day offset; `fixed` tasks
 * (manual tasks, or relative tasks whose date a person edited) never move
 * unless a person edits them. Pure and framework-free.
 */
import { addDays, parseDateOnly, type DateOnly } from "@/domain/dates/date-only";

export type DateKind = "fixed" | "relative";

export type ScheduledTask = {
  id: string;
  title: string;
  status: "open" | "done";
  dateKind: DateKind;
  /** Signed days from the wedding date; present for relative tasks. */
  offsetDays: number | null;
  dueDate: string | null;
  version: number;
};

/** Due date a relative task should have for a wedding date; null when unscheduled. */
export function relativeDueDate(weddingDate: string | null, offsetDays: number): DateOnly | null {
  if (weddingDate === null) return null;
  return addDays(parseDateOnly(weddingDate), offsetDays);
}

export type ReschedulePreview = {
  /** Open relative tasks whose stored date differs from the wedding-date rule. */
  moves: { task: ScheduledTask; from: string | null; to: string | null }[];
  /** Tasks the change will not touch, with the reason. */
  unchanged: { fixed: number; completed: number; alreadyCurrent: number };
  /**
   * Open tasks with a date a person chose (a contract or payment deadline, say), by date. Shown
   * beside the moves so the couple can see they stay where they are.
   */
  kept: ScheduledTask[];
};

/**
 * What would change if flexible tasks followed the current wedding date. Fixed
 * and completed tasks are never moved. Nothing is applied here; a person
 * reviews the moves first.
 */
export function previewReschedule(
  weddingDate: string | null,
  tasks: readonly ScheduledTask[],
): ReschedulePreview {
  const moves: ReschedulePreview["moves"] = [];
  const unchanged = { fixed: 0, completed: 0, alreadyCurrent: 0 };
  const kept: ScheduledTask[] = [];
  for (const task of tasks) {
    if (task.dateKind === "fixed") {
      unchanged.fixed += 1;
      if (task.status === "open" && task.dueDate !== null) kept.push(task);
      continue;
    }
    if (task.status === "done") {
      unchanged.completed += 1;
      continue;
    }
    const target = task.offsetDays === null ? null : relativeDueDate(weddingDate, task.offsetDays);
    if (task.offsetDays === null || target === task.dueDate) {
      unchanged.alreadyCurrent += 1;
      continue;
    }
    moves.push({ task, from: task.dueDate, to: target });
  }
  kept.sort((a, b) => (a.dueDate! < b.dueDate! ? -1 : a.dueDate! > b.dueDate! ? 1 : 0));
  return { moves, unchanged, kept };
}

/** What a person saw on the review page: the wedding date it used and each proposed move. */
export type ReviewedReschedule = {
  weddingDate: string | null;
  moves: readonly { id: string; version: number; to: string | null }[];
};

/**
 * True only when the review still describes what applying would do: the same wedding date and
 * exactly the same tasks, versions and new dates. Otherwise the preview is stale (the date changed
 * again, a task was edited, completed or added) and must be reviewed again (RD-03C).
 */
export function reviewIsCurrent(
  reviewed: ReviewedReschedule,
  weddingDate: string | null,
  current: ReschedulePreview,
): boolean {
  if (reviewed.weddingDate !== weddingDate) return false;
  if (reviewed.moves.length !== current.moves.length) return false;
  const now = new Map(current.moves.map((m) => [m.task.id, m]));
  return reviewed.moves.every((r) => {
    const m = now.get(r.id);
    return m !== undefined && m.task.version === r.version && m.to === r.to;
  });
}
