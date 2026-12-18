"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TrayButton } from "@/components/ui/tray";
import { IMAGE_MIME_TYPES } from "@/domain/design/board";
import { AddItemForm, UploadImageForm, type VendorChoice } from "./design-forms";

const CHOICES = [
  { id: "image", label: "Photo" },
  { id: "link", label: "Link" },
  { id: "note", label: "Note" },
] as const;
type Choice = (typeof CHOICES)[number]["id"];

/**
 * The one Add inspiration control on a board (RD-07C, docs/04-UX-FLOWS.md "Board"): a tray that
 * asks what to add (a photo, a link or a note) and shows only that form. Photo is first because a
 * board starts with its pictures.
 */
export function AddInspiration({
  workspaceId,
  boardId,
  vendors,
}: {
  workspaceId: string;
  boardId: string;
  vendors: readonly VendorChoice[];
}) {
  return (
    <TrayButton
      label="Add inspiration"
      title="Add inspiration"
      description="Save a photo, a link or a note to this board."
    >
      <Chooser workspaceId={workspaceId} boardId={boardId} vendors={vendors} />
    </TrayButton>
  );
}

function Chooser({
  workspaceId,
  boardId,
  vendors,
}: {
  workspaceId: string;
  boardId: string;
  vendors: readonly VendorChoice[];
}) {
  const [choice, setChoice] = useState<Choice>("image");
  return (
    <div className="space-y-5">
      <div role="group" aria-label="What to add" className="grid grid-cols-3 gap-2">
        {CHOICES.map(({ id, label }) => (
          <Button
            key={id}
            size="sm"
            variant={choice === id ? "secondary" : "outline"}
            aria-pressed={choice === id}
            onClick={() => setChoice(id)}
          >
            {label}
          </Button>
        ))}
      </div>
      {choice === "image" ? (
        <UploadImageForm
          workspaceId={workspaceId}
          boardId={boardId}
          vendors={vendors}
          accept={IMAGE_MIME_TYPES.join(",")}
        />
      ) : (
        <AddItemForm
          key={choice}
          workspaceId={workspaceId}
          boardId={boardId}
          kind={choice}
          vendors={vendors}
        />
      )}
    </div>
  );
}
