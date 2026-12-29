import { describe, expect, it } from "vitest";
import { checkSideName, matchSide, readSidePartner, sideName, SIDE_NAME_MAX } from "./sides";

const sides = [
  { id: "a", name: "Ada" },
  { id: "b", name: "Bo" },
  { id: "both", name: "Both" },
];

describe("checkSideName", () => {
  it("tidies the name and refuses empty, long or taken names", () => {
    expect(checkSideName("  Work   friends ", sides)).toEqual({ ok: true, name: "Work friends" });
    expect(checkSideName("   ", sides).ok).toBe(false);
    expect(checkSideName("x".repeat(SIDE_NAME_MAX + 1), sides).ok).toBe(false);
    expect(checkSideName("ada", sides)).toEqual({
      ok: false,
      error: "You already have a side with that name.",
    });
  });
  it("lets a side keep its own name in another case when renamed", () => {
    expect(checkSideName("ADA", sides, "a")).toEqual({ ok: true, name: "ADA" });
    expect(checkSideName("Bo", sides, "a").ok).toBe(false);
  });
});

describe("matchSide and sideName", () => {
  it("matches by name ignoring case and spaces, never inventing one", () => {
    expect(matchSide("  bOTH ", sides)).toBe("both");
    expect(matchSide("Cousins", sides)).toBeNull();
    expect(matchSide("", sides)).toBeNull();
  });
  it("names a side, or nothing when unknown or unset", () => {
    expect(sideName("b", sides)).toBe("Bo");
    expect(sideName("gone", sides)).toBeNull();
    expect(sideName(null, sides)).toBeNull();
  });
  it("reads the partner marker", () => {
    expect(readSidePartner(1)).toBe(1);
    expect(readSidePartner(2)).toBe(2);
    expect(readSidePartner(3)).toBeNull();
    expect(readSidePartner(null)).toBeNull();
  });
});
