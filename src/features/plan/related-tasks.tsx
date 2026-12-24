import { randomUUID } from "node:crypto";
import { CalendarClock, CalendarX } from "lucide-react";
import Link from "next/link";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { TrayButton } from "@/components/ui/tray";
import { todayInZone } from "@/domain/dates/date-only";
import { checklistPathFor, linkValue, type LinkGroup, type TaskLink } from "@/domain/tasks/links";
import { groupTasks, type TaskBucket } from "@/domain/tasks/summary";
import { cn } from "@/lib/cn";
import { hasCapability, type WorkspaceAccess } from "@/server/auth/workspace-guard";
import { createTask } from "@/server/plan/actions";
import { loadAssigneeOptions, loadTasks, type TaskRecord } from "@/server/plan/queries";
import { taskDateStanding } from "./format";
import { toSummary } from "./mappers";
import { TaskForm } from "./task-form";
import { TaskToggle } from "./task-toggle";

const link = "font-semibold text-action-emphasis underline underline-offset-4";

/**
 * The to-dos about one venue, vendor or event, shown on its own page (ADR-040): open ones first
 * (overdue, dated, undated), a count of finished ones, and "Add a to-do" already linked to it.
 * Every member can read the list; only plan editors can add or tick.
 */
export async function RelatedTasks({
  access,
  about,
  name,
  group,
  headingLevel = 2,
  showHeading = true,
  tasks: preloaded,
}: {
  access: WorkspaceAccess;
  about: TaskLink;
  /** The record's name, for headings and the picker. */
  name: string;
  group: LinkGroup;
  headingLevel?: 2 | 3;
  /** False inside a disclosure whose summary already names the list. */
  showHeading?: boolean;
  /** The record's tasks when the page already loaded them (to count them in a tab label). */
  tasks?: TaskRecord[] | undefined;
}) {
  const wid = access.wedding.id;
  const canEdit = hasCapability(access, "plan.edit");
  const [tasks, assignees] = await Promise.all([
    preloaded ?? loadTasks(wid, about),
    canEdit ? loadAssigneeOptions(wid) : Promise.resolve([]),
  ]);
  const today = todayInZone(access.wedding.timezone);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const groups = groupTasks(
    tasks.map((t) => toSummary(t, access.wedding.timezone)),
    today,
  );
  const bucketOf = new Map<string, TaskBucket>();
  for (const [bucket, list] of Object.entries(groups) as [TaskBucket, { id: string }[]][])
    for (const t of list) bucketOf.set(t.id, bucket);
  // Past a deadline first, then slipped suggestions, dated, undated, and Catch up last (RF-01D).
  const open = [
    ...groups.overdue,
    ...groups.pastSuggested,
    ...groups.upcoming,
    ...groups.unscheduled,
    ...groups.catchUp,
  ].map((t) => byId.get(t.id)!);
  const done = groups.done.length;
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const headingId = `related-tasks-${about.id}`;

  return (
    <section
      {...(showHeading ? { "aria-labelledby": headingId } : { "aria-label": `To-dos for ${name}` })}
      className="space-y-3"
      data-testid="related-tasks"
    >
      <div
        className={cn(
          "flex flex-wrap items-center gap-2",
          showHeading ? "justify-between" : "justify-end",
        )}
      >
        {showHeading && (
          <Heading id={headingId} className="font-serif text-headline-sm">
            To-dos{" "}
            {open.length > 0 && (
              <span className="text-body-md text-ink-muted">({open.length} open)</span>
            )}
          </Heading>
        )}
        {canEdit && (
          <TrayButton
            label="Add a to-do"
            variant="outline"
            size="sm"
            title="Add a to-do"
            openOnParam="addTodo"
            description={`Linked to ${name}. Leave the date blank if you're not sure yet.`}
          >
            <TaskForm
              action={createTask}
              rotateKey
              compact
              autoFocusTitle
              assignees={assignees}
              links={[{ value: linkValue(about), label: name, group }]}
              submitLabel="Add to-do"
              pendingLabel="Adding…"
              defaults={{ title: "", notes: "", dueDate: "", assignee: "", link: linkValue(about) }}
              hidden={{ workspaceId: wid, idempotencyKey: randomUUID() }}
            />
          </TrayButton>
        )}
      </div>

      {open.length === 0 ? (
        done > 0 ? (
          <p className="text-body-md text-ink-muted">
            {`All done here: ${done} finished ${done === 1 ? "to-do" : "to-dos"}.`}
          </p>
        ) : (
          <CollectionEmpty
            kind="none"
            variant="plain"
            title={`No to-dos for ${name} yet`}
            help={
              canEdit
                ? "Add a reminder, like a follow-up email or a call."
                : "To-dos linked to this record will appear here."
            }
          />
        )
      ) : (
        <ul className="divide-y divide-border-hairline rounded-control border border-border-hairline">
          {open.map((task) => {
            const standing = taskDateStanding(
              bucketOf.get(task.id) ?? "upcoming",
              task.dueDate,
              today,
            );
            return (
              <li
                key={task.id}
                id={`task-${task.id}`}
                className="flex items-center gap-2 px-2 py-1"
              >
                <TaskToggle
                  workspaceId={wid}
                  taskId={task.id}
                  version={task.version}
                  title={task.title}
                  done={false}
                  disabled={!canEdit}
                />
                <div className="min-w-0 flex-1 py-1">
                  <p className="text-body-md wrap-anywhere">{task.title}</p>
                  <p
                    className={cn(
                      "flex items-center gap-1.5 text-body-sm",
                      standing.tone === "danger" && "font-semibold text-danger",
                      standing.tone === "pending" && "font-semibold text-status-pending-fg",
                      standing.tone === "calm" && "text-ink-muted",
                    )}
                  >
                    {standing.tone === "danger" && (
                      <CalendarX aria-hidden="true" className="size-4 shrink-0" />
                    )}
                    {standing.tone === "pending" && (
                      <CalendarClock aria-hidden="true" className="size-4 shrink-0" />
                    )}
                    {standing.label}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {tasks.length > 0 && (
        <p>
          <Link
            href={checklistPathFor(wid, about)}
            className={`${link} inline-flex min-h-11 items-center`}
          >
            {done > 0 && open.length > 0
              ? `See all ${tasks.length} on the checklist`
              : "Open on the checklist"}
          </Link>
        </p>
      )}
    </section>
  );
}

/** "To-dos" with the open count, for a tab label. */
export function relatedTasksLabel(tasks: readonly TaskRecord[]): string {
  const open = tasks.filter((t) => t.status === "open").length;
  return open > 0 ? `To-dos (${open})` : "To-dos";
}
