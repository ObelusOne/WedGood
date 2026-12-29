import { describe, expect, it } from "vitest";
import {
  buildGuestEventAnswers,
  isOverallReplyFilter,
  matchesOverallReply,
  overallReplyTotals,
  buildGuestReplies,
  describeSeat,
  isReplyFilter,
  matchesReply,
  replyTotals,
  type ReplyInput,
  type ReplyMember,
} from "./replies";

const now = new Date("2027-05-01T12:00:00Z");
const member = (guestId: string, over: Partial<ReplyMember> = {}): ReplyMember => ({
  guestId,
  invitationId: "inv-open",
  isPlusOne: false,
  active: true,
  status: "pending",
  mealOptionId: null,
  ...over,
});

function input(over: Partial<ReplyInput> = {}): ReplyInput {
  return {
    now,
    members: [],
    invitations: [
      {
        id: "inv-open",
        deadline: "2027-05-10T23:59:59Z",
        expiresAt: "2027-06-01T00:00:00Z",
        issued: true,
      },
      {
        id: "inv-late",
        deadline: "2027-04-30T23:59:59Z",
        expiresAt: "2027-06-01T00:00:00Z",
        issued: true,
      },
      { id: "inv-expired", deadline: null, expiresAt: "2027-04-01T00:00:00Z", issued: true },
      // Prepared, not sent (ADR-078), with a reply date already past.
      {
        id: "inv-unsent",
        deadline: "2027-04-30T23:59:59Z",
        expiresAt: "2027-06-01T00:00:00Z",
        issued: false,
      },
    ],
    mealOptions: [
      { id: "fish", name: "Fish", active: true },
      { id: "old", name: "Old menu", active: false },
    ],
    seats: [],
    ...over,
  };
}

describe("buildGuestReplies", () => {
  it("maps answers, meals and seats; guests with no active response are not invited", () => {
    const r = buildGuestReplies(
      input({
        members: [
          member("ada", { status: "accepted", mealOptionId: "fish" }),
          member("bo", { status: "declined", mealOptionId: "fish" }),
          member("cy"),
          member("old", { active: false, status: "accepted" }),
        ],
        seats: [
          { guestId: "ada", tableLabel: "Table 6", seatNumber: 4, tentative: false },
          { guestId: "bo", tableLabel: "Table 6", seatNumber: 5, tentative: false },
        ],
      }),
    );
    expect(r.byGuest.get("ada")).toMatchObject({ answer: "yes", meal: "Fish" });
    expect(r.byGuest.get("ada")?.seat).toEqual({
      tableLabel: "Table 6",
      seatNumber: 4,
      tentative: false,
    });
    // A decline never shows a meal, but keeps and shows its seat (ADR-070).
    expect(r.byGuest.get("bo")).toMatchObject({
      answer: "no",
      meal: null,
      seat: { tableLabel: "Table 6", seatNumber: 5, tentative: false },
    });
    expect(r.byGuest.get("cy")).toMatchObject({ answer: "waiting", replyClosed: false });
    expect(r.byGuest.has("old")).toBe(false);
    expect(matchesReply(r.byGuest.get("old"), "not_invited")).toBe(true);
  });

  it("marks waiting guests whose reply date or link has passed, using the same rule as the SQL", () => {
    const r = buildGuestReplies(
      input({
        members: [
          member("open"),
          member("late", { invitationId: "inv-late" }),
          member("expired", { invitationId: "inv-expired" }),
          member("orphan", { invitationId: "missing" }),
        ],
      }),
    );
    expect(r.byGuest.get("open")?.replyClosed).toBe(false);
    expect(r.byGuest.get("late")?.replyClosed).toBe(true);
    expect(r.byGuest.get("expired")?.replyClosed).toBe(true);
    expect(r.byGuest.get("orphan")?.replyClosed).toBe(true);
  });

  it("a reply date exactly now is still open (deadline >= now)", () => {
    const r = buildGuestReplies(
      input({
        invitations: [
          {
            id: "inv-open",
            deadline: now.toISOString(),
            expiresAt: "2027-06-01T00:00:00Z",
            issued: true,
          },
        ],
        members: [member("a")],
      }),
    );
    expect(r.byGuest.get("a")?.replyClosed).toBe(false);
  });

  it("keeps the name of an inactive meal someone already chose", () => {
    const r = buildGuestReplies(
      input({ members: [member("a", { status: "accepted", mealOptionId: "old" })] }),
    );
    expect(r.byGuest.get("a")?.meal).toBe("Old menu");
  });

  it("asks for a meal only when the event offers one or someone chose one", () => {
    expect(buildGuestReplies(input({ mealOptions: [] })).asksMeal).toBe(false);
    expect(
      buildGuestReplies(input({ mealOptions: [{ id: "x", name: "X", active: false }] })).asksMeal,
    ).toBe(false);
    expect(buildGuestReplies(input()).asksMeal).toBe(true);
  });

  it("refuses two active responses for one guest", () => {
    expect(() => buildGuestReplies(input({ members: [member("a"), member("a")] }))).toThrow(
      /more than one/,
    );
  });
});

