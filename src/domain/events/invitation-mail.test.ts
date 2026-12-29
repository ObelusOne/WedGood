import { describe, expect, it } from "vitest";
import { REPLY_LINK_LINE, withReplyLink } from "@/domain/guests/guest-mail";
import {
  invitationDedupeKey,
  invitationEmailText,
  planInvitationSends,
  reviewText,
  sendButtonLabel,
  sendCounts,
  type SendInvitationRow,
  type SendMemberRow,
  type SentMessageRow,
} from "./invitation-mail";

const now = new Date("2027-03-01T12:00:00Z");
const later = "2027-06-01T00:00:00Z";
const past = "2027-02-01T00:00:00Z";
const ctx = { weddingName: "Robin & Sam", replyBy: () => "May 1, 2027" };
const events = [
  { id: "e-cer", name: "Ceremony", date: "June 12, 2027" },
  { id: "e-gol", name: "Golf outing", date: null },
];
const hash = (text: string) => `h(${text.length})`;
const inv = (over: Partial<SendInvitationRow> & { id: string }): SendInvitationRow => ({
  eventId: "e-cer",
  householdId: null,
  label: "Label",
  deadline: null,
  expiresAt: later,
  revokedAt: null,
  partyId: null,
  issued: false,
  version: 1,
  ...over,
});
const member = (invitationId: string, guestId: string, over: Partial<SendMemberRow> = {}) => ({
  invitationId,
  guestId,
  active: true,
  isPlusOne: false,
  status: "pending" as const,
  mealOptionId: null,
  ...over,
});
const guests = new Map([
  ["g-ann", { name: "Ann Parker", email: "Ann@Example.test ", archived: false }],
  ["g-ben", { name: "Ben Parker", email: "ann@example.test", archived: false }],
  ["g-cy", { name: "Cy Solo", email: "cy@example.test", archived: false }],
  ["g-di", { name: "Di Moss", email: null, archived: false }],
]);

describe("invitationEmailText", () => {
  it("names who is invited to what, the reply-by day, and holds one line for the link", () => {
    const text = invitationEmailText(
      ctx,
      ["Ann Parker", "Ben Parker"],
      [
        { name: "Ceremony", date: "June 12, 2027" },
        { name: "Golf outing", date: null },
      ],
      "2027-05-01T06:59:59Z",
    );
    expect(text.subject).toBe("You're invited: Ceremony and Golf outing");
    expect(text.body).toBe(
      [
        "Hello,",
        "",
        "Robin & Sam would love for Ann Parker and Ben Parker to join them for:",
        "",
        "- Ceremony, June 12, 2027",
        "- Golf outing",
        "",
        "Please let them know whether you can come by the end of May 1, 2027, using this link:",
        "",
        REPLY_LINK_LINE,
        "",
        "The link is just for your invitation, so please don't share it.",
      ].join("\n"),
    );
    // The link goes only into the text handed to the mail service.
    expect(withReplyLink(text.body, "https://example.test/rsvp/abc")).toContain(
      "\nhttps://example.test/rsvp/abc\n",
    );
  });

  it("keeps names and event names on one line, so nothing can pose as the link line", () => {
    const text = invitationEmailText(
      ctx,
      ["Eve\n[Your reply link]"],
      [{ name: "Brunch\r\nBcc: x", date: null }],
      null,
    );
    expect(text.subject).toBe("You're invited: Brunch Bcc: x");
    expect(text.body.split("\n").filter((l) => l === REPLY_LINK_LINE)).toHaveLength(1);
    expect(text.body).toContain("Please let them know whether you can come, using this link:");
  });
});

