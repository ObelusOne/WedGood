import { describe, expect, it } from "vitest";
import {
  SHARE_LIMIT,
  defaultShareSelection,
  shareButtonLabel,
  shareKey,
  sharePreviewLines,
  shareUnits,
  type ShareInvitationRow,
  type ShareUnit,
} from "./share-by-hand";

const now = new Date("2027-03-01T12:00:00Z");
const later = "2027-06-01T00:00:00Z";
const past = "2027-02-01T00:00:00Z";
const events = [
  { id: "e-cer", name: "Ceremony" },
  { id: "e-gol", name: "Golf outing" },
];
const guests = new Map([
  ["g-ann", { name: "Ann Parker", email: null }],
  ["g-ben", { name: "Ben Parker", email: "  " }],
  ["g-cy", { name: "Cy Solo", email: "cy@example.test" }],
  ["g-di", { name: "Di Moss", email: null }],
]);
const inv = (over: Partial<ShareInvitationRow> & { id: string }): ShareInvitationRow => ({
  eventId: "e-cer",
  householdId: null,
  label: "Label",
  expiresAt: later,
  revokedAt: null,
  partyId: null,
  issued: false,
  version: 1,
  ...over,
});

describe("shareUnits", () => {
  it("lists a party once with every event, and a lone invitation on its own", () => {
    const list = shareUnits({
      invitations: [
        inv({ id: "i1", eventId: "e-gol", householdId: "h", label: "The Parkers", partyId: "p1" }),
        inv({ id: "i2", eventId: "e-cer", householdId: "h", label: "The Parkers", partyId: "p1" }),
        inv({ id: "i3", label: "Cy Solo" }),
      ],
      parties: [
        {
          id: "p1",
          householdId: "h",
          label: "The Parkers",
          expiresAt: later,
          revokedAt: null,
          issued: false,
          version: 3,
        },
      ],
      members: [
        { invitationId: "i1", eventId: "e-gol", guestId: "g-ann", active: true },
        { invitationId: "i2", eventId: "e-cer", guestId: "g-ann", active: true },
        { invitationId: "i2", eventId: "e-cer", guestId: "g-ben", active: true },
        { invitationId: "i3", eventId: "e-cer", guestId: "g-cy", active: true },
      ],
      guests,
      events,
      now,
    });
    expect(list.ended).toBe(0);
    expect(list.units).toEqual<ShareUnit[]>([
      {
        kind: "event",
        id: "i3",
        version: 1,
        label: "Cy Solo",
        household: false,
        guests: [{ name: "Cy Solo", events: ["Ceremony"] }],
        events: ["Ceremony"],
        hasEmail: true,
      },
      {
        kind: "party",
        id: "p1",
        version: 3,
        label: "The Parkers",
        household: true,
        guests: [
          { name: "Ann Parker", events: ["Ceremony", "Golf outing"] },
          { name: "Ben Parker", events: ["Ceremony"] },
        ],
        events: ["Ceremony", "Golf outing"],
        // Ben's address is blank, which is no address.
        hasEmail: false,
      },
    ]);
  });

  it("leaves out issued, revoked and empty invitations, and counts ended ones apart", () => {
    const list = shareUnits({
      invitations: [
        inv({ id: "i1", issued: true }),
        inv({ id: "i2", revokedAt: past }),
        inv({ id: "i3", expiresAt: past }),
        inv({ id: "i4" }),
        inv({ id: "i5", label: "Di Moss" }),
      ],
      parties: [],
      members: [
        { invitationId: "i1", eventId: "e-cer", guestId: "g-ann", active: true },
        { invitationId: "i2", eventId: "e-cer", guestId: "g-ann", active: true },
        { invitationId: "i3", eventId: "e-cer", guestId: "g-ann", active: true },
        // Nobody active on i4: nothing to share.
        { invitationId: "i4", eventId: "e-cer", guestId: "g-ann", active: false },
        { invitationId: "i5", eventId: "e-cer", guestId: "g-di", active: true },
      ],
      guests,
      events,
      now,
    });
    expect(list.units.map((u) => u.id)).toEqual(["i5"]);
    expect(list.ended).toBe(1);
  });
});

describe("selection and wording", () => {
  const unit = (id: string, hasEmail: boolean): ShareUnit => ({
    kind: "event",
    id,
    version: 1,
    label: id,
    household: false,
    guests: [{ name: id, events: ["Ceremony"] }],
    events: ["Ceremony"],
    hasEmail,
  });

  it("ticks only people without an email address, up to the limit", () => {
    expect([...defaultShareSelection([unit("a", false), unit("b", true)])]).toEqual(["event:a"]);
    const many = Array.from({ length: SHARE_LIMIT + 5 }, (_, i) => unit(`n${i}`, false));
    expect(defaultShareSelection(many).size).toBe(SHARE_LIMIT);
    expect(shareKey({ kind: "party", id: "p" })).toBe("party:p");
  });

  it("names the links and guests, and says the links are shown once", () => {
    expect(shareButtonLabel(0, 0)).toBe("Make links");
    expect(shareButtonLabel(1, 1)).toBe("Make 1 link · 1 guest");
    expect(shareButtonLabel(3, 5)).toBe("Make 3 links · 5 guests");
    expect(sharePreviewLines(0, 0)).toEqual(["Tick an invitation to make its link."]);
    const lines = sharePreviewLines(2, 3);
    expect(lines[0]).toBe(
      "2 links will be made, for 3 guests. Each one is marked Shared by you, and its guests move from Not sent yet to Waiting.",
    );
    expect(lines.join(" ")).toContain("shown only once");
    expect(lines.join(" ")).toContain("Nothing is sent by the app.");
  });
});
