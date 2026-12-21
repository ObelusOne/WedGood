import { describe, expect, it } from "vitest";
import { errorReference } from "./error-reference";

describe("errorReference", () => {
  it("returns a plain digest", () => {
    expect(errorReference({ digest: "2392850934" })).toBe("2392850934");
    expect(errorReference(Object.assign(new Error("boom"), { digest: "ab-C_9" }))).toBe("ab-C_9");
  });

  it("never returns a message or anything that is not a short plain digest", () => {
    expect(errorReference(new Error("secret: guest@example.com"))).toBeNull();
    expect(errorReference({ digest: "has spaces and <b>markup</b>" })).toBeNull();
    expect(errorReference({ digest: "x".repeat(33) })).toBeNull();
    expect(errorReference({ digest: 42 })).toBeNull();
    expect(errorReference({ digest: "" })).toBeNull();
    expect(errorReference("a string")).toBeNull();
    expect(errorReference(null)).toBeNull();
    expect(errorReference(undefined)).toBeNull();
  });
});