describe("filters and totals", () => {
  const replies = buildGuestReplies(
    input({
      members: [
        member("seated", { status: "accepted", mealOptionId: "fish" }),
        member("tentative", { status: "accepted", mealOptionId: "fish" }),
        member("nomeal", { status: "accepted" }),
        member("wait"),
        member("waitseat"),
        member("no", { status: "declined" }),
      ],
      seats: [
        { guestId: "seated", tableLabel: "T1", seatNumber: null, tentative: false },
        { guestId: "tentative", tableLabel: "T1", seatNumber: 2, tentative: true },
        { guestId: "waitseat", tableLabel: "T2", seatNumber: 1, tentative: true },
      ],
    }),
  );
  const ids = ["seated", "tentative", "nomeal", "wait", "waitseat", "no", "stranger"];

  it("counts each filter the way event_demand does", () => {
    expect(replyTotals(ids, replies)).toEqual({
      yes: 3,
      waiting: 2,
      not_sent: 0,
      // Both waiting guests are on an open link.
      late: 0,
      no: 1,
      not_invited: 1,
      no_meal: 1,
      // A tentative seat is not a confirmed seat.
      not_seated: 2,
    });
  });

  it("finds guests who didn't answer by the reply date or before the link ran out (GC-3)", () => {
    const late = buildGuestReplies(
      input({
        members: [
          member("open"),
          member("pastDate", { invitationId: "inv-late" }),
          member("expired", { invitationId: "inv-expired" }),
          member("answeredLate", { invitationId: "inv-late", status: "declined" }),
        ],
      }),
    );
    const all = ["open", "pastDate", "expired", "answeredLate", "stranger"];
    expect(all.filter((id) => matchesReply(late.byGuest.get(id), "late"))).toEqual([
      "pastDate",
      "expired",
    ]);
    expect(replyTotals(all, late)).toMatchObject({ waiting: 3, late: 2 });
  });

  it("a prepared invitation is not sent yet, and never late even past its reply date (ADR-078)", () => {
    const r = buildGuestReplies(
      input({
        members: [
          member("unsent", { invitationId: "inv-unsent" }),
          member("waits", { invitationId: "inv-late" }),
          member("answered", { invitationId: "inv-unsent", status: "accepted" }),
        ],
      }),
    );
    expect(r.byGuest.get("unsent")).toMatchObject({ answer: "not_sent", replyClosed: false });
    expect(r.byGuest.get("answered")?.answer).toBe("yes");
    expect(replyTotals(["unsent", "waits", "answered"], r)).toMatchObject({
      waiting: 1,
      not_sent: 1,
      late: 1,
      yes: 1,
    });
    expect(matchesReply(r.byGuest.get("unsent"), "late")).toBe(false);
  });

  it("filters guests and treats an empty filter as everyone", () => {
    expect(ids.filter((id) => matchesReply(replies.byGuest.get(id), "not_seated"))).toEqual([
      "tentative",
      "nomeal",
    ]);
    expect(ids.filter((id) => matchesReply(replies.byGuest.get(id), ""))).toHaveLength(7);
  });

  it("validates filter values from the URL", () => {
    expect(isReplyFilter("no_meal")).toBe(true);
    expect(isReplyFilter("accepted")).toBe(false);
    expect(isReplyFilter(undefined)).toBe(false);
  });

  it("describes seats in plain words", () => {
    expect(describeSeat({ tableLabel: "Table 6", seatNumber: 4, tentative: false })).toBe(
      "Table 6 · seat 4",
    );
    expect(describeSeat({ tableLabel: "Table 6", seatNumber: null, tentative: true })).toBe(
      "Table 6 · tentative",
    );
  });
});

