"use client";

import { useState, useTransition } from "react";
import { ActionMenu, type ActionCommand } from "@/components/ui/action-menu";
import { useToast } from "@/components/ui/toast";
import { TrayButton } from "@/components/ui/tray";
import { moveItem, type DesignActionState } from "@/server/design/actions";
import { EditItemForm, RemoveItemForm, type EditableItem, type VendorChoice } from "./design-forms";

/**
 * "More actions for [item]" on a board card (RD-07C, ADR-051): Edit, Move earlier and Move later
 * (the keyboard and touch way to reorder, so nothing needs dragging) and, set apart last, Remove
 * from board behind a confirmation. Favourite stays on the card. A move that isn't possible (the
 * first item can't go earlier) isn't offered. The server re-checks every change.
 */
export function ItemMenu({
  workspaceId,
  item,
  vendors,
  position,
}: {
  workspaceId: string;
  item: EditableItem;
  vendors: readonly VendorChoice[];
  /** Where the card sits in the whole board, or null when the order can't change (a filtered view). */
  position: { first: boolean; last: boolean } | null;
}) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [, startTransition] = useTransition();
  const { toast } = useToast();

  function move(direction: "earlier" | "later") {
    startTransition(async () => {
      const form = new FormData();
      form.set("workspaceId", workspaceId);
      form.set("itemId", item.id);
      form.set("direction", direction);
      const idle: DesignActionState = { status: "idle" };
      const result = await moveItem(idle, form);
      toast(
        result.status === "error"
          ? { message: result.message, tone: "error" }
          : { message: `Moved ${direction}.` },
      );
    });
  }

  const groups: ActionCommand[][] = [
    [{ key: "edit", label: "Edit", onSelect: () => setEditing(true) }],
    position
      ? [
          ...(position.first
            ? []
            : [{ key: "earlier", label: "Move earlier", onSelect: () => move("earlier") }]),
          ...(position.last
            ? []
            : [{ key: "later", label: "Move later", onSelect: () => move("later") }]),
        ]
      : [],
    [
      {
        key: "remove",
        label: "Remove from board",
        tone: "danger",
        onSelect: () => setRemoving(true),
      },
    ],
  ];
  return (
    <>
      <ActionMenu name={item.title} groups={groups} />
      <TrayButton
        trigger={() => null}
        title={`Edit "${item.title}"`}
        isOpen={editing}
        onClosed={() => setEditing(false)}
      >
        <EditItemForm workspaceId={workspaceId} item={item} vendors={vendors} />
      </TrayButton>
      <TrayButton
        trigger={() => null}
        title={`Remove "${item.title}" from this board?`}
        isOpen={removing}
        onClosed={() => setRemoving(false)}
      >
        <RemoveItemForm
          workspaceId={workspaceId}
          itemId={item.id}
          version={item.version}
          title={item.title}
        />
      </TrayButton>
    </>
  );
}
