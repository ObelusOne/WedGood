import { chooseColumns } from "@/server/display/columns";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { randomUUID } from "node:crypto";
import { CalendarClock, CalendarX, Link2, Plus, UserRound } from "lucide-react";
import Link from "next/link";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { ActionMenu } from "@/components/ui/action-menu";
import { ButtonLink } from "@/components/ui/button";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import {
  CollectionView,
  type CollectionColumn,
  type CollectionItem,
  type CollectionSorting,
} from "@/components/ui/collection-view";
import { ViewMenu } from "@/components/ui/view-menu";
import type { ListView } from "@/domain/display/view";
import { TrayButton } from "@/components/ui/tray";
import { formatDateOnly, parseDateOnly, todayInZone } from "@/domain/dates/date-only";
import { eventCountdown } from "@/domain/events/countdown";
import { nextEvent } from "@/domain/events/next";
import { previewReschedule } from "@/domain/tasks/schedule";
import {
  linkPath,
  linkValue,
  parseLinkValue,
  type LinkOption,
  type TaskLink,
} from "@/domain/tasks/links";
import { checklistQuery, planBack, withBack } from "@/domain/tasks/return-path";
import {
  groupByMonth,
  groupTasks,
  pastDateCount,
  progress,
  progressShares,
  type SummaryTask,
  type TaskBucket,
} from "@/domain/tasks/summary";
import { cn } from "@/lib/cn";
import { GenerateChecklistForm } from "@/features/plan/plan-actions";
import { TaskRowMenu } from "@/features/plan/task-row-menu";
import { ReturnToRow } from "@/features/guests/return-to-row";
import { taskDateStanding } from "@/features/plan/format";
import { InlineTaskAdd } from "@/features/plan/inline-task-add";
import { SwipeToComplete } from "@/features/plan/swipe-to-complete";
import { toScheduled, toSummary } from "@/features/plan/mappers";
import { TaskForm } from "@/features/plan/task-form";
import { TaskLinkFilter } from "@/features/plan/task-link-filter";
import { TaskToggle } from "@/features/plan/task-toggle";
import { TaskHint } from "@/features/plan/task-hint";
import { looksDoneTasks, taskHint, type ProgressFacts } from "@/domain/tasks/signals";
import { loadProgressFacts } from "@/server/plan/progress";
import { createTask, updateTask } from "@/server/plan/actions";
import {
  linkLabel,
  linkOptions,
  loadLinkTargets,
  targetsByValue,
  type LinkTarget,
} from "@/server/plan/links";
import { loadAssigneeOptions, loadTasks, type TaskRecord } from "@/server/plan/queries";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadEventLabels } from "@/server/timeline/queries";
import { loadWeddingSettings } from "@/server/workspace/queries";
import { pageView } from "@/server/display/view";

