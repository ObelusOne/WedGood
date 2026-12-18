"use client";

import { useState, type ReactNode } from "react";
import { ActionMenu, type ActionCommand } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { TrayButton, useTrayActionState, useTrayClose } from "@/components/ui/tray";
import { archiveCandidate, type CandidateActionState } from "@/server/candidates/actions";

const idle: CandidateActionState = { status: "idle" };

/**
 * "More actions for [name]" at the head of a venue or vendor record (RD-04A, docs/04-UX-FLOWS.md
 * "Action placement"): Edit venue (website, photo, name and category; every other fact keeps its
 * own Edit beside it), Visit website, Add a to-do, then, set apart last, Remove. Commands this
 * member may not use are left out; with none, no menu renders. The server re-checks each one.
 */
export function RecordMenu({
  name,
  noun,
  editForm,
  website,
  todoHref,
  remove,
}: {
  name: string;
  noun: "venue" | "vendor";
  /** The identity part of the record's form, rendered by the page; null without vendors.manage. */
  editForm: ReactNode | null;
  website: string | null;
  /** Opens To-dos with its Add tray; null without plan.edit. */
  todoHref: string | null;
  remove: { workspaceId: string; candidateId: string; version: number } | null;
}) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const label = noun === "venue" ? "Venue" : "Vendor";
  const first: ActionCommand[] = [
    ...(editForm ? [{ key: "edit", label: `Edit ${noun}`, onSelect: () => setEditing(true) }] : []),
    ...(website
      ? [{ key: "website", label: "Visit website", href: website, external: true as const }]
      : []),
    ...(todoHref ? [{ key: "todo", label: "Add a to-do", href: todoHref }] : []),
  ];
  const last: ActionCommand[] = remove
    ? [
        {
          key: "remove",
          label: `Remove ${noun}`,
          tone: "danger",
          onSelect: () => setRemoving(true),
        },
      ]
    : [];

  return (
    <>
      <ActionMenu name={name} groups={[first, last]} />
      {editForm && (
        <TrayButton
          trigger={() => null}
          title={`Edit ${name}`}
          description={`${label} website, photo, name and category. Everything else is edited in its own section.`}
          isOpen={editing}
          onClosed={() => setEditing(false)}
        >
          {editForm}
        </TrayButton>
      )}
      {remove && (
        <TrayButton
          trigger={() => null}
          title={`Remove ${name}?`}
          isOpen={removing}
          onClosed={() => setRemoving(false)}
        >
          <RemoveCandidateForm {...remove} name={name} noun={noun} />
        </TrayButton>
      )}
    </>
  );
}

function RemoveCandidateForm({
  workspaceId,
  candidateId,
  version,
  name,
  noun,
}: {
  workspaceId: string;
  candidateId: string;
  version: number;
  name: string;
  noun: "venue" | "vendor";
}) {
  const [state, formAction, pending] = useTrayActionState(archiveCandidate, idle);
  const close = useTrayClose();
  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="candidateId" value={candidateId} />
      <input type="hidden" name="version" value={version} />
      <p className="text-body-md">Remove {name} from your list?</p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="emphasis" disabled={pending}>
          Remove {noun}
        </Button>
        <Button type="button" variant="outline" onClick={close}>
          Cancel
        </Button>
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
    </form>
  );
}
