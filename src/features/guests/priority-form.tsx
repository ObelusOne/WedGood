"use client";

import { Button } from "@/components/ui/button";
import { SegmentedField } from "@/components/ui/segmented-field";
import { TrayButton, useTrayActionState, useTrayClose } from "@/components/ui/tray";
import { PRIORITIES, PRIORITY_LABELS, type Priority } from "@/domain/guests/priority";
import { bulkUpdateGuests, type GuestBulkState } from "@/server/guests/bulk";

const idle: GuestBulkState = { status: "idle" };

/**
 * One guest's priority tier (ADR-073), from their page. It saves through the same versioned bulk
 * change as the guest list's Change, Priority, with this guest alone.
 */
export function GuestPriorityButton({
  workspaceId,
  guest,
}: {
  workspaceId: string;
  guest: { id: string; version: number; name: string; priority: Priority | null };
}) {
  return (
    <TrayButton
      label="Change priority"
      variant="outline"
      size="sm"
      title="Priority"
      description={guest.name}
      successMessage="Priority saved."
    >
      <PriorityForm workspaceId={workspaceId} guest={guest} />
    </TrayButton>
  );
}

function PriorityForm({
  workspaceId,
  guest,
}: {
  workspaceId: string;
  guest: { id: string; version: number; priority: Priority | null };
}) {
  const [state, formAction, pending] = useTrayActionState(bulkUpdateGuests, idle);
  const close = useTrayClose();
  return (
    <form action={formAction} className="space-y-5" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="action" value="priority" />
      <input
        type="hidden"
        name="items"
        value={JSON.stringify([{ id: guest.id, version: guest.version }])}
      />
      <SegmentedField
        label="Priority"
        name="value"
        defaultValue={guest.priority ?? ""}
        hint="The guest list adds up each tier in turn, to show shorter versions of your list."
        options={[
          ...PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] })),
          { value: "", label: "Not set" },
        ]}
      />
      {state.status === "error" && (
        <p role="alert" className="rounded-control bg-danger-bg p-3 text-body-sm text-on-danger-bg">
          {state.message}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="quiet" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Saving…" : "Save priority"}
        </Button>
      </div>
    </form>
  );
}
