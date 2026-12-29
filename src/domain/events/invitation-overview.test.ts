import { describe, expect, it } from "vitest";
import {
  guestEmailNote,
  invitationCommands,
  invitationMailNote,
  SHARED_MEANING,
  invitationOverview,
  linkCountsText,
  mailMode,
  partyRevocationEffects,
  recipientsText,
  revocationEffects,
  stillToInviteText,
  withoutEmailText,
  type OverviewInvitation,
} from "./invitation-overview";

const now = new Date("2027-01-10T12:00:00Z");
const inv = (over: Partial<OverviewInvitation> = {}): OverviewInvitation => ({
  revokedAt: null,
  expiresAt: "2027-03-01T04:59:59Z",
  deadline: "2027-02-01T04:59:59Z",
  deliveryStatus: "not_sent",
  issued: true,
  ...over,
});

describe("invitationOverview", () => {
  it("counts shared, unshared, expired and revoked links separately", () => {
    const { links } = invitationOverview(
      [
        inv({ deliveryStatus: "shared_manually" }),
        inv(),
        inv({ expiresAt: "2027-01-01T00:00:00Z", deliveryStatus: "shared_manually" }),
        inv({ revokedAt: "2027-01-05T00:00:00Z", deliveryStatus: "shared_manually" }),
        // Past the reply date still works, so it counts as a working link.
        inv({ deadline: "2027-01-05T00:00:00Z" }),
      ],
      now,
    );
    expect(links).toEqual({ notSent: 0, shared: 1, notShared: 2, expired: 1, revoked: 1 });
    expect(linkCountsText(links)).toBe(
      "1 shared by you · 2 not shared yet · 1 expired · 1 revoked",
    );
    expect(linkCountsText({ notSent: 0, shared: 0, notShared: 0, expired: 0, revoked: 0 })).toBe(
      "No links yet",
    );
  });

  it("counts prepared invitations as not sent yet, never as unshared links (ADR-078)", () => {
    const { links } = invitationOverview([inv({ issued: false }), inv()], now);
    expect(links).toMatchObject({ notSent: 1, notShared: 1 });
    expect(linkCountsText(links)).toBe("1 not sent yet · 1 not shared yet");
  });

  it("reports one reply-by date, several, or none, ignoring revoked and expired links", () => {
    expect(invitationOverview([inv(), inv(), inv({ deadline: null })], now).replyBy).toEqual({
      kind: "one",
      iso: "2027-02-01T04:59:59Z",
      withoutDate: 1,
    });
    expect(
      invitationOverview(
        [
          inv({ deadline: "2027-02-01T04:59:59Z" }),
          inv({ deadline: "2027-01-20T04:59:59Z" }),
          inv({ revokedAt: "2027-01-01T00:00:00Z", deadline: "2027-01-12T04:59:59Z" }),
          inv({ expiresAt: "2027-01-02T00:00:00Z", deadline: "2027-01-01T00:00:00Z" }),
        ],
        now,
      ).replyBy,
    ).toEqual({ kind: "several", earliest: "2027-01-20T04:59:59Z", withoutDate: 0 });
    expect(invitationOverview([inv({ deadline: null })], now).replyBy).toEqual({ kind: "none" });
    expect(invitationOverview([], now).replyBy).toEqual({ kind: "none" });
  });
});

describe("invitationCommands", () => {
  it("offers no shared marks for an invitation that is not sent, but still a link (ADR-078)", () => {
    expect(invitationCommands("open", false, false)).toMatchObject({
      markShared: false,
      markNotShared: false,
      newLink: true,
      revoke: true,
    });
  });

  it("never offers a new link or Mark as shared on an expired link", () => {
    expect(invitationCommands("expired", false)).toEqual({
      markShared: false,
      markNotShared: false,
      newLink: false,
      changeAnswer: true,
      revoke: true,
    });
    expect(invitationCommands("expired", true).markNotShared).toBe(true);
  });

  it("offers the working-link commands while open or past the reply date", () => {
    for (const state of ["open", "closed"] as const) {
      expect(invitationCommands(state, false)).toEqual({
        markShared: true,
        markNotShared: false,
        newLink: true,
        changeAnswer: true,
        revoke: true,
      });
      expect(invitationCommands(state, true)).toMatchObject({
        markShared: false,
        markNotShared: true,
      });
    }
  });

  it("offers nothing on a revoked invitation", () => {
    expect(Object.values(invitationCommands("revoked", true)).some(Boolean)).toBe(false);
  });
});

