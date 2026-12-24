import { describe, expect, it } from "vitest";
import {
  CELEBRATION_MESSAGES,
  bookingCelebration,
  claimCelebration,
  isBookingCelebration,
  newReplyMilestones,
  parseCelebrated,
  parseCelebrationsEnabled,
  parseReplyCounts,
  rememberReplyCounts,
  replyMilestones,
} from "./celebrations";

describe("claimCelebration", () => {
  it("fires a new key once and never again", () => {
    const first = claimCelebration([], "first-reply:w1");
    expect(first).toEqual({ fire: true, seen: ["first-reply:w1"] });
    expect(claimCelebration(first.seen, "first-reply:w1")).toEqual({
      fire: false,
      seen: ["first-reply:w1"],
    });
  });

  it("keeps different keys apart", () => {
    const a = claimCelebration([], "task-done:a:2");
    expect(claimCelebration(a.seen, "task-done:b:2").fire).toBe(true);
  });

  it("remembers a bounded number of keys, dropping the oldest", () => {
    let seen: string[] = [];
    for (let i = 0; i < 250; i += 1) seen = claimCelebration(seen, `k${i}`).seen;
    expect(seen).toHaveLength(200);
    expect(seen[0]).toBe("k50");
    expect(seen.at(-1)).toBe("k249");
  });

  it("does not change the list it was given", () => {
    const seen = ["a"];
    claimCelebration(seen, "b");
    expect(seen).toEqual(["a"]);
  });
});

describe("replyMilestones", () => {
  it("has nothing before anyone replies", () => {
    expect(replyMilestones({ invited: 0, replied: 0 })).toEqual([]);
    expect(replyMilestones({ invited: 20, replied: 0 })).toEqual([]);
  });

  it("marks the first reply, and says everyone has replied only when they have", () => {
    expect(replyMilestones({ invited: 20, replied: 1 })).toEqual([
      { kind: "first-reply", key: "first-reply" },
    ]);
    expect(replyMilestones({ invited: 20, replied: 19 }).map((m) => m.kind)).toEqual([
      "first-reply",
    ]);
    expect(replyMilestones({ invited: 20, replied: 20 }).map((m) => m.kind)).toEqual([
      "first-reply",
      "all-replied",
    ]);
  });

  it("never says everyone replied for an empty invitation list", () => {
    expect(replyMilestones({ invited: 0, replied: 3 }).map((m) => m.kind)).toEqual(["first-reply"]);
  });

  it("makes 'everyone replied' a new moment when more people are invited", () => {
    const before = replyMilestones({ invited: 10, replied: 10 }).find(
      (m) => m.kind === "all-replied",
    );
    const after = replyMilestones({ invited: 14, replied: 14 }).find(
      (m) => m.kind === "all-replied",
    );
    expect(before?.key).not.toBe(after?.key);
  });

  it("fires each milestone once when counts are read again and again", () => {
    let seen: string[] = [];
    const fired: string[] = [];
    for (const counts of [
      { invited: 5, replied: 1 },
      { invited: 5, replied: 1 },
      { invited: 5, replied: 5 },
      { invited: 5, replied: 5 },
    ]) {
      for (const m of replyMilestones(counts)) {
        const claim = claimCelebration(seen, m.key);
        seen = claim.seen;
        if (claim.fire) fired.push(m.kind);
      }
    }
    expect(fired).toEqual(["first-reply", "all-replied"]);
  });
});

describe("storage and cookie text", () => {
  it("is on unless turned off", () => {
    expect(parseCelebrationsEnabled(null)).toBe(true);
    expect(parseCelebrationsEnabled("on")).toBe(true);
    expect(parseCelebrationsEnabled("junk")).toBe(true);
    expect(parseCelebrationsEnabled("off")).toBe(false);
  });

  it("reads a remembered list and ignores anything else", () => {
    expect(parseCelebrated('["a","b"]')).toEqual(["a", "b"]);
    expect(parseCelebrated('["a",3,null]')).toEqual(["a"]);
    expect(parseCelebrated("not json")).toEqual([]);
    expect(parseCelebrated('{"a":1}')).toEqual([]);
    expect(parseCelebrated(null)).toEqual([]);
  });

  it("names the booking a celebration cookie is for", () => {
    const cookie = bookingCelebration("c1");
    expect(isBookingCelebration(cookie, "c1")).toBe(true);
    expect(isBookingCelebration(cookie, "c2")).toBe(false);
    expect(isBookingCelebration(null, "c1")).toBe(false);
  });

  it("has a warm line for every kind and never claims money moved", () => {
    for (const message of Object.values(CELEBRATION_MESSAGES)) {
      expect(message.length).toBeGreaterThan(0);
      expect(message).not.toMatch(/paid|payment|money/i);
    }
  });
});

describe("newReplyMilestones", () => {
  const kinds = (ms: { kind: string }[]) => ms.map((m) => m.kind);

  it("celebrates nothing the first time a browser sees a wedding, even one with replies", () => {
    expect(newReplyMilestones(null, { invited: 20, replied: 0 })).toEqual([]);
    expect(newReplyMilestones(null, { invited: 20, replied: 5 })).toEqual([]);
    expect(newReplyMilestones(null, { invited: 20, replied: 20 })).toEqual([]);
  });

  it("celebrates the first reply only when it arrived after the last look", () => {
    expect(
      kinds(newReplyMilestones({ invited: 20, replied: 0 }, { invited: 20, replied: 1 })),
    ).toEqual(["first-reply"]);
    expect(newReplyMilestones({ invited: 20, replied: 3 }, { invited: 20, replied: 4 })).toEqual(
      [],
    );
  });

  it("celebrates everyone replying when it happened after the last look", () => {
    expect(
      kinds(newReplyMilestones({ invited: 5, replied: 3 }, { invited: 5, replied: 5 })),
    ).toEqual(["all-replied"]);
    expect(
      kinds(newReplyMilestones({ invited: 5, replied: 0 }, { invited: 5, replied: 5 })),
    ).toEqual(["first-reply", "all-replied"]);
    expect(newReplyMilestones({ invited: 5, replied: 5 }, { invited: 5, replied: 5 })).toEqual([]);
  });

  it("makes everyone replying a new moment after more people are invited", () => {
    expect(
      kinds(newReplyMilestones({ invited: 5, replied: 5 }, { invited: 8, replied: 8 })),
    ).toEqual(["all-replied"]);
  });
});

describe("remembered reply counts", () => {
  it("reads only well-formed counts", () => {
    expect(parseReplyCounts(null)).toEqual({});
    expect(parseReplyCounts("not json")).toEqual({});
    expect(parseReplyCounts("[1,2]")).toEqual({});
    expect(
      parseReplyCounts(
        JSON.stringify({ a: { invited: 3, replied: 1 }, b: { invited: "3", replied: 1 }, c: null }),
      ),
    ).toEqual({ a: { invited: 3, replied: 1 } });
  });

  it("replaces a wedding's counts and keeps at most 50 weddings, dropping the oldest", () => {
    let all = {};
    for (let i = 0; i < 55; i++)
      all = rememberReplyCounts(all, `w${i}`, { invited: i, replied: 0 });
    expect(Object.keys(all)).toHaveLength(50);
    expect(Object.keys(all)[0]).toBe("w5");
    all = rememberReplyCounts(all, "w5", { invited: 9, replied: 9 });
    expect(Object.keys(all).at(-1)).toBe("w5");
    expect(Object.keys(all)).toHaveLength(50);
  });
});
