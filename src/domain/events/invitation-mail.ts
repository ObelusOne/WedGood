/**
 * Send invitations by email (ADR-078, INV-3). Pure: who each prepared invitation goes to, the
 * plain-text email, and the fingerprint that ties an approval to what was reviewed. The database
 * re-checks everything under its lock.
 *
 * An invitation (or an all-events invitation, through its party) goes to every person on it with an
 * address, one email per address, all naming the same people. Each email carries a link of its own,
 * made only when the email is approved; the stored text has `REPLY_LINK_LINE` where it goes. An
 * email may contain the wedding name, the events with their dates, the reply-by day and the names
 * on the invitation. Never addresses, notes, answers or anyone outside the invitation.
 */
import { cleanSubject, REPLY_LINK_LINE, replyStateText } from "@/domain/guests/guest-mail";
import { shareKey, type ShareKind } from "./share-by-hand";

export const SEND_LIMIT = 200;
export const RECIPIENTS_PER_INVITATION = 12;

export type SendInvitationRow = {
  id: string;
  eventId: string;
  householdId: string | null;
  label: string;
  deadline: string | null;
  expiresAt: string;
  revokedAt: string | null;
  partyId: string | null;
  issued: boolean;
  version: number;
};
export type SendPartyRow = {
  id: string;
  householdId: string | null;
  label: string;
  expiresAt: string;
  revokedAt: string | null;
  issued: boolean;
  version: number;
};
export type SendMemberRow = {
  invitationId: string;
  guestId: string;
  active: boolean;
  isPlusOne: boolean;
  status: "pending" | "accepted" | "declined";
  mealOptionId: string | null;
};
export type SendGuest = { name: string; email: string | null; archived: boolean };
/** An invitation email already in the outbox, found by its dedupe key. */
export type SentMessageRow = {
  dedupeKey: string;
  guestId: string;
  status: "draft" | "sending" | "sent" | "failed" | "cancelled";
  lastError: string | null;
  sendingSince: string | null;
};

export type SendRecipient = {
  guestId: string;
  name: string;
  email: string;
  /** The invitation of the unit this person is on (the outbox row's invitation). */
  invitationId: string;
  /** The reply fingerprint of that invitation, as app_private.guest_message_state hashes it. */
  stateText: string;
};

export type SendUnit = {
  kind: ShareKind;
  id: string;
  version: number;
  label: string;
  household: boolean;
  guests: { name: string; events: string[] }[];
  events: string[];
  recipients: SendRecipient[];
  subject: string;
  body: string;
  /** Why the last try didn't go out, when it didn't. */
  lastFailure: string | null;
  /** Someone on it already got their email; only the rest are sent now. */
  partlySent: boolean;
  /** Ties an approval to exactly this review: who, which text, which version. */
  reviewHash: string;
};

export type NoEmailUnit = {
  kind: ShareKind;
  id: string;
  label: string;
  household: boolean;
  guests: { name: string; events: string[] }[];
  events: string[];
};

export type SendPlan = {
  ready: SendUnit[];
  noEmail: NoEmailUnit[];
  /** Prepared invitations whose end date passed before they were sent. */
  ended: number;
};

export type InvitationMailContext = {
  weddingName: string;
  /** Readable reply-by day for a deadline, in the event's zone. */
  replyBy: (deadlineIso: string) => string;
};

