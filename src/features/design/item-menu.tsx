"use client";

import { useState, useTransition, type ReactNode } from "react";
import { ActionMenu, type ActionCommand } from "@/components/ui/action-menu";
import { useToast } from "@/components/ui/toast";
import { TrayButton } from "@/components/ui/tray";
import { moveItem, type DesignActionState } from "@/server/design/actions";
import { EditItemForm, RemoveItemForm, type EditableItem, type VendorChoice } from "./design-forms";

/**
 * "More actions for [item]" on a board card (RD-07C, RF-07F, ADR-051): Details (why it was saved,
 * whether the image may be used, the vendor, the cover), then for an editor Edit, Move earlier and
 * Move later (the keyboard and touch way to reorder, so nothing needs dragging) and, set apart
 * last, Remove from board behind a confirmation. The heart stays on the card. A move that isn't
 * possible (the first item can't go earlier) isn't offered. A viewer's menu holds Details only.
 * The server re-checks every change.
 */
export function ItemMenu({
  workspaceId,
  item,
  vendors,
  position,
  details,
  canEdit,
}: {
  workspaceId: string;
  item: EditableItem;
  vendors: readonly VendorChoice[];
  /** Where the card sits in the whole board, or null when the order can't change (a filtered view). */
  position: { first: boolean; last: boolean } | null;
  /** What the Details tray shows; the page renders it. Leave out when there is nothing to add. */
  details?: ReactNode;
  canEdit: boolean;
}) {
  const [viewing, setViewing] = useState(false);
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

  const detailsGroup: ActionCommand[] = details
    ? [{ key: "details", label: "Details", onSelect: () => setViewing(true) }]
    : [];
  const groups: ActionCommand[][] = !canEdit
    ? [detailsGroup]
    : [
        [...detailsGroup, { key: "edit", label: "Edit", onSelect: () => setEditing(true) }],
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
  if (groups.every((group) => group.length === 0)) return null;
  return (
    <>
      <ActionMenu name={item.title} groups={groups} />
      {details && (
        <TrayButton
          trigger={() => null}
          title={item.title}
          isOpen={viewing}
          onClosed={() => setViewing(false)}
        >
          {details}
        </TrayButton>
      )}
      {canEdit && (
        <>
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
      )}
    </>
  );
}
