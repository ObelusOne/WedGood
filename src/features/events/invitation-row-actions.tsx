"use client";

import { CircleCheck, MinusCircle } from "lucide-react";
import { useState } from "react";
import { ActionMenu, type ActionCommand } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { TrayButton, useTrayActionState, useTrayClose } from "@/components/ui/tray";
import { invitationCommands, revocationEffects } from "@/domain/events/invitation-overview";
import type { InvitationState } from "@/domain/events/invitation";
import {
  reissueInvitation,
  revokeInvitation,
  setInvitationDelivery,
  type EventActionState,
} from "@/server/events/actions";
import { Feedback, Hidden, LinkList, OverrideForm } from "./event-forms";

const idle: EventActionState = { status: "idle" };

/** "What changes" and "Stays the same" before a confirmation (RD-05B pattern). */
export function EffectsList({
  changes,
  unchanged,
}: {
  changes: readonly string[];
  unchanged: readonly string[];
}) {
  return (
    <div className="space-y-4" data-testid="revoke-effects">
      <section className="space-y-2">
        <h3 className="text-label-lg font-semibold">What changes</h3>
        <ul className="space-y-1">
          {changes.map((line) => (
            <li key={line} className="flex items-start gap-2 text-body-md">
              <MinusCircle aria-hidden="true" className="mt-1 size-4 shrink-0 text-ink-muted" />
              <span className="min-w-0 break-words">{line}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="space-y-2">
        <h3 className="text-label-lg font-semibold">Stays the same</h3>
        <ul className="space-y-1">
          {unchanged.map((line) => (
            <li key={line} className="flex items-start gap-2 text-body-sm text-ink-muted">
              <CircleCheck
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-status-confirmed-fg"
              />
              <span className="min-w-0 break-words">{line}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export type RowPerson = {
  memberId: string;
  name: string;
  status: string;
  mealOptionId: string | null;
};

type RowInvitation = {
  id: string;
  version: number;
  label: string;
  shared: boolean;
  /** Its link has been made (ADR-078). False: prepared, not sent yet. */
  issued: boolean;
  state: InvitationState;
  /** Also covered by a live link for all events. */
  inAllEventsLink: boolean;
};

function MarkSharedForm({
  workspaceId,
  invitation,
  shared,
}: {
  workspaceId: string;
  invitation: RowInvitation;
  shared: boolean;
}) {
  const [state, action, pending] = useTrayActionState(setInvitationDelivery, idle);
  return (
    <div className="space-y-1">
      <form action={action}>
        <Hidden
          values={{
            workspaceId,
            invitationId: invitation.id,
            version: invitation.version,
            shared: shared ? "yes" : "no",
          }}
        />
        <Button type="submit" variant="outline" size="sm" disabled={pending}>
          {pending ? "Saving…" : shared ? "Mark as shared" : "Mark as not shared"}
          <span className="sr-only"> for {invitation.label}</span>
        </Button>
      </form>
      {state.status === "error" && <Feedback state={state} />}
    </div>
  );
}

function NewLinkForm({
  workspaceId,
  invitation,
}: {
  workspaceId: string;
  invitation: RowInvitation;
}) {
  const [state, action, pending] = useTrayActionState(reissueInvitation, idle);
  const close = useTrayClose();
  if (state.status === "ok" && state.links) {
    return (
      <div className="space-y-4">
        <Feedback state={state} />
        <LinkList links={state.links} />
        <Button type="button" variant="outline" onClick={close}>
          Done
        </Button>
      </div>
    );
  }
  return (
    <form action={action} className="space-y-4">
      <Hidden
        values={{
          workspaceId,
          invitationId: invitation.id,
          version: invitation.version,
          label: invitation.label,
        }}
      />
      <p className="text-body-md">
        {!invitation.issued
          ? "This invitation hasn't been sent. Making its link sends nothing: you copy it and share it yourself. It's shown only once, when it's made."
          : invitation.shared
            ? "The link you shared stops working as soon as you make a new one, so share the new link with them."
            : "A link is shown only once, when it is made. Make a new one to copy it now. Any earlier link stops working."}
      </p>
      <p className="text-body-sm text-ink-muted">
        {invitation.issued
          ? "It works until the same date as before and keeps their answers."
          : "It works until the end date chosen when the invitation was prepared."}
      </p>
      <Feedback state={state} />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Making…" : invitation.issued ? "Make a new link" : "Make its link"}
        </Button>
        <Button type="button" variant="outline" onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function RevokeForm({
  workspaceId,
  eventName,
  invitation,
  people,
}: {
  workspaceId: string;
  eventName: string;
  invitation: RowInvitation;
  people: readonly RowPerson[];
}) {
  const [state, action, pending] = useTrayActionState(revokeInvitation, idle);
  const close = useTrayClose();
  const effects = revocationEffects({
    eventName,
    people: people.map((p) => p.name),
    shared: invitation.shared,
    inAllEventsLink: invitation.inAllEventsLink,
  });
  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ workspaceId, invitationId: invitation.id, version: invitation.version }} />
      <EffectsList changes={effects.changes} unchanged={effects.unchanged} />
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Revoking…" : "Revoke invitation"}
        </Button>
        <Button type="button" variant="outline" onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * One invitation's commands (RD-05C). "Mark as shared" stays visible while a working link hasn't
 * been shared; the rest sit in "More actions for [label]": Change an answer, Make a new link,
 * Mark as not shared, then, set apart last, Revoke invitation, which always asks first and names
 * who leaves the event. An expired link offers no new link: it would end on the same date.
 */
export function InvitationRowActions({
  workspaceId,
  eventName,
  invitation,
  people,
  meals,
}: {
  workspaceId: string;
  eventName: string;
  invitation: RowInvitation;
  /** Active people on the invitation. */
  people: readonly RowPerson[];
  meals: readonly { id: string; name: string }[];
}) {
  const [open, setOpen] = useState<"answer" | "link" | "revoke" | "unshare" | null>(null);
  const can = invitationCommands(invitation.state, invitation.shared, invitation.issued);
  const closed = () => setOpen(null);
  const first: ActionCommand[] = [
    ...(can.changeAnswer && people.length > 0
      ? [{ key: "answer", label: "Change an answer", onSelect: () => setOpen("answer") }]
      : []),
    ...(can.newLink
      ? [
          {
            key: "link",
            label: invitation.issued ? "Make a new link" : "Make its link",
            onSelect: () => setOpen("link"),
          },
        ]
      : []),
    ...(can.markNotShared
      ? [{ key: "unshare", label: "Mark as not shared", onSelect: () => setOpen("unshare") }]
      : []),
  ];
  const last: ActionCommand[] = can.revoke
    ? [
        {
          key: "revoke",
          label: "Revoke invitation",
          tone: "danger",
          onSelect: () => setOpen("revoke"),
        },
      ]
    : [];

  return (
    <div className="flex flex-wrap items-center gap-3">
      {can.markShared && (
        <MarkSharedForm workspaceId={workspaceId} invitation={invitation} shared />
      )}
      <ActionMenu name={invitation.label} groups={[first, last]} />
      {/* Each tray returns focus to the element focused before it: the menu button. */}
      <TrayButton
        trigger={() => null}
        title="Change an answer"
        description={invitation.label}
        isOpen={open === "answer"}
        onClosed={closed}
      >
        <div className="space-y-4">
          {people.map((m) => (
            <OverrideForm
              key={`${m.memberId}-${m.status}-${m.mealOptionId ?? ""}`}
              workspaceId={workspaceId}
              member={{
                id: m.memberId,
                name: m.name,
                status: m.status,
                mealOptionId: m.mealOptionId,
              }}
              meals={[...meals]}
            />
          ))}
        </div>
      </TrayButton>
      <TrayButton
        trigger={() => null}
        title={`Make a new link for ${invitation.label}`}
        isOpen={open === "link"}
        onClosed={closed}
      >
        <NewLinkForm workspaceId={workspaceId} invitation={invitation} />
      </TrayButton>
      <TrayButton
        trigger={() => null}
        title={`Mark the link for ${invitation.label} as not shared?`}
        isOpen={open === "unshare"}
        onClosed={closed}
      >
        <div className="space-y-4">
          <p className="text-body-md">
            Use this if you haven’t sent them the link after all. The link keeps working.
          </p>
          <MarkSharedForm workspaceId={workspaceId} invitation={invitation} shared={false} />
        </div>
      </TrayButton>
      <TrayButton
        trigger={() => null}
        title={`Revoke the invitation for ${invitation.label} to ${eventName}?`}
        isOpen={open === "revoke"}
        onClosed={closed}
      >
        <RevokeForm
          workspaceId={workspaceId}
          eventName={eventName}
          invitation={invitation}
          people={people}
        />
      </TrayButton>
    </div>
  );
}
