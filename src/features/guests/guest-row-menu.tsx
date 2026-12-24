"use client";

import { useState } from "react";
import { ActionMenu } from "@/components/ui/action-menu";
import { useOptionalSelection } from "@/components/ui/selection";
import { TrayButton } from "@/components/ui/tray";
import { EditGuestSheet, RemoveGuestForm } from "@/features/guests/guest-forms";

/**
 * "More actions for [guest]" on a guest row (RD-01C): Edit guest (a tray that loads the guest,
 * household and private notes when it opens; see EditGuestSheet), Select or Deselect for a bulk
 * change (on the guest list, ADR-071), then, set apart last, Remove from
 * wedding (a confirmation tray; the guest is archived and can be restored). The name link and reply
 * status stay on the row. Only rendered for members who manage guests; the server re-checks.
 */
export function GuestRowMenu({
  workspaceId,
  guestId,
  version,
  name,
}: {
  workspaceId: string;
  guestId: string;
  version: number;
  name: string;
}) {
  const [editing, setEditing] = useState(false);
  // Select starts a bulk change; on phones it is how the first guest is picked (ADR-071).
  const selection = useOptionalSelection();
  const picked = selection?.ids.includes(guestId) ?? false;
  const [removing, setRemoving] = useState(false);

  return (
    <>
      <ActionMenu
        name={name}
        groups={[
          [
            { key: "edit", label: "Edit guest", onSelect: () => setEditing(true) },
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
        isOpen={editing}
        onClosed={() => setEditing(false)}
        confirmDiscard
      >
        <EditGuestSheet workspaceId={workspaceId} guestId={guestId} />
      </TrayButton>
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
