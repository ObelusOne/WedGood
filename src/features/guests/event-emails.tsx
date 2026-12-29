import type { ReactNode } from "react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { InfoNote } from "@/components/ui/info-note";
import {
  guestEmailNote,
  mailMode,
  recipientsText,
  withoutEmailText,
} from "@/domain/events/invitation-overview";
import { replyLinkParts } from "@/domain/guests/guest-mail";
import { MessageActions, PrepareMessages, StopReplyLink } from "@/features/guests/message-controls";
import { loadGuests } from "@/server/guests/queries";
import {
  eventRecipients,
  loadGuestMessages,
  type GuestMessageRecord,
  type ReplyLinkState,
} from "@/server/guests/messages";
import { getMailProvider } from "@/server/mail/provider";

const KIND_LABEL = {
  rsvp_confirmation: "Reply confirmation",
  reply_reminder: "Reply reminder",
} as const;
const STALE_SENDING_MS = 10 * 60_000;

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });

function statusOf(m: GuestMessageRecord, now: Date): { label: string; tone: BadgeTone } {
  switch (m.status) {
    case "draft":
      return { label: "Needs approval", tone: "pending" };
    case "failed":
      return { label: "Not sent", tone: "pending" };
    case "sending":
      return m.sendingSince && now.getTime() - new Date(m.sendingSince).getTime() > STALE_SENDING_MS
        ? { label: "Result unknown", tone: "pending" }
        : { label: "Sending", tone: "neutral" };
    case "sent":
      return m.provider === "dev-sink"
        ? { label: "Captured locally", tone: "neutral" }
        : { label: "Handed off", tone: "confirmed" };
    case "cancelled":
      return { label: "Discarded", tone: "neutral" };
  }
}

/**
 * One event's guest emails (UX-16), on Invitations & replies (ADR-076, GC-4): who can get a reply
 * confirmation or reminder, Prepare, the emails to read and approve one at a time (owner only),
 * then what was sent or discarded. Says honestly whether email is set up, captured locally or
 * off. Nothing is sent without the owner's approval of each email.
 */
