"use client";

import { useState, type ReactNode } from "react";
import { ActionMenu, type ActionCommand } from "@/components/ui/action-menu";
import { TrayButton } from "@/components/ui/tray";

/**
 * "More actions for [board]" on a board's heading (RD-07C, ADR-051): Edit board, then, set apart
 * last, Archive board behind its own confirmation. The forms are server-rendered by the page and
 * only mounted while their tray is open. Viewers get no menu; the server re-checks every change.
 */
export function BoardMenu({
  name,
  editForm,
  archiveForm,
}: {
  name: string;
  editForm: ReactNode;
  archiveForm: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const groups: ActionCommand[][] = [
    [{ key: "edit", label: "Edit board", onSelect: () => setEditing(true) }],
    [
      {
        key: "archive",
        label: "Archive board",
        tone: "danger",
        onSelect: () => setArchiving(true),
      },
    ],
  ];
  return (
    <>
      <ActionMenu name={name} groups={groups} />
      {/* The trays return focus to the element focused before them: the menu button. */}
      <TrayButton
        trigger={() => null}
        title="Edit board"
        isOpen={editing}
        onClosed={() => setEditing(false)}
      >
        {editForm}
      </TrayButton>
      <TrayButton
        trigger={() => null}
        title={`Archive "${name}"?`}
        isOpen={archiving}
        onClosed={() => setArchiving(false)}
      >
        {archiveForm}
      </TrayButton>
    </>
  );
}
