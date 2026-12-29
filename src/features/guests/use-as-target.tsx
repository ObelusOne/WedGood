"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { quickSetTarget, type SettingsFormState } from "@/server/workspace/actions";

/**
 * Sets the wedding's guest target to one priority level's headcount (ADR-076). Goes through the
 * same versioned settings change as Home's quick set, so only the couple may, checked again on the
 * server. Bookings never change; estimates that count the guest target do.
 *
 * Stays mounted for every level, so the confirmation survives the refresh that follows the save:
 * once the target matches, the level offers nothing but keeps saying what just happened. The
 * confirmation goes once another level becomes the target, so it never says something stale.
 */
export function UseAsTargetButton({
  workspaceId,
  version,
  count,
  levelName,
  current,
}: {
  workspaceId: string;
  version: number;
  count: number;
  levelName: string;
  /** The guest target already is this level's headcount. */
  current: boolean;
}) {
  const [state, action, pending] = useActionState(quickSetTarget, {
    status: "idle",
  } as SettingsFormState);
  if (state.status === "ok" && current) {
    return (
      <p role="status" className="text-body-sm text-action-secondary">
        Your guest target is now {count}.
      </p>
    );
  }
  if (current) return null;
  return (
    <form action={action} className="space-y-1">
      <input type="hidden" name="which" value="targetGuestCount" />
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="value" value={count} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? "Saving…" : `Use ${count} as guest target`}
        <span className="sr-only"> ({levelName})</span>
      </Button>
      {state.status === "error" && (
        <p role="alert" className="text-body-sm text-danger">
          {state.fieldErrors.targetGuestCount ?? state.message}
        </p>
      )}
    </form>
  );
}
