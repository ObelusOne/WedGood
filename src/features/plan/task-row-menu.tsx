"use client";

import { useState, type ReactNode } from "react";
import { ActionMenu, type ActionCommand } from "@/components/ui/action-menu";
import { TrayButton } from "@/components/ui/tray";
import { ArchiveTaskForm } from "./plan-actions";

/**
 * "More actions for [task]" on a checklist row (RD-03C, docs/04-UX-FLOWS.md "Action placement"):
 * the tool that does a suggested task, then Edit task (the same short edit as the title), then,
 * set apart last, Remove task behind a confirmation. Completion, title, owner and due date stay on
 * the row. Members who can't edit get only the tool link; the server re-checks every change.
 */
export function TaskRowMenu({
  workspaceId,
  taskId,
  version,
  title,
  tool,
  editForm,
  editDescription,
  canEdit,
  suggested,
}: {
  workspaceId: string;
  taskId: string;
  version: number;
  title: string;
  /** A suggested task's tool, already carrying the way back to this row. */
  tool: { label: string; href: string } | null;
  editForm: ReactNode;
  editDescription?: string | undefined;
  canEdit: boolean;
  /** From the suggested checklist: removing it keeps it from coming back as a missing suggestion. */
  suggested: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const groups: ActionCommand[][] = [
    tool ? [{ key: "tool", label: tool.label, href: tool.href }] : [],
    canEdit ? [{ key: "edit", label: "Edit task", onSelect: () => setEditing(true) }] : [],
    canEdit
      ? [{ key: "remove", label: "Remove task", tone: "danger", onSelect: () => setRemoving(true) }]
      : [],
  ];
  return (
    <>
      <ActionMenu name={title} groups={groups} />
      {canEdit && (
        <>
          {/* The trays return focus to the element focused before them: the menu button. */}
          <TrayButton
            trigger={() => null}
            title="Edit task"
            description={editDescription}
            isOpen={editing}
            onClosed={() => setEditing(false)}
          >
            {editForm}
          </TrayButton>
          <TrayButton
            trigger={() => null}
            title={`Remove "${title}"?`}
            description={
              suggested
                ? "It leaves the checklist. Adding missing suggestions won't bring it back."
                : "It leaves the checklist."
            }
            isOpen={removing}
            onClosed={() => setRemoving(false)}
          >
            <ArchiveTaskForm workspaceId={workspaceId} taskId={taskId} version={version} />
          </TrayButton>
        </>
      )}
    </>
  );
}
