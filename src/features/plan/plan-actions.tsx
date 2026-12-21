"use client";

import { useTrayActionState, TrayFooter } from "@/components/ui/tray";
import { Button } from "@/components/ui/button";
import {
  applyReschedule,
  archiveTask,
  generateChecklist,
  type PlanActionState,
} from "@/server/plan/actions";

const idle: PlanActionState = { status: "idle" };

function Status({ state }: { state: PlanActionState }) {
  return (
    <div aria-live="polite" className="min-h-6">
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
      {state.status === "ok" && (
        <p className="text-body-md text-action-secondary">{state.message}</p>
      )}
    </div>
  );
}

export function GenerateChecklistForm({
  workspaceId,
  label,
  variant = "primary",
}: {
  workspaceId: string;
  label: string;
  /** "outline" where the page already has its one main action. */
  variant?: "primary" | "outline";
}) {
  const [state, action, pending] = useTrayActionState(generateChecklist, idle);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <TrayFooter>
        <Button type="submit" variant={variant} disabled={pending}>
          {pending ? "Adding…" : label}
        </Button>
        <Status state={state} />
      </TrayFooter>
    </form>
  );
}

export function ArchiveTaskForm({
  workspaceId,
  taskId,
  version,
}: {
  workspaceId: string;
  taskId: string;
  version: number;
}) {
  const [state, action, pending] = useTrayActionState(archiveTask, idle);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="taskId" value={taskId} />
      <input type="hidden" name="version" value={version} />
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Removing…" : "Remove this task"}
      </Button>
      <Status state={state} />
    </form>
  );
}

export function ApplyRescheduleForm({
  workspaceId,
  weddingDate,
  moves,
}: {
  workspaceId: string;
  /** The wedding date this review used; the server refuses the review if it has changed since. */
  weddingDate: string | null;
  moves: readonly { id: string; version: number; to: string | null }[];
}) {
  const [state, action, pending] = useTrayActionState(applyReschedule, idle);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="weddingDate" value={weddingDate ?? ""} />
      {moves.map((m) => (
        <input
          key={`${m.id}:${m.version}`}
          type="hidden"
          name="move"
          value={`${m.id}:${m.version}:${m.to ?? ""}`}
        />
      ))}
      <TrayFooter>
        <Button type="submit" variant="primary" disabled={pending || moves.length === 0}>
          {pending
            ? "Updating…"
            : `Update ${moves.length} ${moves.length === 1 ? "date" : "dates"}`}
        </Button>
        <Status state={state} />
      </TrayFooter>
    </form>
  );
}
