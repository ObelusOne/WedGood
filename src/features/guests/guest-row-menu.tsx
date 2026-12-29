"use client";

import { useState } from "react";
import { ActionMenu } from "@/components/ui/action-menu";
import { useOptionalSelection } from "@/components/ui/selection";
import { TrayButton } from "@/components/ui/tray";
import type { GuestBulkActionType, GuestBulkItem } from "@/domain/guests/bulk";
import {
  GuestChangeTrays,
  replyChoices,
  useGuestChangeOptions,
} from "@/features/guests/guest-bulk";
import {
  EditGuestSheet,
  RemoveGuestForm,
  type GuestFormFocus,
} from "@/features/guests/guest-forms";

/**
 * "More actions for [guest]" on a guest row (RD-01C): Edit guest (a tray that loads the guest,
 * household and private notes when it opens; see EditGuestSheet) and Select or Deselect for a bulk
 * change (ADR-071); then Tags… and Events…, which open Edit guest at that section, and Priority…;
 * then the reply and meal for the event chosen in "Show replies for" (the selection bar's trays
 * and server paths, ADR-077 GC-10); then, set apart last, Remove from wedding (a confirmation tray;
 * the guest is archived and can be restored). Household, side, age and wedding party are edited in
 * Edit guest. Only rendered for members who manage guests; the server re-checks.
 */
export function GuestRowMenu({
  workspaceId,
  guestId,
  version,
  name,
  item,
}: {
  workspaceId: string;
  guestId: string;
  version: number;
  name: string;
  /** This guest as the Change choices see them; without it (archived guests) none are offered. */
  item?: GuestBulkItem | undefined;
}) {
  // Which part of Edit guest to open on: the whole form, or the Tags or Events section.
  const [editing, setEditing] = useState<GuestFormFocus | "all" | null>(null);
  // Select starts a bulk change; on phones it is how the first guest is picked (ADR-071).
  const selection = useOptionalSelection();
  const picked = selection?.ids.includes(guestId) ?? false;
  const [removing, setRemoving] = useState(false);
  const options = useGuestChangeOptions();
  const [type, setType] = useState<GuestBulkActionType | null>(null);
  const hasEvents = (options?.events.length ?? 0) > 0;
  const sections =
    options && item
      ? [
          { key: "tags", label: "Tags…", onSelect: () => setEditing("tags") },
          ...(hasEvents
            ? [{ key: "events", label: "Events…", onSelect: () => setEditing("events") }]
            : []),
          { key: "priority", label: "Priority…", onSelect: () => setType("priority") },
        ]
      : [];
  const reply = options && item ? replyChoices(options, setType) : [];

  return (
    <>
      <ActionMenu
        name={name}
        groups={[
          [
            { key: "edit", label: "Edit guest", onSelect: () => setEditing("all") },
            ...(selection
              ? [
                  {
                    key: "select",
                    label: picked ? "Deselect" : "Select",
                    onSelect: () => selection.toggle(guestId, !picked),
                  },
                ]
              : []),
          ],
          ...[sections, reply].filter((g) => g.length > 0),
          [
            {
              key: "remove",
              label: "Remove from wedding",
              tone: "danger",
              onSelect: () => setRemoving(true),
            },
          ],
        ]}
      />
      {/* The trays return focus to the element that was focused before them: the menu button. */}
      <TrayButton
        trigger={() => null}
        title="Edit guest"
        description={name}
        isOpen={editing !== null}
        onClosed={() => setEditing(null)}
        confirmDiscard
      >
        <EditGuestSheet
          workspaceId={workspaceId}
          guestId={guestId}
          focus={editing === "tags" || editing === "events" ? editing : undefined}
          tagSuggestions={options?.allTags}
        />
      </TrayButton>
      {options && item && (
        <GuestChangeTrays
          options={options}
          items={[item]}
          who={name}
          type={type}
          eventsOpen={false}
          onClosed={() => setType(null)}
        />
      )}
      <TrayButton
        trigger={() => null}
        title={`Remove ${name} from the wedding?`}
        isOpen={removing}
        onClosed={() => setRemoving(false)}
      >
        <RemoveGuestForm
          workspaceId={workspaceId}
          guestId={guestId}
          version={version}
          name={name}
        />
      </TrayButton>
    </>
  );
}
