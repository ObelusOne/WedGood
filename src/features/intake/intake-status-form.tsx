"use client";

import { useActionState, useTransition } from "react";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import type { IntakeStatus } from "@/domain/intake/paste";
import { setIntakeStatus, type IntakeActionState } from "@/server/intake/actions";

const idle: IntakeActionState = { status: "idle" };

const LABELS: Record<IntakeStatus, string> = {
  done: "Mark as done",
  dismissed: "Dismiss",
  to_check: "Move back to To check",
};

/**
 * One status change for a To check item. The row leaves this list once the page refreshes, so a
 * success toasts and moves focus to the list's heading instead of losing it.
 */
export function IntakeStatusForm({
  workspaceId,
  itemId,
  version,
  status,
  title,
  focusAfter,
}: {
  workspaceId: string;
  itemId: string;
  version: number;
  status: IntakeStatus;
  title: string;
  /** Id of the element that takes focus after the row goes. */
  focusAfter: string;
}) {
  const { toast } = useToast();
  // The row leaves the list in the same refresh that returns this result, so the toast and the
  // focus move happen here, not in an effect of a component that may already be gone.
  const [state, formAction, pending] = useActionState(
    async (prev: IntakeActionState, form: FormData) => {
      const next = await setIntakeStatus(prev, form);
      if (next.status === "ok") {
        toast({ message: next.message });
        document.getElementById(focusAfter)?.focus();
      }
      return next;
    },
    idle,
  );
  return (
    <form action={formAction} className="contents">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="status" value={status} />
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={pending}
        aria-label={`${LABELS[status]}: ${title}`}
      >
        {LABELS[status]}
      </Button>
      {state.status === "error" && (
        <p role="alert" className="basis-full text-body-sm text-danger">
          {state.message}
        </p>
      )}
    </form>
  );
}

/**
 * A waiting row's less frequent commands, Mark as done and Dismiss, in its three-dot menu: the row's
 * own action is to check the file. Each runs the same status change as `IntakeStatusForm`, then
 * toasts and moves focus to the list's heading, since the row leaves the list.
 */
export function IntakeItemMenu({
  workspaceId,
  itemId,
  version,
  title,
  focusAfter,
}: {
  workspaceId: string;
  itemId: string;
  version: number;
  title: string;
  focusAfter: string;
}) {
  const { toast } = useToast();
  const [, startTransition] = useTransition();
  const run = (status: IntakeStatus) =>
    startTransition(async () => {
      const form = new FormData();
      form.set("workspaceId", workspaceId);
      form.set("itemId", itemId);
      form.set("version", String(version));
      form.set("status", status);
      const next = await setIntakeStatus(idle, form);
      if (next.status === "ok") {
        toast({ message: next.message });
        document.getElementById(focusAfter)?.focus();
      } else if (next.status === "error") {
        toast({ message: next.message, tone: "error" });
      }
    });
  return (
    <ActionMenu
      name={title}
      groups={[
        [{ key: "done", label: "Mark as done", onSelect: () => run("done") }],
        [{ key: "dismiss", label: "Dismiss", onSelect: () => run("dismissed") }],
      ]}
    />
  );
}