describe("revocationEffects", () => {
  it("names the people leaving the event and what stays", () => {
    const e = revocationEffects({
      eventName: "Reception",
      people: ["Ada Example", "Bo Example"],
      shared: true,
      inAllEventsLink: true,
    });
    expect(e.changes).toEqual([
      "The link stops working now. A revoked link can’t be turned back on.",
      "Ada Example and Bo Example come off the Reception guest list and no longer count toward its replies, meals or planning number.",
      "Any seats they hold at Reception are released. If its seating plan is finalized, the plan goes out of date.",
      "Their link for all events stops covering Reception. It keeps working for their other events.",
      "You marked this link as shared, so they may still try it. It will say it no longer works.",
    ]);
    expect(e.unchanged).toContain(
      "To invite them again, use Invite guests. They get a new link and answer again.",
    );
  });

  it("uses the singular for one person and leaves out lines that don't apply", () => {
    const e = revocationEffects({
      eventName: "Reception",
      people: ["Cy Example"],
      shared: false,
      inAllEventsLink: false,
    });
    expect(e.changes).toEqual([
      "The link stops working now. A revoked link can’t be turned back on.",
      "Cy Example comes off the Reception guest list and no longer counts toward its replies, meals or planning number.",
      "Any seat they hold at Reception is released. If its seating plan is finalized, the plan goes out of date.",
    ]);
  });

  it("says a party revocation keeps each event's link and every answer", () => {
    expect(partyRevocationEffects(["Rehearsal dinner", "Reception"]).unchanged).toEqual([
      "Their link for each event keeps working (Rehearsal dinner and Reception).",
      "Answers they already gave stay, and no one leaves an event.",
    ]);
  });
});

describe("mail wording", () => {
  it("never claims delivery in any mode", () => {
    for (const mode of ["off", "test", "live"] as const) {
      // The qualification lives in SHARED_MEANING, which the page shows once; the mail note says only
      // how links reach guests and never claims a delivery.
      expect(SHARED_MEANING).toMatch(/not that it was delivered or read/);
      expect(invitationMailNote(mode)).toMatch(/share it yourself/);
      expect(invitationMailNote(mode)).not.toMatch(/\bdelivered\b|\bsent to\b/i);
      expect(invitationMailNote(mode)).not.toMatch(/Shared/);
      expect(guestEmailNote(mode)).not.toMatch(
        /\b(?:is|has been) delivered\b|delivered to (?!anyone)/,
      );
    }
    expect(mailMode({ configured: false, captureOnly: false })).toBe("off");
    expect(mailMode({ configured: true, captureOnly: true })).toBe("test");
    expect(mailMode({ configured: true, captureOnly: false })).toBe("live");
    expect(invitationMailNote("off")).toMatch(/^Email sending isn’t set up, so copy each link/);
    expect(guestEmailNote("off")).toMatch(/none can be sent/);
  });

  it("describes recipients and people without an address", () => {
    expect(recipientsText("rsvp_confirmation", 0)).toMatch(/^No one yet/);
    expect(recipientsText("rsvp_confirmation", 1)).toBe("1 address for guests who replied.");
    expect(recipientsText("reply_reminder", 3)).toBe(
      "3 addresses for guests still waiting to reply.",
    );
    expect(withoutEmailText(0)).toBeNull();
    expect(withoutEmailText(1)).toMatch(/^1 person invited to this event has no email address/);
    expect(stillToInviteText(0)).toBe("Everyone on your guest list is invited.");
    expect(stillToInviteText(2)).toBe("2 guests on your list not invited yet.");
  });
});