function cleanLine(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function listOf(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The invitation email: who is invited to what, the reply-by day and the link's own line. */
export function invitationEmailText(
  ctx: InvitationMailContext,
  names: readonly string[],
  events: readonly { name: string; date: string | null }[],
  deadline: string | null,
): { subject: string; body: string } {
  const eventNames = events.map((e) => cleanLine(e.name));
  const eventLines = events.map(
    (e) => `- ${cleanLine(e.name)}${e.date ? `, ${cleanLine(e.date)}` : ""}`,
  );
  const who = listOf(names.map(cleanLine)) || "you";
  const lines = [
    "Hello,",
    "",
    `${cleanLine(ctx.weddingName)} would love for ${who} to join them for:`,
    "",
    ...eventLines,
    "",
    deadline
      ? `Please let them know whether you can come by the end of ${ctx.replyBy(deadline)}, using this link:`
      : "Please let them know whether you can come, using this link:",
    "",
    REPLY_LINK_LINE,
    "",
    "The link is just for your invitation, so please don't share it.",
  ];
  const body = lines.join("\n");
  return {
    subject: cleanSubject(`You're invited: ${listOf(eventNames)}`),
    body: body.length > 5000 ? `${body.slice(0, 4999)}…` : body,
  };
}

/** The outbox key for one person's email about one invitation (the database uses the same). */
export function invitationDedupeKey(kind: ShareKind, id: string, guestId: string): string {
  return `invite:${kind}:${id}:${guestId}`;
}

/** What the approval carries for one invitation, hashed by the caller's sha256. */
export function reviewText(unit: Omit<SendUnit, "reviewHash">): string {
  return JSON.stringify([
    unit.kind,
    unit.id,
    unit.version,
    unit.recipients.map((r) => [r.guestId, r.email, r.invitationId]),
    unit.subject,
    unit.body,
  ]);
}

/**
 * The prepared invitations that can be emailed now, and those with nobody to email. An invitation
 * is offered when it has no link yet, or when it was sent by email and someone's email didn't go
 * out (then only the people still without one). One being sent right now, or shared by hand, is not.
 */
export function planInvitationSends(input: {
  invitations: readonly SendInvitationRow[];
  parties: readonly SendPartyRow[];
  members: readonly SendMemberRow[];
  guests: ReadonlyMap<string, SendGuest>;
  /** Events in the order guests see them, with a readable date. */
  events: readonly { id: string; name: string; date: string | null }[];
  messages: readonly SentMessageRow[];
  ctx: InvitationMailContext;
  hash: (text: string) => string;
  now: Date;
}): SendPlan {
  const order = new Map(input.events.map((e, i) => [e.id, i]));
  const eventOf = new Map(input.events.map((e) => [e.id, e]));
  const byOrder = (a: string, b: string) => (order.get(a) ?? 99) - (order.get(b) ?? 99);
  const fresh = (m: SentMessageRow) =>
    m.status === "sending" &&
    m.sendingSince !== null &&
    input.now.getTime() - new Date(m.sendingSince).getTime() < 10 * 60_000;
  const messagesOf = new Map<string, SentMessageRow[]>();
  for (const m of input.messages) {
    const [, kind, id] = m.dedupeKey.split(":");
    const key = `${kind}:${id}`;
    messagesOf.set(key, [...(messagesOf.get(key) ?? []), m]);
  }

  const plan: SendPlan = { ready: [], noEmail: [], ended: 0 };
  const consider = (
    kind: ShareKind,
    row: { id: string; version: number; label: string; householdId: string | null },
    invitations: readonly SendInvitationRow[],
    issued: boolean,
  ) => {
    const key = shareKey({ kind, id: row.id });
    const sent = messagesOf.get(key) ?? [];
    if (sent.some(fresh)) return;
    // Issued without any email of ours: shared by hand (or a link made by hand). Not ours to send.
    if (issued && sent.length === 0) return;
    const sorted = [...invitations].sort((a, b) => byOrder(a.eventId, b.eventId));
    const people = new Map<string, { events: string[]; invitationId: string }>();
    for (const inv of sorted) {
      for (const m of input.members) {
        if (m.invitationId !== inv.id || !m.active) continue;
        const p = people.get(m.guestId);
        if (p) p.events.push(inv.eventId);
        else people.set(m.guestId, { events: [inv.eventId], invitationId: inv.id });
      }
    }
    if (people.size === 0) return;
    const guests = [...people]
      .map(([id, p]) => ({ id, ...p, guest: input.guests.get(id) }))
      .filter((g) => g.guest && !g.guest.archived)
      .sort((a, b) => a.guest!.name.localeCompare(b.guest!.name) || a.id.localeCompare(b.id));
    const events = sorted.map((i) => i.eventId);
    const named = (ids: readonly string[]) => ids.map((id) => eventOf.get(id)?.name ?? "Event");
    const shown = {
      kind,
      id: row.id,
      label: row.label,
      household: row.householdId !== null,
      guests: guests.map((g) => ({ name: g.guest!.name, events: named(g.events) })),
      events: named(events),
    };
    const done = new Set(sent.filter((m) => m.status === "sent").map((m) => m.guestId));
    const seen = new Set<string>();
    const recipients: SendRecipient[] = [];
    for (const g of guests) {
      const email = g.guest!.email?.trim().toLowerCase() ?? "";
      if (!email || seen.has(email)) continue;
      seen.add(email);
      if (done.has(g.id)) continue;
      recipients.push({
        guestId: g.id,
        name: g.guest!.name,
        email,
        invitationId: g.invitationId,
        stateText: replyStateText(input.members, g.invitationId),
      });
    }
    if (seen.size === 0) {
      if (!issued) plan.noEmail.push(shown);
      return;
    }
    if (recipients.length === 0) return;
    const deadlines = sorted.map((i) => i.deadline).filter((d): d is string => d !== null);
    const deadline = deadlines.length > 0 ? deadlines.sort()[0]! : null;
    const text = invitationEmailText(
      input.ctx,
      guests.map((g) => g.guest!.name),
      events.map((id) => ({
        name: eventOf.get(id)?.name ?? "Event",
        date: eventOf.get(id)?.date ?? null,
      })),
      deadline,
    );
    const failure = sent.find((m) => m.status === "failed" || m.status === "sending");
    const unit: Omit<SendUnit, "reviewHash"> = {
      ...shown,
      version: row.version,
      recipients: recipients.slice(0, RECIPIENTS_PER_INVITATION),
      subject: text.subject,
      body: text.body,
      lastFailure: failure ? (failure.lastError ?? "It didn't go out.") : null,
      partlySent: done.size > 0,
    };
    plan.ready.push({ ...unit, reviewHash: input.hash(reviewText(unit)) });
  };

  const ended = (row: { expiresAt: string }) => new Date(row.expiresAt) <= input.now;
  for (const party of input.parties) {
    if (party.revokedAt !== null) continue;
    if (ended(party)) {
      if (!party.issued) plan.ended += 1;
      continue;
    }
    consider(
      "party",
      party,
      input.invitations.filter((i) => i.partyId === party.id && i.revokedAt === null),
      party.issued,
    );
  }
  for (const inv of input.invitations) {
    if (inv.partyId !== null || inv.revokedAt !== null) continue;
    if (ended(inv)) {
      if (!inv.issued) plan.ended += 1;
      continue;
    }
    consider("event", inv, [inv], inv.issued);
  }
  const byLabel = <T extends { label: string; id: string }>(a: T, b: T) =>
    a.label.localeCompare(b.label) || a.id.localeCompare(b.id);
  plan.ready.sort(byLabel);
  plan.noEmail.sort(byLabel);
  return plan;
}

/** Why an invitation wasn't sent, in the couple's words. */
export const SEND_SKIP_REASON: Record<string, string> = {
  changed: "It changed since you reviewed it, so it wasn't sent. Review it again.",
  email: "An email address changed since you reviewed it, so it wasn't sent. Review it again.",
  sending: "It's already being sent.",
  gone: "It was sent, shared or removed since you reviewed it.",
};

export type SendResult = {
  label: string;
  name: string;
  email: string | null;
  status: "sent" | "failed" | "not_sent";
  detail: string | null;
};

export type SendState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "ok"; message: string; results: SendResult[]; captureOnly: boolean };

/** Counts for the result heading. */
export function sendCounts(results: readonly SendResult[]): {
  sent: number;
  failed: number;
  notSent: number;
} {
  return {
    sent: results.filter((r) => r.status === "sent").length,
    failed: results.filter((r) => r.status === "failed").length,
    notSent: results.filter((r) => r.status === "not_sent").length,
  };
}

/** "Send 3 invitations · 4 emails" for the approval button. */
export function sendButtonLabel(invitations: number, emails: number): string {
  if (invitations === 0) return "Send invitations";
  return `Send ${invitations} ${invitations === 1 ? "invitation" : "invitations"} · ${emails} ${emails === 1 ? "email" : "emails"}`;
}