export async function EventEmails({
  workspaceId: wid,
  wedding,
  event,
  canSend,
}: {
  workspaceId: string;
  wedding: { name: string; timezone: string };
  event: { id: string; name: string };
  /** The owner's `external.send`; everyone else reads and discards. */
  canSend: boolean;
}) {
  const provider = getMailProvider();
  const now = new Date();
  const [messages, guestData, recipients] = await Promise.all([
    loadGuestMessages(wid, event.id),
    loadGuests(wid),
    eventRecipients(wid, event.id, wedding, now),
  ]);
  const guestName = new Map(guestData.guests.map((g) => [g.id, g.fullName]));
  const open = messages.filter(
    (m) => m.status === "draft" || m.status === "failed" || m.status === "sending",
  );
  const done = messages.filter((m) => m.status === "sent" || m.status === "cancelled");

  return (
    <section aria-labelledby="emails-heading" id="emails" className="scroll-mt-24 space-y-4">
      <h3 id="emails-heading" className="font-serif text-headline-sm">
        Emails
      </h3>
      <p className="text-body-md" data-testid="guest-mail-status">
        {guestEmailNote(mailMode(provider))}
      </p>
      <section aria-labelledby="prepare-heading" className="space-y-4">
        <Card className="space-y-3">
          <h4 id="prepare-heading" className="font-serif text-headline-sm text-ink">
            Prepare emails for {event.name}
          </h4>
          {recipients?.invited === 0 && (
            <p className="text-body-md" data-testid="recipients">
              No one has a working invitation to {event.name} yet, so there’s no one to email.
            </p>
          )}
          {recipients && recipients.invited > 0 && (
            <dl
              className="grid gap-x-6 gap-y-3 text-body-md sm:grid-cols-2"
              data-testid="recipients"
            >
              <div>
                <dt className="text-label-md font-semibold text-ink-muted">Reply confirmations</dt>
                <dd>{recipientsText("rsvp_confirmation", recipients.confirmations)}</dd>
              </div>
              <div>
                <dt className="text-label-md font-semibold text-ink-muted">Reply reminders</dt>
                <dd>{recipientsText("reply_reminder", recipients.reminders)}</dd>
              </div>
            </dl>
          )}
          {recipients && withoutEmailText(recipients.withoutEmail) && (
            <p className="text-body-md">{withoutEmailText(recipients.withoutEmail)}</p>
          )}
          <p className="text-body-sm text-ink-muted">
            One email per address. Preparing again skips anyone who already has an email for the
            same replies (or a reminder today).{" "}
            <InfoNote label="Which emails have a reply link">
              Each reminder gets a new reply link of its own when you approve it, opening the same
              answers as their invitation&apos;s link, which keeps working. Confirmations have no
              link: they ask guests to use the one from their invitation.
            </InfoNote>
          </p>
          <PrepareMessages workspaceId={wid} eventId={event.id} eventName={event.name} />
        </Card>
      </section>

      <section aria-labelledby="review-heading" className="space-y-4">
        <h4 id="review-heading" className="font-serif text-headline-sm">
          To review ({open.length})
        </h4>
        {!canSend && open.length > 0 && (
          <p className="text-body-md text-ink-muted">
            Only the workspace owner can approve sending. You can read and discard emails.
          </p>
        )}
        {open.length === 0 ? (
          <CollectionEmpty
            kind="none"
            title="No emails waiting"
            help="Emails you prepare above appear here to read and approve one at a time."
          />
        ) : (
          <ul className="space-y-4">
            {open.map((m) => (
              <MessageCard
                key={m.id}
                message={m}
                name={guestName.get(m.guestId) ?? "Guest"}
                now={now}
              >
                {m.status === "sending" && statusOf(m, now).label === "Sending" ? (
                  <p className="text-body-md text-ink-muted">Being sent now. Reload in a moment.</p>
                ) : (
                  <MessageActions
                    workspaceId={wid}
                    messageId={m.id}
                    version={m.version}
                    recipient={guestName.get(m.guestId) ?? m.recipientEmail}
                    canSend={canSend && provider.configured}
                    canDiscard={m.status !== "sending"}
                    retry={m.status !== "draft"}
                  />
                )}
                {m.status === "sending" && statusOf(m, now).label === "Result unknown" && (
                  <p className="text-body-md">
                    {m.kind === "reply_reminder"
                      ? "We didn’t hear back about this one. Trying again sends it with a new reply link and stops the earlier one, so they may get it twice, but only the newest link works."
                      : "We didn’t hear back about this one. Trying again uses the same email reference, so the email service won’t send it twice."}
                  </p>
                )}
              </MessageCard>
            ))}
          </ul>
        )}
      </section>

      {done.length > 0 && (
        <section aria-labelledby="history-heading" className="space-y-4">
          <h4 id="history-heading" className="font-serif text-headline-sm">
            Sent and discarded ({done.length})
          </h4>
          <ul className="space-y-4">
            {done.map((m) => (
              <MessageCard
                key={m.id}
                message={m}
                name={guestName.get(m.guestId) ?? "Guest"}
                now={now}
              >
                {m.replyLink && (
                  <ReplyLinkLine
                    link={m.replyLink}
                    now={now}
                    action={
                      !m.replyLink.revokedAt && new Date(m.replyLink.expiresAt) > now ? (
                        <StopReplyLink
                          workspaceId={wid}
                          messageId={m.id}
                          recipient={guestName.get(m.guestId) ?? m.recipientEmail}
                        />
                      ) : null
                    }
                  />
                )}
              </MessageCard>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

function MessageCard({
  message: m,
  name,
  now,
  children,
}: {
  message: GuestMessageRecord;
  name: string;
  now: Date;
  children?: ReactNode;
}) {
  const status = statusOf(m, now);
  return (
    <Card as="li" className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <h5 className="text-label-lg font-semibold">
            {KIND_LABEL[m.kind]} to {name}
          </h5>
          <p className="break-all text-body-md text-ink-muted">{m.recipientEmail}</p>
        </div>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      <details className="rounded-control border border-border-hairline">
        <summary className="flex min-h-11 cursor-pointer items-center px-4 text-label-lg font-semibold">
          Read the email<span className="sr-only"> to {name}</span>
        </summary>
        <div className="space-y-2 border-t border-border-hairline px-4 py-3">
          <p className="text-body-md">
            <span className="font-semibold">Subject:</span> {m.subject}
          </p>
          <MessageBody body={m.body} />
        </div>
      </details>
      <p className="text-body-md text-ink-muted">
        Prepared {when(m.createdAt)}
        {m.sentAt &&
          (m.provider === "dev-sink"
            ? ` · captured by the local test sink ${when(m.sentAt)}, not delivered`
            : ` · handed to the email service ${when(m.sentAt)}`)}
        {m.status === "failed" && m.lastError && ` · ${m.lastError}`}
      </p>
      {children}
    </Card>
  );
}

/** The stored text, with a reminder's placeholder shown as what happens to it; never a link. */
function MessageBody({ body }: { body: string }) {
  const parts = replyLinkParts(body);
  if (!parts) return <p className="whitespace-pre-wrap break-words text-body-md">{body}</p>;
  return (
    <div className="whitespace-pre-wrap break-words text-body-md">
      {parts.before}
      {"\n"}
      <span className="my-1 inline-block rounded-control border border-dashed border-border-hairline px-2 py-1 text-ink-muted">
        A new reply link is added when this is sent.
      </span>
      {"\n"}
      {parts.after}
    </div>
  );
}

const STOPPED: Record<string, string> = {
  stopped: "stopped by you",
  invitation_revoked: "stopped when the invitation was revoked",
  new_link: "stopped when the invitation got a new link",
  party_revoked: "stopped when the link for all events was revoked",
  party_new_link: "stopped when the link for all events was replaced",
  resent: "replaced when this email was sent again",
  not_sent: "stopped because the email wasn’t sent",
};

function ReplyLinkLine({
  link,
  now,
  action,
}: {
  link: ReplyLinkState;
  now: Date;
  action: ReactNode;
}) {
  const opens = link.opens === "party" ? "their replies for all events" : "their replies";
  const text = link.revokedAt
    ? `Its reply link no longer works: ${STOPPED[link.revokedReason ?? ""] ?? "stopped"}.`
    : new Date(link.expiresAt) <= now
      ? "Its reply link has expired."
      : `Its reply link opens ${opens} until ${when(link.expiresAt)}.`;
  return (
    <div className="flex flex-wrap items-center gap-3" data-testid="reply-link-state">
      <p className="text-body-md">{text}</p>
      {action}
    </div>
  );
}