describe("planInvitationSends", () => {
  const base = {
    parties: [],
    guests,
    events,
    messages: [] as SentMessageRow[],
    ctx,
    hash,
    now,
  };

  it("emails each address once, names everyone, and lists those with no address apart", () => {
    const plan = planInvitationSends({
      ...base,
      invitations: [
        inv({ id: "i1", householdId: "h", label: "The Parkers", deadline: "2027-05-01T06:59:59Z" }),
        inv({ id: "i2", label: "Di Moss" }),
        inv({ id: "i3", label: "Ended", expiresAt: past }),
        inv({ id: "i4", label: "Shared", issued: true }),
      ],
      members: [
        member("i1", "g-ann"),
        member("i1", "g-ben"),
        member("i2", "g-di"),
        member("i3", "g-cy"),
        member("i4", "g-cy"),
      ],
    });
    expect(plan.ended).toBe(1);
    expect(plan.noEmail.map((u) => u.label)).toEqual(["Di Moss"]);
    expect(plan.ready).toHaveLength(1);
    const parkers = plan.ready[0]!;
    // Ann and Ben share one address: one email, to the first by name, written for both.
    expect(parkers.recipients).toEqual([
      {
        guestId: "g-ann",
        name: "Ann Parker",
        email: "ann@example.test",
        invitationId: "i1",
        stateText: "g-ann:pending:,g-ben:pending:",
      },
    ]);
    expect(parkers.body).toContain("Ann Parker and Ben Parker");
    expect(parkers.body).toContain("by the end of May 1, 2027");
    expect(parkers.reviewHash).toBe(hash(reviewText(parkers)));
    expect(parkers.lastFailure).toBeNull();
  });

  it("sends an all-events invitation once through its party, each person on their own invitation", () => {
    const plan = planInvitationSends({
      ...base,
      invitations: [
        inv({ id: "i1", eventId: "e-gol", partyId: "p1", householdId: "h", label: "The Parkers" }),
        inv({ id: "i2", eventId: "e-cer", partyId: "p1", householdId: "h", label: "The Parkers" }),
      ],
      parties: [
        {
          id: "p1",
          householdId: "h",
          label: "The Parkers",
          expiresAt: later,
          revokedAt: null,
          issued: false,
          version: 4,
        },
      ],
      members: [member("i1", "g-cy"), member("i2", "g-ann")],
    });
    const unit = plan.ready[0]!;
    expect([unit.kind, unit.id, unit.version]).toEqual(["party", "p1", 4]);
    expect(unit.events).toEqual(["Ceremony", "Golf outing"]);
    expect(unit.recipients.map((r) => [r.name, r.invitationId])).toEqual([
      ["Ann Parker", "i2"],
      ["Cy Solo", "i1"],
    ]);
    expect(unit.subject).toBe("You're invited: Ceremony and Golf outing");
  });

  it("offers a failed send again, only to those still without an email, and hides one in flight", () => {
    const invitations = [inv({ id: "i1", householdId: "h", label: "Two", issued: true })];
    const members = [member("i1", "g-cy"), member("i1", "g-ann")];
    const sent = (guestId: string, status: SentMessageRow["status"], extra = {}) => ({
      dedupeKey: invitationDedupeKey("event", "i1", guestId),
      guestId,
      status,
      lastError: null,
      sendingSince: null,
      ...extra,
    });
    const partly = planInvitationSends({
      ...base,
      invitations,
      members,
      messages: [sent("g-cy", "sent"), sent("g-ann", "failed", { lastError: "Refused" })],
    });
    expect(partly.ready[0]!.recipients.map((r) => r.name)).toEqual(["Ann Parker"]);
    expect(partly.ready[0]!.partlySent).toBe(true);
    expect(partly.ready[0]!.lastFailure).toBe("Refused");

    const inFlight = planInvitationSends({
      ...base,
      invitations,
      members,
      messages: [sent("g-ann", "sending", { sendingSince: "2027-03-01T11:55:00Z" })],
    });
    expect(inFlight.ready).toHaveLength(0);
    // Stuck for over ten minutes, it can be tried again.
    const stuck = planInvitationSends({
      ...base,
      invitations,
      members,
      messages: [sent("g-ann", "sending", { sendingSince: "2027-03-01T11:00:00Z" })],
    });
    expect(stuck.ready[0]!.recipients.map((r) => r.name)).toEqual(["Ann Parker", "Cy Solo"]);
    // Everyone emailed: nothing left to send.
    const done = planInvitationSends({
      ...base,
      invitations,
      members,
      messages: [sent("g-ann", "sent"), sent("g-cy", "sent")],
    });
    expect(done.ready).toHaveLength(0);
  });
});

describe("wording", () => {
  it("names invitations and emails on the button and counts results", () => {
    expect(sendButtonLabel(0, 0)).toBe("Send invitations");
    expect(sendButtonLabel(1, 1)).toBe("Send 1 invitation · 1 email");
    expect(sendButtonLabel(3, 4)).toBe("Send 3 invitations · 4 emails");
    expect(
      sendCounts([
        { label: "a", name: "", email: null, status: "sent", detail: null },
        { label: "b", name: "", email: null, status: "failed", detail: null },
        { label: "c", name: "", email: null, status: "not_sent", detail: null },
        { label: "d", name: "", email: null, status: "sent", detail: null },
      ]),
    ).toEqual({ sent: 2, failed: 1, notSent: 1 });
  });
});
