"use client";

import { useState } from "react";
import { MenuButton, type MenuEntry } from "@/components/ui/menu-button";
import { TrayButton } from "@/components/ui/tray";
import type { BulkActionType } from "@/domain/candidates/bulk";
import type { CandidateKind } from "@/domain/candidates/categories";
import { noun } from "@/domain/candidates/selection";
import { BulkConfirmForm } from "./bulk-edit-form";
import type { SelectableCandidate } from "./candidate-selection";

/** Which bulk change is open; favorites carry the direction chosen from the menu. */
type Choice = { type: BulkActionType; favorite?: boolean };

function title(kind: CandidateKind, choice: Choice): string {
  switch (choice.type) {
    case "stage":
      return "Change the status";
    case "category":
      return kind === "venue" ? "Type of venue" : "Type of vendor";
    case "favorite":
      return choice.favorite ? "Add to favorites" : "Remove from favorites";
    case "remove":
      return "Remove from your list";
  }
}

/**
 * The one "Change" menu in the Venues and Vendors selection bar, the same on every screen size, as
 * on the guest list (ADR-071, replacing ADR-040's separate controls). Choosing never saves: it opens
 * a tray to choose the value and preview the change, and only that tray's confirm button saves.
 */
export function BulkActions({
  kind,
  workspaceId,
  items,
  venueCategories,
}: {
  kind: CandidateKind;
  workspaceId: string;
  items: readonly SelectableCandidate[];
  venueCategories: readonly string[];
}) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const n = noun(kind, items.length);

  const entries: MenuEntry[] = [
    { key: "stage", label: "Change the status…", onSelect: () => setChoice({ type: "stage" }) },
    {
      key: "category",
      label: kind === "venue" ? "Type of venue…" : "Type of vendor…",
      onSelect: () => setChoice({ type: "category" }),
    },
    ...(items.some((i) => !i.isFavorite)
      ? [
          {
            key: "favorite-add",
            label: "Add to favorites…",
            onSelect: () => setChoice({ type: "favorite", favorite: true }),
          },
        ]
      : []),
    ...(items.some((i) => i.isFavorite)
      ? [
          {
            key: "favorite-remove",
            label: "Remove from favorites…",
            onSelect: () => setChoice({ type: "favorite", favorite: false }),
          },
        ]
      : []),
    { key: "sep", separator: true },
    {
      key: "remove",
      label: "Remove from your list…",
      tone: "danger",
      onSelect: () => setChoice({ type: "remove" }),
    },
  ];

  return (
    <>
      <MenuButton
        label="Change"
        ariaLabel={`Change ${n}`}
        menuLabel={`Change ${n}`}
        entries={entries}
        placement="above"
        align="end"
      />
      <TrayButton
        trigger={() => null}
        title={choice ? `${title(kind, choice)}: ${n}` : ""}
        description={
          choice?.type === "remove"
            ? "Check the list below. Booked ones stay."
            : "Check what will change before saving."
        }
        isOpen={choice !== null}
        onClosed={() => setChoice(null)}
      >
        {choice && (
          <BulkConfirmForm
            kind={kind}
            workspaceId={workspaceId}
            items={items}
            type={choice.type}
            favorite={choice.favorite ?? true}
            venueCategories={venueCategories}
          />
        )}
      </TrayButton>
    </>
  );
}