describe("answers across all events", () => {
  const m = (
    guestId: string,
    eventId: string,
    status: "accepted" | "declined" | "pending",
    extra: { active?: boolean; isPlusOne?: boolean; issued?: boolean } = {},
  ) => ({
    guestId,
    eventId,
    status,
    active: extra.active ?? true,
    isPlusOne: extra.isPlusOne ?? false,
    issued: extra.issued ?? true,
  });

  const answers = buildGuestEventAnswers([
    m("both", "ceremony", "accepted"),
    m("both", "reception", "pending"),
    m("yesOnly", "ceremony", "accepted"),
    m("declinedAll", "ceremony", "declined"),
    m("declinedAll", "reception", "declined"),
    m("mixedNo", "ceremony", "declined"),
    m("mixedNo", "reception", "pending"),
    m("revoked", "ceremony", "accepted", { active: false }),
    m("plusOne", "reception", "accepted", { isPlusOne: true }),
    m("prepared", "ceremony", "pending", { issued: false }),
  ]);
  const ids = [
    "both",
    "yesOnly",
    "declinedAll",
    "mixedNo",
    "revoked",
    "plusOne",
    "never",
    "prepared",
  ];
  const who = (f: "yes" | "waiting" | "not_sent" | "no" | "not_invited") =>
    ids.filter((id) => matchesOverallReply(answers.get(id), f));

  it("ignores inactive responses and keeps one answer per event", () => {
    expect(answers.get("revoked")).toBeUndefined();
    expect(answers.get("both")).toEqual([
      { eventId: "ceremony", answer: "yes", isPlusOne: false },
      { eventId: "reception", answer: "waiting", isPlusOne: false },
    ]);
    expect(answers.get("plusOne")?.[0]?.isPlusOne).toBe(true);
  });

  it("attending and waiting mean at least one event, so a guest can be in both", () => {
    expect(who("yes")).toEqual(["both", "yesOnly", "plusOne"]);
    expect(who("waiting")).toEqual(["both", "mixedNo"]);
  });

  it("a prepared invitation is not sent yet, never waiting (ADR-078)", () => {
    expect(answers.get("prepared")).toEqual([
      { eventId: "ceremony", answer: "not_sent", isPlusOne: false },
    ]);
    expect(who("not_sent")).toEqual(["prepared"]);
    expect(who("waiting")).not.toContain("prepared");
    expect(who("no")).not.toContain("prepared");
  });

  it("not attending means every invited event is a decline; not invited means none", () => {
    expect(who("no")).toEqual(["declinedAll"]);
    expect(who("not_invited")).toEqual(["revoked", "never"]);
  });

  it("an empty filter matches everyone, and totals follow the same rules", () => {
    expect(ids.filter((id) => matchesOverallReply(answers.get(id), ""))).toHaveLength(8);
    expect(overallReplyTotals(ids, answers)).toEqual({
      yes: 3,
      waiting: 2,
      not_sent: 1,
      no: 1,
      not_invited: 2,
    });
  });

  it("throws on two active responses to one event", () => {
    expect(() => buildGuestEventAnswers([m("g", "e", "accepted"), m("g", "e", "pending")])).toThrow(
      /more than one/,
    );
  });

  it("validates filter values from the URL", () => {
    expect(isOverallReplyFilter("waiting")).toBe(true);
    expect(isOverallReplyFilter("no_meal")).toBe(false);
  });
});
