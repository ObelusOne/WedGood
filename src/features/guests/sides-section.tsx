"use client";

import { useEffect, useState } from "react";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { TrayButton, useTrayActionState, useTrayClose } from "@/components/ui/tray";
import { SIDE_MAX, SIDE_NAME_MAX, type GuestSide } from "@/domain/guests/sides";
import {
  previewSideRemoval,
  removeGuestSide,
  saveGuestSide,
  type SideActionState,
  type SideRemovalPreview,
} from "@/server/guests/sides";

const idle: SideActionState = { status: "idle" };

/**
 * Sides on Wedding details (ADR-077, GC-8): who each guest is related to. The couple adds,
 * renames and removes them here; everyone else sees the list. Removing a side used by guests says
 * how many first and clears it from them.
 */
export function SidesSection({
  workspaceId,
  sides,
  canEdit,
}: {
  workspaceId: string;
  sides: readonly GuestSide[];
  canEdit: boolean;
}) {
  const [renaming, setRenaming] = useState<GuestSide | null>(null);
  const [removing, setRemoving] = useState<GuestSide | null>(null);
  return (
    <section aria-labelledby="sides-heading" className="space-y-3" data-testid="guest-sides">
      <div className="space-y-1">
        <h2 id="sides-heading" className="font-serif text-headline-sm text-ink">
          Sides
        </h2>
        <p className="text-body-sm text-ink-muted">
          Who each guest is related to. Choose a side on a guest and filter the guest list by it.
          {canEdit && ` Up to ${SIDE_MAX}.`}
        </p>
      </div>
      {sides.length === 0 ? (
        <p className="text-body-sm text-ink-muted">No sides yet.</p>
      ) : (
        <ul className="divide-y divide-border-hairline rounded-card border border-border-hairline bg-surface">
          {sides.map((side) => (
            <li key={side.id} className="flex min-h-12 items-center gap-3 px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className="block break-words text-body-md text-ink">{side.name}</span>
                {side.partner && (
                  <span className="block text-body-sm text-ink-muted">
                    Follows partner {side.partner === 1 ? "one" : "two"}’s name until renamed
                  </span>
                )}
              </span>
              {canEdit && (
                <ActionMenu
                  name={side.name}
                  groups={[
                    [{ key: "rename", label: "Rename", onSelect: () => setRenaming(side) }],
                    [
                      {
                        key: "remove",
                        label: "Remove",
                        tone: "danger",
                        onSelect: () => setRemoving(side),
                      },
                    ],
                  ]}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && sides.length < SIDE_MAX && (
        <TrayButton
          label="Add a side"
          variant="outline"
          size="sm"
          title="Add a side"
          confirmDiscard
        >
          <SideForm workspaceId={workspaceId} side={null} />
        </TrayButton>
      )}
      {canEdit && sides.length >= SIDE_MAX && (
        <p className="text-body-sm text-ink-muted">
          You have {SIDE_MAX} sides, the most there can be. Remove one to add another.
        </p>
      )}
      <TrayButton
        trigger={() => null}
        title={renaming ? `Rename ${renaming.name}` : ""}
        isOpen={renaming !== null}
        onClosed={() => setRenaming(null)}
        confirmDiscard
      >
        {renaming && <SideForm workspaceId={workspaceId} side={renaming} />}
      </TrayButton>
      <TrayButton
        trigger={() => null}
        title={removing ? `Remove ${removing.name}` : ""}
        description="Check what changes before removing it."
        isOpen={removing !== null}
        onClosed={() => setRemoving(null)}
      >
        {removing && <RemoveSideForm workspaceId={workspaceId} side={removing} />}
      </TrayButton>
    </section>
  );
}

function SideForm({ workspaceId, side }: { workspaceId: string; side: GuestSide | null }) {
  const [state, formAction, pending] = useTrayActionState(saveGuestSide, idle);
  const close = useTrayClose();
  const errors = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  return (
    <form action={formAction} className="space-y-5" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      {side && <input type="hidden" name="sideId" value={side.id} />}
      {side && <input type="hidden" name="version" value={side.version} />}
      <TextField
        label="Name"
        name="name"
        required
        maxLength={SIDE_NAME_MAX}
        autoComplete="off"
        defaultValue={side?.name ?? ""}
        hint={
          side?.partner
            ? "Once renamed, it no longer follows the partner’s name in wedding details."
            : "For example: Friends from university, or Work."
        }
        error={errors.name}
      />
      {state.status === "error" && !errors.name && (
        <p role="alert" className="rounded-control bg-danger-bg p-3 text-body-sm text-on-danger-bg">
          {state.message}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="quiet" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Saving…" : side ? "Save name" : "Add side"}
        </Button>
      </div>
    </form>
  );
}

function RemoveSideForm({ workspaceId, side }: { workspaceId: string; side: GuestSide }) {
  const [state, formAction, pending] = useTrayActionState(removeGuestSide, idle);
  const close = useTrayClose();
  const [preview, setPreview] = useState<SideRemovalPreview | null>(null);
  useEffect(() => {
    let live = true;
    previewSideRemoval(workspaceId, side.id)
      .then((p) => live && setPreview(p))
      .catch(() => live && setPreview({ status: "error", message: "Could not check this side." }));
    return () => {
      live = false;
    };
  }, [workspaceId, side.id]);
  const n = preview?.status === "ok" ? preview.guests : null;
  return (
    <form action={formAction} className="space-y-5" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="sideId" value={side.id} />
      <input type="hidden" name="version" value={side.version} />
      <input type="hidden" name="name" value={side.name} />
      {n !== null && <input type="hidden" name="guests" value={n} />}
      <section
        aria-label="What will happen"
        aria-live="polite"
        className="space-y-2 rounded-card border border-border-hairline bg-surface-sunken p-4 text-body-sm"
        data-testid="side-removal-preview"
      >
        {!preview ? (
          <p role="status" className="text-ink-muted">
            Checking which guests have this side…
          </p>
        ) : preview.status === "error" ? (
          <p role="alert" className="text-danger">
            {preview.message}
          </p>
        ) : n === 0 ? (
          <p className="text-body-md font-semibold text-ink">No guest has this side.</p>
        ) : (
          <>
            <p className="text-body-md font-semibold text-ink">
              {n} {n === 1 ? "guest has" : "guests have"} this side.
            </p>
            <p className="text-ink-muted">
              It is cleared from them, so they have no side until you choose another. Nothing else
              about them changes.
            </p>
          </>
        )}
      </section>
      {state.status === "error" && (
        <p role="alert" className="rounded-control bg-danger-bg p-3 text-body-sm text-on-danger-bg">
          {state.message}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="quiet" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={pending || n === null}>
          {pending ? "Removing…" : `Remove ${side.name}`}
        </Button>
      </div>
    </form>
  );
}
