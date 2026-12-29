/**
 * What the invitations page and guest emails say about one event's invitations (RD-05C). Pure.
 *
 * Creating a link, copying it, marking it shared and sending an email are separate steps
 * (docs/04-UX-FLOWS.md "Guests to events"). Nothing here claims delivery: "shared" is only what
 * the couple told us, and the email service can only say it accepted an email.
 */
import { invitationState, type InvitationFacts, type InvitationState } from "./invitation";

export type OverviewInvitation = InvitationFacts & {
  deliveryStatus: "not_sent" | "shared_manually";
  /** Its link has been made (ADR-078). False: prepared, not sent yet. */
  issued: boolean;
};

export type ReplyByDates =
  | { kind: "none" }
  /** Every working invitation with a date shares it; `withoutDate` have none. */
  | { kind: "one"; iso: string; withoutDate: number }
  | { kind: "several"; earliest: string; withoutDate: number };

export type LinkCounts = {
  /** Prepared invitations whose link has not been made (ADR-078). */
  notSent: number;
  /** Working links (open or past the reply date) the couple marked as shared. */
  shared: number;
  /** Working links not marked as shared yet. */
  notShared: number;
  expired: number;
  revoked: number;
};

/** Reply-by dates and link sharing across one event's invitations. Revoked ones set no date. */
export function invitationOverview(
  invitations: readonly OverviewInvitation[],
  now: Date,
): { links: LinkCounts; replyBy: ReplyByDates } {
  const links: LinkCounts = { notSent: 0, shared: 0, notShared: 0, expired: 0, revoked: 0 };
  const dates = new Set<string>();
  let withoutDate = 0;
  for (const inv of invitations) {
    const state = invitationState(inv, now);
    if (state === "revoked") {
      links.revoked += 1;
      continue;
    }
    if (state === "expired") links.expired += 1;
    else if (!inv.issued) links.notSent += 1;
    else if (inv.deliveryStatus === "shared_manually") links.shared += 1;
    else links.notShared += 1;
    if (state === "expired") continue;
    if (inv.deadline === null) withoutDate += 1;
    else dates.add(inv.deadline);
  }
  const sorted = [...dates].sort(
    (a, b) => new Date(a).getTime() - new Date(b).getTime() || a.localeCompare(b),
  );
  const replyBy: ReplyByDates =
    sorted.length === 0
      ? { kind: "none" }
      : sorted.length === 1
        ? { kind: "one", iso: sorted[0]!, withoutDate }
        : { kind: "several", earliest: sorted[0]!, withoutDate };
  return { links, replyBy };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "1 shared by you · 2 not shared yet · 1 expired · 1 revoked", leaving out zeros. */
export function linkCountsText(links: LinkCounts): string {
  const parts = [
    links.notSent > 0 ? `${links.notSent} not sent yet` : null,
    links.shared > 0 ? `${links.shared} shared by you` : null,
    links.notShared > 0 ? `${links.notShared} not shared yet` : null,
    links.expired > 0 ? `${links.expired} expired` : null,
    links.revoked > 0 ? `${links.revoked} revoked` : null,
  ].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(" · ") : "No links yet";
}

/** Guests on the list who could still be invited to this event. */
export function stillToInviteText(count: number): string {
  return count === 0
    ? "Everyone on your guest list is invited."
    : `${plural(count, "guest", "guests")} on your list not invited yet.`;
}

export type InvitationCommands = {
  markShared: boolean;
  markNotShared: boolean;
  /** A new link keeps the invitation's end date, so an expired one would not work. */
  newLink: boolean;
  changeAnswer: boolean;
  revoke: boolean;
};

/** What can be done to one invitation in its current state. The server checks again. */
export function invitationCommands(
  state: InvitationState,
  shared: boolean,
  /** Its link has been made (ADR-078). Without one there is nothing to mark as shared. */
  issued = true,
): InvitationCommands {
  const working = state === "open" || state === "closed";
  const live = state !== "revoked";
  return {
    markShared: working && !shared && issued,
    markNotShared: live && shared && issued,
    newLink: working,
    changeAnswer: live,
    revoke: live,
  };
}

const names = (list: readonly string[]) =>
  list.length <= 1
    ? (list[0] ?? "")
    : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;

/**
 * What revoking one event invitation changes (`revoke_invitation`): the link stops working, every
 * active person on it leaves the event (their seats are released through the seating rules, which
 * move a finalized plan on a revision) and the invitation can't be restored. Guest records stay,
 * and they can be invited again with a new link.
 */
export function revocationEffects(input: {
  eventName: string;
  /** Active people on the invitation, plus-ones included. */
  people: readonly string[];
  shared: boolean;
  /** Also covered by a live link for all events. */
  inAllEventsLink: boolean;
}): { changes: string[]; unchanged: string[] } {
  const { eventName } = input;
  const changes = ["The link stops working now. A revoked link can’t be turned back on."];
  if (input.people.length > 0) {
    changes.push(
      `${names(input.people)} ${input.people.length === 1 ? "comes" : "come"} off the ${eventName} guest list and no longer ${input.people.length === 1 ? "counts" : "count"} toward its replies, meals or planning number.`,
      `${input.people.length === 1 ? "Any seat they hold" : "Any seats they hold"} at ${eventName} ${input.people.length === 1 ? "is" : "are"} released. If its seating plan is finalized, the plan goes out of date.`,
    );
  }
  if (input.inAllEventsLink) {
    changes.push(
      `Their link for all events stops covering ${eventName}. It keeps working for their other events.`,
    );
  }
  if (input.shared) {
    changes.push(
      "You marked this link as shared, so they may still try it. It will say it no longer works.",
    );
  }
  return {
    changes,
    unchanged: [
      "Their guest records and their other events don’t change.",
      "Signed bookings, contracts and payments don’t change.",
      "To invite them again, use Invite guests. They get a new link and answer again.",
    ],
  };
}

/** What revoking a household's link for all events changes (`revoke_party_link`). */
export function partyRevocationEffects(events: readonly string[]): {
  changes: string[];
  unchanged: string[];
} {
  return {
    changes: ["The link for all events stops working now. It can’t be turned back on."],
    unchanged: [
      `Their link for each event keeps working${events.length > 0 ? ` (${names(events)})` : ""}.`,
      "Answers they already gave stay, and no one leaves an event.",
    ],
  };
}

export type MailMode = "off" | "test" | "live";

export function mailMode(provider: { configured: boolean; captureOnly: boolean }): MailMode {
  return !provider.configured ? "off" : provider.captureOnly ? "test" : "live";
}

/**
 * What "Shared" means. The page says it once, behind an Info button beside the link counts
 * (RF-08A), so the mail note below does not repeat it.
 */
export const SHARED_MEANING =
  "“Shared” means you told us you shared the link, not that it was delivered or read.";

/** The invitations page: links are always shared by the couple; email never carries them. */
export function invitationMailNote(mode: MailMode): string {
  return mode === "live"
    ? "Invitation links aren’t emailed from here: copy each one and share it yourself."
    : `${mode === "test" ? "Email is in test mode and reaches no one" : "Email sending isn’t set up"}, so copy each link and share it yourself.`;
}

/** Guest emails: what approving an email does in this mode. */
export function guestEmailNote(mode: MailMode): string {
  return mode === "off"
    ? "Email sending isn't set up yet. You can prepare and read emails here, but none can be sent."
    : mode === "test"
      ? "Test mode: an approved email is captured here and is not delivered to anyone."
      : "Email sending is set up. An approved email is handed to the email service; we can't tell whether it was delivered or read.";
}

/** Who a "Prepare" press would reach now, before anything already prepared is skipped. */
export function recipientsText(
  kind: "rsvp_confirmation" | "reply_reminder",
  addresses: number,
): string {
  if (kind === "rsvp_confirmation") {
    return addresses === 0
      ? "No one yet: no guest with an email address has replied."
      : `${plural(addresses, "address", "addresses")} for guests who replied.`;
  }
  return addresses === 0
    ? "No one: everyone with an email address on an open invitation has replied."
    : `${plural(addresses, "address", "addresses")} for guests still waiting to reply.`;
}

/** Status of the people a Prepare press can't reach, if any. */
export function withoutEmailText(count: number): string | null {
  return count === 0
    ? null
    : `${plural(count, "person", "people")} invited to this event ${count === 1 ? "has" : "have"} no email address, so they can only be reached through their link.`;
}
