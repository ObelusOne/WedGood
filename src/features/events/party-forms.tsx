"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { TrayButton, useTrayActionState, useTrayClose, TrayFooter } from "@/components/ui/tray";
import { partyRevocationEffects } from "@/domain/events/invitation-overview";
import type { EventActionState } from "@/server/events/actions";
import { createPartyLink, reissuePartyLink, revokePartyLink } from "@/server/events/party-actions";
import { Feedback, Hidden, LinkList } from "./event-forms";
import { EffectsList } from "./invitation-row-actions";

const idle: EventActionState = { status: "idle" };

/** Confirms revoking a link for all events, saying what stays (RD-05C). */
function RevokePartyForm({
  workspaceId,
  party,
  events,
}: {
  workspaceId: string;
  party: { id: string; version: number };
  events: readonly string[];
}) {
  const [state, action, pending] = useTrayActionState(revokePartyLink, idle);
  const close = useTrayClose();
  const effects = partyRevocationEffects(events);
  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ workspaceId, partyId: party.id, version: party.version }} />
      <EffectsList changes={effects.changes} unchanged={effects.unchanged} />
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Revoking…" : "Revoke link"}
        </Button>
        <Button type="button" variant="outline" onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * Make, replace or revoke one party's link for all events (UX-06). One component per party so a
 * link shown once after "Make one link" stays visible when the page refreshes with the new party.
 * Revoking asks first (RD-05C).
 */
export function PartyLinkControls({
  workspaceId,
  label,
  invitationIds,
  canCreate,
  party,
  events,
}: {
  workspaceId: string;
  label: string;
  invitationIds: string[];
  canCreate: boolean;
  party: { id: string; version: number } | null;
  /** The events the household's own event links cover. */
  events: readonly string[];
}) {
  const [keyBase, setKeyBase] = useState(() => crypto.randomUUID());
  const [created, createAction, creating] = useActionState(
    async (prev: EventActionState, form: FormData) => {
      const next = await createPartyLink(prev, form);
      if (next.status === "ok") setKeyBase(crypto.randomUUID());
      return next;
    },
    idle,
  );
  const [reissued, reissueAction, reissuing] = useActionState(reissuePartyLink, idle);
  const busy = creating || reissuing;
  // The latest result wins.
  const [last, setLast] = useState<"create" | "reissue" | null>(null);
  const shown = last === "create" ? created : last === "reissue" ? reissued : idle;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        {party === null && canCreate && (
          <form action={createAction} onSubmit={() => setLast("create")}>
            <Hidden values={{ workspaceId, idempotencyKey: keyBase }} />
            {invitationIds.map((id) => (
              <input key={id} type="hidden" name="invitationId" value={id} />
            ))}
            <TrayFooter>
              <Button type="submit" variant="primary" disabled={busy}>
                {creating ? "Creating…" : "Make one link"}
                <span className="sr-only"> for {label}</span>
              </Button>
            </TrayFooter>
          </form>
        )}
        {party !== null && (
          <>
            <form action={reissueAction} onSubmit={() => setLast("reissue")}>
              <Hidden values={{ workspaceId, partyId: party.id, version: party.version, label }} />
              <TrayFooter>
                <Button type="submit" variant="primary" disabled={busy}>
                  New link<span className="sr-only"> for all events for {label}</span>
                </Button>
              </TrayFooter>
            </form>
            <TrayButton
              label="Revoke"
              ariaLabel={`Revoke the link for all events for ${label}`}
              variant="outline"
              title={`Revoke the link for all events for ${label}?`}
            >
              <RevokePartyForm workspaceId={workspaceId} party={party} events={events} />
            </TrayButton>
          </>
        )}
      </div>
      <Feedback state={shown} />
      {shown.status === "ok" && shown.links && <LinkList links={shown.links} />}
    </div>
  );
}
