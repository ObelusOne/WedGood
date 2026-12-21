"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { revealElement } from "@/lib/reveal";
import { createTask, undoTaskCreation, type PlanActionState } from "@/server/plan/actions";

/**
 * "Add a task…" at the top of the checklist (RF-07B): a name and Enter. It uses the same server
 * action as the Add sheet, so a task added here is the same task, and a sheet is still one tap away
 * for a date, an owner or notes. Focus stays in the field so several tasks can be added in a row.
 */
export function InlineTaskAdd({ workspaceId, link }: { workspaceId: string; link: string }) {
  const { toast } = useToast();
  const [added, setAdded] = useState(0);
  const [baseKey] = useState(() => crypto.randomUUID());
  const input = useRef<HTMLInputElement>(null);
  const [state, formAction, pending] = useActionState(
    async (prev: PlanActionState, form: FormData) => {
      const next = await createTask(prev, form);
      if (next.status === "ok") {
        setAdded((n) => n + 1);
        const { taskId } = next;
        toast({
          message: next.message,
          ...(taskId
            ? {
                action: {
                  label: "Undo",
                  run: async () => {
                    const undo = new FormData();
                    undo.set("workspaceId", workspaceId);
                    undo.set("taskId", taskId);
                    undo.set("version", "1");
                    const result = await undoTaskCreation({ status: "idle" }, undo);
                    return result.status === "error" ? { error: result.message } : undefined;
                  },
                },
              }
            : {}),
        });
        if (taskId) revealElement(`task-${taskId}`);
      }
      return next;
    },
    { status: "idle" } as PlanActionState,
  );
  // The field is remounted empty after each task; keep the keyboard where it was.
  useEffect(() => {
    if (added > 0) input.current?.focus();
  }, [added]);

  const error = state.status === "error" ? (state.fieldErrors.title ?? state.message) : null;
  const echoed = state.status === "error" ? (state.values?.title ?? "") : "";
  const describedBy = error ? "inline-task-error" : undefined;

  return (
    <form
      action={formAction}
      className="space-y-1"
      data-testid="inline-task-add"
      noValidate
      aria-label="Add a task"
    >
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="idempotencyKey" value={`${baseKey}-${added}`} />
      <input type="hidden" name="link" value={link} />
      <div className="flex items-stretch gap-2">
        <label className="sr-only" htmlFor="inline-task-title">
          Add a task
        </label>
        <input
          key={added}
          ref={input}
          id="inline-task-title"
          name="title"
          type="text"
          maxLength={160}
          autoComplete="off"
          enterKeyHint="done"
          placeholder="Add a task…"
          defaultValue={echoed}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="min-h-11 min-w-0 flex-1 rounded-control border border-border-control bg-surface px-3 text-body-md text-ink placeholder:text-ink-muted"
        />
        <Button type="submit" variant="outline" disabled={pending} className="shrink-0 gap-2">
          <Plus aria-hidden="true" className="size-4" />
          {pending ? "Adding…" : "Add"}
        </Button>
      </div>
      <div aria-live="polite" className="min-h-0">
        {error && (
          <p id="inline-task-error" role="alert" className="text-body-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}
