import { describe, expect, it } from "vitest";
import {
  CELEBRATION_MESSAGES,
  bookingCelebration,
  claimCelebration,
  isBookingCelebration,
  parseCelebrated,
  parseCelebrationsEnabled,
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