export const metadata: Metadata = { title: "Checklist" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";

export default async function PlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requireWorkspace((await params).w);
  const query = await searchParams;
  const base = `/app/${access.wedding.id}`;
  const canEdit = hasCapability(access, "plan.edit");
  const view = await pageView(access.wedding.id, query, "list");
  const [settings, allTasks, assignees, targets, facts, events] = await Promise.all([
    loadWeddingSettings(access.wedding.id),
    loadTasks(access.wedding.id),
    loadAssigneeOptions(access.wedding.id),
    loadLinkTargets(access.wedding.id),
    loadProgressFacts(access),
    loadEventLabels(access.wedding.id),
  ]);
  const today = todayInZone(settings.timezone);
  // Plan opens here (RD-02A), so the next event and the calendar the Plan overview offered stay in reach.
  const upcoming = nextEvent(events, today);
  const countdown = upcoming ? eventCountdown(upcoming.localDate, today) : null;
  const canExport = hasCapability(access, "exports.create");
  const targetMap = targetsByValue(targets);
  // `?about=kind:id` shows only the to-dos about one venue, vendor, event or hotel.
  const aboutRaw = typeof query.about === "string" ? query.about : "";
  const aboutParsed = parseLinkValue(aboutRaw);
  const about: TaskLink | null = aboutParsed.ok ? aboutParsed.link : null;
  const aboutName = about ? linkLabel(targetMap, about) : null;
  const tasks = about
    ? allTasks.filter((t) => t.link !== null && linkValue(t.link) === linkValue(about))
    : allTasks;
  const filterOptions = filterChoices(allTasks, targetMap);
  const addLinks = linkOptions(targets);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const names = new Map(assignees.map((a) => [a.userId, a.label]));
  const summaries = tasks.map((t) => toSummary(t, settings.timezone));
  const groups = groupTasks(summaries, today);
  const { done, total } = progress(summaries);
  // The same lists Home uses (RF-01C/D): a task that looks done isn't late, and "Catch up" tasks
  // never count as past their date.
  const looksDone = looksDoneTasks(allTasks, facts);
  const past = pastDateCount(summaries, today, new Set(looksDone.keys()));
  const pastDate = past.fixed + past.suggested;
  const bucketOf = new Map<string, TaskBucket>();
  for (const [bucket, list] of Object.entries(groups) as [TaskBucket, SummaryTask[]][])
    for (const t of list) bucketOf.set(t.id, bucket);
  const drift = previewReschedule(settings.date, allTasks.map(toScheduled)).moves.length;
  const hasTemplate = allTasks.some((t) => t.templateKey !== null);
  // Links out of a row carry the way back to this view and row (RD-03C).
  const listQuery = checklistQuery(query);

  // Open tasks the wedding's data says look done get their own section (owner's decision,
  // 2026-12-24); they leave their date group, and their date is never called late. Each keeps its
  // date bucket for the row's date line.
  const isOpen = (t: SummaryTask) => !looksDone.has(t.id);
  const looksDoneList = [
    ...groups.overdue,
    ...groups.pastSuggested,
    ...groups.catchUp,
    ...groups.upcoming,
    ...groups.unscheduled,
  ].filter((t) => looksDone.has(t.id));
  const catchUp = groups.catchUp.filter(isOpen);

  // Past a fixed deadline first (the only red), then what looks done, then suggested dates that
  // slipped, then Catch up (suggested dates that had passed before the tasks were added), then one
  // group per month.
  type Section = { key: string; title: string; note?: string; tasks: SummaryTask[] };
  const sections: Section[] = [
    { key: "overdue", title: "Overdue", tasks: groups.overdue.filter(isOpen) },
    {
      key: "looksDone",
      title: "Looks done",
      note: "Your plans say these are done. Mark each complete when you agree; nothing is ticked for you.",
      tasks: looksDoneList,
    },
    {
      key: "pastSuggested",
      title: "Past suggested date",
      tasks: groups.pastSuggested.filter(isOpen),
    },
    {
      key: "catchUp",
      title: "Catch up",
      note: "Suggested dates that had already passed when these were added. Nothing here is late.",
      tasks: catchUp,
    },
    ...groupByMonth(groups.upcoming.filter(isOpen)).map((m): Section => ({
      key: `month-${m.key}`,
      title: m.label,
      tasks: m.tasks,
    })),
    { key: "unscheduled", title: "No date yet", tasks: groups.unscheduled.filter(isOpen) },
  ].filter((section) => section.tasks.length > 0);

  const columnMenu = await chooseColumns(access.wedding.id, "tasks", TASK_COLUMNS);
  const shares = progressShares(done, looksDoneList.length, total);
  const showFilters = filterOptions.length > 0 || !!about || total > 0;
  const showInlineAdd = canEdit && total > 0;
  return (
    // Tighter on phones so the first tasks reach the first screen (RD-03C).
    <PageTemplate
      kind="list"
      tightOnPhone
      header={
        <>
          <ReturnToRow row="task" />
          <PageHeader
            inline
            title="Checklist"
            detail={
              <div className="space-y-1.5">
                {total > 0 ? (
                  <span data-testid="checklist-progress">
                    {done} of {total} done
                    {pastDate > 0 && ` · ${pastDate} past their date`}
                    {looksDoneList.length > 0 &&
                      ` · ${looksDoneList.length} ${looksDoneList.length === 1 ? "looks" : "look"} done`}
                    {catchUp.length > 0 && ` · ${catchUp.length} to catch up`}
                  </span>
                ) : settings.date ? (
                  "Suggested task dates follow your wedding date."
                ) : (
                  "Set a wedding date to schedule your suggested tasks."
                )}
                {shares && <ChecklistMeter shares={shares} />}
                {events.length > 0 && (
                  // The next event sits with the progress (it used to take its own row), so the
                  // first tasks rise on the first screen.
                  <p data-testid="checklist-events" className="wrap-anywhere">
                    {upcoming?.localDate && (
                      <>
                        Next event:{" "}
                        <Link href={`${base}/plan/events/${upcoming.id}`} className={link}>
                          {upcoming.name}
                        </Link>
                        , {formatDateOnly(parseDateOnly(upcoming.localDate))}
                        {countdown && ` · ${countdown}`}
                        <span aria-hidden="true"> · </span>
                      </>
                    )}
                    <Link href={`${base}/plan/events`} className={link}>
                      {upcoming ? "All events" : "Your events"}
                    </Link>
                  </p>
                )}
              </div>
            }
            action={
              canEdit && (
                <TrayButton
                  // Phones: an icon and "Add", so the title, this and the page menu share one row at
                  // 320px. The name stays "Add a task" (the visible word starts it), as on Guests.
                  label={
                    <>
                      <Plus aria-hidden="true" className="size-4 sm:hidden" />
                      <span>
                        Add<span className="sr-only sm:not-sr-only">&nbsp;a task</span>
                      </span>
                    </>
                  }
                  className="gap-2 px-4 sm:px-6"
                  title="Add a task"
                  openOnParam="add"
                  description="Leave the date blank if you're not sure yet."
                >
                  <TaskForm
                    action={createTask}
                    rotateKey
                    compact
                    autoFocusTitle
                    assignees={assignees}
                    links={addLinks}
                    submitLabel="Add task"
                    pendingLabel="Adding…"
                    defaults={{
                      title: "",
                      notes: "",
                      dueDate: "",
                      assignee: "",
                      link: about ? linkValue(about) : "",
                    }}
                    hidden={{ workspaceId: access.wedding.id, idempotencyKey: randomUUID() }}
                  />
                </TrayButton>
              )
            }
            menu={
              /* Less frequent page commands (RD-03C), as on the Guest list. */
              <ActionMenu
                name="Checklist"
                label="Checklist actions"
                groups={[
                  [
                    ...(canExport
                      ? [
                          {
                            key: "ics",
                            label: "Download calendar (.ics)",
                            href: `${base}/plan/calendar.ics`,
                            download: true,
                          },
                        ]
                      : []),
                    {
                      key: "dates",
                      label: "Review checklist dates",
                      href: `${base}/plan/review-dates`,
                    },
                  ],
                ]}
              />
            }
          />
        </>
      }
    >
      {drift > 0 && (
        <div
          data-testid="checklist-drift"
          className="flex items-start gap-3 rounded-card border border-border-control bg-surface px-4 py-2"
        >
          <CalendarClock aria-hidden="true" className="mt-3 size-5 shrink-0 text-action-emphasis" />
          <p className="min-w-0 py-2 text-body-md">
            <strong className="font-semibold">Your wedding date changed.</strong>{" "}
            <span className="text-ink-muted">
              {drift} flexible {drift === 1 ? "task doesn't" : "tasks don't"} match it yet.
              <span className="hidden sm:inline"> Nothing moves until you review.</span>
            </span>{" "}
            <Link href={`${base}/plan/review-dates`} className={`${link} whitespace-nowrap`}>
              Review the new dates
            </Link>
          </p>
        </div>
      )}

      {(showInlineAdd || showFilters) && (
        // One toolbar on wide screens: quick add, then the filter and the view (they stack on
        // phones and tablets, quick add first).
        <div className="space-y-3 lg:flex lg:items-start lg:gap-6 lg:space-y-0">
          {showInlineAdd && (
            <div className="min-w-0 lg:flex-1">
              <InlineTaskAdd workspaceId={access.wedding.id} link={about ? linkValue(about) : ""} />
            </div>
          )}
          {showFilters && (
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 lg:shrink-0 lg:justify-end">
              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                {(filterOptions.length > 0 || about) && (
                  <TaskLinkFilter
                    path={`${base}/plan`}
                    query={query}
                    options={filterOptions}
                    value={aboutRaw}
                  />
                )}
                {about && aboutName && (
                  <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-md">
                    {aboutName.known && !aboutName.archived && (
                      <Link
                        href={withBack(
                          linkPath(access.wedding.id, about),
                          planBack("checklist", listQuery),
                        )}
                        className={`${link} inline-flex min-h-11 items-center`}
                      >
                        Open {aboutName.name}
                      </Link>
                    )}
                    <Link
                      href={withoutAbout(`${base}/plan`, query)}
                      className={`${link} inline-flex min-h-11 items-center`}
                    >
                      Show all tasks
                    </Link>
                  </p>
                )}
              </div>
              {total > 0 && (
                <div className="relative">
                  <ViewMenu
                    placement="auto"
                    label="Checklist view"
                    path={`${base}/plan`}
                    query={query}
                    view={view}
                    columns={columnMenu}
                    titleLabel="Task"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {about && tasks.length === 0 && (
        <CollectionEmpty
          kind="none"
          title={`No tasks about ${aboutName?.name ?? "this"} yet`}
          help={
            canEdit
              ? "A task you add here is linked to it automatically."
              : "Tasks linked to it will show here."
          }
          action={
            canEdit && (
              <ButtonLink href={withAdd(`${base}/plan`, query)} variant="outline">
                Add a task
              </ButtonLink>
            )
          }
        />
      )}

      {about && total === 0 ? null : total === 0 ? (
        <CollectionEmpty
          kind="none"
          headingLevel={2}
          title="Start with a suggested checklist"
          help={
            canEdit
              ? "Tasks from about a year out to the week of the wedding. Edit, reschedule or remove any of them."
              : "Tasks appear here once the owner or a partner adds the checklist."
          }
          action={
            canEdit && (
              <GenerateChecklistForm
                workspaceId={access.wedding.id}
                label="Add the suggested checklist"
              />
            )
          }
        />
      ) : (
        <>
          {/* Touch screens can also swipe an open task right to complete it (RF-07B); the checkbox
              stays the way to do it with a keyboard, mouse or screen reader. */}
          <SwipeEnabled enabled={canEdit}>
            {view === "table" ? (
              // The table is one sortable run of every task; its status says which section it is in.
              <TaskCollection
                hiddenColumns={columnMenu.hidden}
                view="table"
                label="Checklist"
                tasks={[...sections.flatMap((x) => x.tasks), ...groups.done].map((t) =>
                  byId.get(t.id)!,
                )}
                section={
                  new Map([
                    ...sections.flatMap((x) =>
                      x.tasks.map(
                        (t) =>
                          [
                            t.id,
                            { key: bucketOf.get(t.id) ?? "upcoming", title: x.title },
                          ] as const,
                      ),
                    ),
                    ...groups.done.map(
                      (t) => [t.id, { key: "done" as const, title: "Done" }] as const,
                    ),
                  ])
                }
                sorting={{ path: `${base}/plan`, query }}
                workspaceId={access.wedding.id}
                facts={facts}
                today={today}
                bucketOf={bucketOf}
                looksDone={looksDone}
                assignee={names}
                assignees={assignees}
                targets={targetMap}
                canEdit={canEdit}
                listQuery={listQuery}
              />
            ) : (
              <>
                {sections.map(({ key, title, note, tasks: list }) => (
                  <section key={key} aria-labelledby={`h-${key}`} className="space-y-3">
                    <div>
                      {/* Overdue's tint is on its count only: a row's date stays the one red. */}
                      <h2 id={`h-${key}`} className="flex items-center gap-2 text-title">
                        {title}{" "}
                        <CountPill n={list.length} tone={key === "overdue" ? "danger" : "calm"} />
                      </h2>
                      {note && <p className="text-body-sm text-ink-muted">{note}</p>}
                    </div>
                    {(() => {
                      // Overdue always shows in full; long groups show the first few and fold the rest.
                      const head = key === "overdue" ? list : list.slice(0, VISIBLE_PER_GROUP);
                      const rest = key === "overdue" ? [] : list.slice(VISIBLE_PER_GROUP);
                      const shown = (rows: typeof list) => (
                        <TaskCollection
                          hiddenColumns={columnMenu.hidden}
                          view={view}
                          label={title}
                          tasks={rows.map((r) => byId.get(r.id)!)}
                          workspaceId={access.wedding.id}
                          facts={facts}
                          today={today}
                          bucketOf={bucketOf}
                          looksDone={looksDone}
                          assignee={names}
                          assignees={assignees}
                          targets={targetMap}
                          canEdit={canEdit}
                          listQuery={listQuery}
                        />
                      );
                      return (
                        <>
                          {shown(head)}
                          {rest.length > 0 && (
                            <details className="group">
                              <summary className="flex min-h-11 cursor-pointer items-center text-label-lg font-semibold text-action-emphasis underline underline-offset-4">
                                <span className="group-open:hidden">Show {rest.length} more</span>
                                <span className="hidden group-open:inline">Show fewer</span>
                              </summary>
                              <div className="mt-2">{shown(rest)}</div>
                            </details>
                          )}
                        </>
                      );
                    })()}
                  </section>
                ))}
                {groups.done.length > 0 && (
                  <details className="space-y-3">
                    <summary className="min-h-11 cursor-pointer py-2 text-title">
                      Done <CountPill n={groups.done.length} tone="calm" />
                    </summary>
                    <div className="mt-2">
                      <TaskCollection
                        hiddenColumns={columnMenu.hidden}
                        view={view}
                        label="Done"
                        tasks={groups.done.map((d) => byId.get(d.id)!)}
                        workspaceId={access.wedding.id}
                        facts={facts}
                        today={today}
                        bucketOf={bucketOf}
                        looksDone={looksDone}
                        assignee={names}
                        assignees={assignees}
                        targets={targetMap}
                        canEdit={canEdit}
                        listQuery={listQuery}
                      />
                    </div>
                  </details>
                )}
              </>
            )}
          </SwipeEnabled>
          {canEdit && hasTemplate && (
            <div className="space-y-2 border-t border-border-hairline pt-6">
              <p className="text-body-md text-ink-muted">
                Missing a suggested task? This adds only the ones you don&apos;t already have, and
                never brings back one you removed.
              </p>
              <GenerateChecklistForm
                workspaceId={access.wedding.id}
                label="Add any missing suggestions"
                variant="outline"
              />
            </div>
          )}
        </>
      )}
    </PageTemplate>
  );
}

const VISIBLE_PER_GROUP = 5;

/**
 * A section's count as a small pill. "(n)" stays in the text for screen readers and find-in-page;
 * only the number shows.
 */
function CountPill({ n, tone }: { n: number; tone: "danger" | "calm" }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-6 items-center justify-center rounded-full px-2 font-sans text-label-md font-semibold tabular-nums",
        tone === "danger" ? "bg-danger-bg text-on-danger-bg" : "bg-surface-sunken text-ink-muted",
      )}
    >
      <span className="sr-only">(</span>
      {n}
      <span className="sr-only">)</span>
    </span>
  );
}

/**
 * Done, then what looks done (a lighter step: a suggestion, never counted as done), on one thin
 * bar. Hidden from screen readers: the line above says the same in words.
 */
function ChecklistMeter({ shares }: { shares: { donePercent: number; looksDonePercent: number } }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-1.5 w-full max-w-xs gap-0.5 overflow-hidden rounded-full bg-chart-track"
      data-testid="checklist-meter"
    >
      {shares.donePercent > 0 && (
        <span className="block h-full bg-chart-bar" style={{ width: `${shares.donePercent}%` }} />
      )}
      {shares.looksDonePercent > 0 && (
        <span
          className="block h-full bg-chart-bar/45"
          style={{ width: `${shares.looksDonePercent}%` }}
        />
      )}
    </span>
  );
}

function SwipeEnabled({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  return enabled ? <SwipeToComplete>{children}</SwipeToComplete> : <>{children}</>;
}

type TaskProps = {
  task: TaskRecord;
  workspaceId: string;
  /** What the wedding's data says, for "looks done" suggestions (FLOW-5). */
  facts: ProgressFacts;
  today: ReturnType<typeof todayInZone>;
  /** Where each task stands (RF-01D), and the open ones the data says look done (RF-01C). */
  bucketOf: ReadonlyMap<string, TaskBucket>;
  looksDone: ReadonlyMap<string, string>;
  assignee: Map<string, string>;
  assignees: readonly { userId: string; label: string }[];
  targets: ReadonlyMap<string, LinkTarget>;
  canEdit: boolean;
  /** The checklist's kept query, so links out of a row can return to this view and row. */
  listQuery: string;
};

/** The pieces of one task, shared by the list row and the table and grid views. */
function taskParts({
  task,
  workspaceId,
  facts,
  today,
  bucketOf,
  looksDone,
  assignee,
  assignees,
  targets,
  canEdit,
  listQuery,
}: TaskProps) {
  const done = task.status === "done";
  const back = planBack("checklist", listQuery, `task-${task.id}`);
  const hint = taskHint(
    { templateKey: task.templateKey, done, hintDismissed: task.hintDismissed },
    facts,
  );
  // The tool moves to the row's menu; "Looks done" stays on the row, and is never applied for you.
  const suggestion = hint.looksDone ? (
    <TaskHint
      workspaceId={workspaceId}
      taskId={task.id}
      version={task.version}
      title={task.title}
      tool={null}
      looksDone={hint.looksDone}
      canEdit={canEdit}
    />
  ) : null;
  const tool = hint.tool
    ? { label: hint.tool.label, href: withBack(`/app/${workspaceId}/${hint.tool.path}`, back) }
    : null;
  const standing = taskDateStanding(
    bucketOf.get(task.id) ?? "upcoming",
    task.dueDate,
    today,
    done,
    looksDone.has(task.id),
  );
  const who = task.assigneeUserId ? assignee.get(task.assigneeUserId) : undefined;
  const toggle = (
    <TaskToggle
      workspaceId={workspaceId}
      taskId={task.id}
      version={task.version}
      title={task.title}
      done={done}
      disabled={!canEdit}
    />
  );
  const editDescription =
    task.dateKind === "relative"
      ? "This task moves with your wedding date. Choosing a date of your own keeps it there."
      : undefined;
  const editForm = (
    <TaskForm
      action={updateTask}
      assignees={assignees}
      links={linkOptions([...targets.values()], task.link)}
      submitLabel="Save changes"
      pendingLabel="Saving…"
      defaults={{
        title: task.title,
        notes: task.notes ?? "",
        dueDate: task.dueDate ?? "",
        assignee: assignees.some((a) => a.userId === task.assigneeUserId)
          ? (task.assigneeUserId ?? "")
          : "",
        link: task.link ? linkValue(task.link) : "",
      }}
      hidden={{
        workspaceId,
        taskId: task.id,
        version: String(task.version),
      }}
    />
  );
  const title = canEdit ? (
    <TrayButton
      triggerStyle="plain"
      // The 44px target reaches into the row's top padding rather than adding to its height, and
      // never over the facts line below (its link needs its own target).
      className="-mt-2 pt-2 pb-2 font-semibold"
      label={task.title}
      ariaLabel={`Edit "${task.title}"`}
      title="Edit task"
      description={editDescription}
    >
      {editForm}
    </TrayButton>
  ) : (
    task.title
  );
  const ownDate = task.dateKind !== "relative" && task.dueDate !== null && !done;
  const due = (
    <span
      className={cn(
        "inline-flex items-center gap-1.5",
        standing.tone === "danger" && "font-semibold text-danger",
        standing.tone === "pending" && "font-semibold text-status-pending-fg",
        standing.tone === "calm" && "text-ink-muted",
      )}
    >
      {standing.tone === "danger" && <CalendarX aria-hidden="true" className="size-4 shrink-0" />}
      {standing.tone === "pending" && (
        <CalendarClock aria-hidden="true" className="size-4 shrink-0" />
      )}
      <span>
        {standing.label}
        {/* A date the couple chose doesn't follow the wedding date (fixed in date review). */}
        {ownDate && <span className="font-normal text-ink-muted"> · your date</span>}
      </span>
    </span>
  );
  const about = task.link ? linkLabel(targets, task.link) : null;
  const related =
    task.link && about ? (
      about.known && !about.archived ? (
        <Link
          href={withBack(linkPath(workspaceId, task.link), back)}
          className="inline-flex min-h-6 items-center underline underline-offset-4 hover:text-action-emphasis"
        >
          {about.name}
        </Link>
      ) : (
        <span>{about.archived ? `${about.name} (archived)` : about.name}</span>
      )
    ) : null;
  const menu = (
    <TaskRowMenu
      workspaceId={workspaceId}
      taskId={task.id}
      version={task.version}
      title={task.title}
      tool={tool}
      editForm={editForm}
      editDescription={editDescription}
      canEdit={canEdit}
      suggested={task.templateKey !== null}
    />
  );
  return {
    done,
    who,
    toggle,
    title,
    due,
    related,
    aboutName: about?.name ?? null,
    suggestion,
    menu,
  };
}

const SECTION_TONE = {
  overdue: "pending",
  pastSuggested: "pending",
  catchUp: "neutral",
  upcoming: "neutral",
  unscheduled: "neutral",
  done: "confirmed",
} as const;

const TASK_COLUMNS: CollectionColumn[] = [
  { key: "due", label: "Due" },
  { key: "owner", label: "Owner" },
  { key: "related", label: "Related to" },
];

function TaskCollection({
  view,
  label,
  tasks,
  section,
  sorting,
  hiddenColumns,
  ...rest
}: Omit<TaskProps, "task"> & {
  view: ListView;
  label: string;
  tasks: TaskRecord[];
  /** Table only: each task's section, shown as its status. */
  section?: ReadonlyMap<string, { key: keyof typeof SECTION_TONE; title: string }>;
  sorting?: CollectionSorting;
  /** Columns left out of the table by View › Columns (ADR-077). */
  hiddenColumns?: ReadonlySet<string> | undefined;
}) {
  return (
    <CollectionView
      view={view}
      label={label}
      titleLabel="Task"
      titleStyle="body"
      headingLevel={3}
      sorting={sorting}
      // Compact rows (RD-03C): completion, title and menu on one line, the facts on the next.
      inlineStatus
      columns={TASK_COLUMNS}
      hiddenColumns={hiddenColumns}
      items={tasks.map((task): CollectionItem => {
        const p = taskParts({ task, ...rest });
        const where = section?.get(task.id);
        return {
          key: task.id,
          id: `task-${task.id}`,
          leading: p.toggle,
          title: <span className={cn(p.done && "text-ink-muted line-through")}>{p.title}</span>,
          sortTitle: task.title,
          status: where ? [{ tone: SECTION_TONE[where.key], label: where.title }] : undefined,
          muted: p.done,
          fields: [
            { key: "due", value: p.due, labelled: false, sort: task.dueDate },
            { key: "owner", icon: UserRound, value: p.who ?? null, sort: p.who ?? null },
            { key: "related", icon: Link2, value: p.related, sort: p.aboutName },
          ],
          details: p.suggestion,
          actions: p.menu,
        };
      })}
    />
  );
}

/** Filter choices: each record that has at least one task, with how many. */
function filterChoices(
  tasks: readonly TaskRecord[],
  targets: ReadonlyMap<string, LinkTarget>,
): LinkOption[] {
  const counts = new Map<string, { link: TaskLink; n: number }>();
  for (const t of tasks) {
    if (!t.link) continue;
    const key = linkValue(t.link);
    const entry = counts.get(key);
    if (entry) entry.n += 1;
    else counts.set(key, { link: t.link, n: 1 });
  }
  const groupFor = { candidate: "Vendors", event: "Events", hotel: "Hotels" } as const;
  return [...counts.entries()]
    .map(([value, { link, n }]): LinkOption => {
      const target = targets.get(value);
      const name = linkLabel(targets, link).name;
      return {
        value,
        label: `${name}${target?.archived ? " (archived)" : ""} (${n})`,
        group: target?.group ?? groupFor[link.kind],
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The same page and view with the Add a task tray open (`?add=1`), keeping the filter. */
function withAdd(path: string, query: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (k === "add" || v === undefined) continue;
    for (const x of Array.isArray(v) ? v : [v]) params.append(k, x);
  }
  params.set("add", "1");
  return `${path}?${params.toString()}`;
}

/** The same page and view without the "Related to" filter. */
function withoutAbout(path: string, query: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (k === "about" || v === undefined) continue;
    for (const x of Array.isArray(v) ? v : [v]) params.append(k, x);
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}
