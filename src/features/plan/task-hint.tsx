"use client";

import { ArrowRight, Sparkles } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { useCelebrate } from "@/components/celebration/celebration-provider";
import { useToast } from "@/components/ui/toast";
import { dismissTaskHint, setTaskStatus, type PlanActionState } from "@/server/plan/actions";

const idle: PlanActionState = { status: "idle" };

/**
 * Under a suggested task (FLOW-5): the tool that does it, and when the wedding's data says so, "Looks
 * done. Mark it complete?". The couple decides; nothing is ticked for them.
 */
export function TaskHint({
  workspaceId,
  taskId,
  version,
  title,
  tool,
  looksDone,
  canEdit,
}: {
  workspaceId: string;
  taskId: string;
  version: number;
  title: string;
  tool: { label: string; href: string } | null;
  looksDone: string | null;
  canEdit: boolean;
}) {
  const { toast } = useToast();
  const celebrate = useCelebrate();
  const run =
    (action: typeof setTaskStatus) =>
    async (prev: PlanActionState, form: FormData): Promise<PlanActionState> => {
      const next = await action(prev, form);
      if (next.status === "ok") {
        toast({ message: next.message });
        // "Mark complete" finishes the task; "Not yet" does not.
        if (action === setTaskStatus) {
          celebrate("task-done", `task-done:${taskId}:${next.version ?? "now"}`);
        }
      } else if (next.status === "error") toast({ message: next.message, tone: "error" });
      return next;
    };
  const [, complete, completing] = useActionState(run(setTaskStatus), idle);
  const [, dismiss, dismissing] = useActionState(run(dismissTaskHint), idle);
  const showDone = looksDone !== null && canEdit;
  if (!tool && !showDone) return null;

  return (
    <div className="mt-1 space-y-2">
      {showDone && (
        <div
          role="group"
          aria-label={`Suggestion for ${title}`}
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-control border border-border-hairline bg-surface-muted px-3 py-2"
          data-testid="task-looks-done"
        >
          <p className="flex min-w-0 grow items-start gap-2 text-body-sm">
            <Sparkles aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-action-secondary" />
            <span>
              <span className="font-semibold">Looks done.</span> {looksDone} Mark it complete?
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            <form action={complete}>
              <input type="hidden" name="workspaceId" value={workspaceId} />
              <input type="hidden" name="taskId" value={taskId} />
              <input type="hidden" name="version" value={version} />
              <input type="hidden" name="done" value="true" />
              <Button
                type="submit"
                variant="outline"
                size="sm"
                disabled={completing}
                aria-label={`Mark "${title}" complete`}
              >
                Mark complete
              </Button>
            </form>
            <form action={dismiss}>
              <input type="hidden" name="workspaceId" value={workspaceId} />
              <input type="hidden" name="taskId" value={taskId} />
              <Button
                type="submit"
                variant="quiet"
                size="sm"
                disabled={dismissing}
                aria-label={`Not yet: keep "${title}" open`}
              >
                Not yet
              </Button>
            </form>
          </div>
        </div>
      )}
      {tool && (
        <Link
          href={tool.href}
          className="inline-flex min-h-11 items-center gap-1.5 text-body-sm font-semibold text-action-emphasis underline underline-offset-4"
        >
          {tool.label}
          <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      )}
    </div>
  );
}
