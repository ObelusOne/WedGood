import { describe, expect, it } from "vitest";
import { addTag, removeTag } from "./tags";

describe("addTag", () => {
  it("adds a tidied tag at the end", () => {
    expect(addTag(["Family"], "  College   friends ")).toEqual({
      ok: true,
      tags: ["Family", "College friends"],
    });
  });

  it("changes nothing for a tag already there, ignoring case", () => {
    expect(addTag(["Family"], "family")).toEqual({ ok: true, tags: ["Family"] });
  });

  it("refuses an empty tag, a separator and a tag over 30 characters", () => {
    expect(addTag([], "   ").ok).toBe(false);
    expect(addTag([], "Family, Friends")).toEqual({
      ok: false,
      error: "Use one tag at a time, without commas.",
    });
    expect(addTag([], "a;b").ok).toBe(false);
    expect(addTag([], "x".repeat(30)).ok).toBe(true);
    expect(addTag([], "x".repeat(31))).toEqual({ ok: false, error: "Use 30 characters or fewer." });
  });

  it("refuses an eleventh tag but still accepts a repeat at ten", () => {
    const ten = Array.from({ length: 10 }, (_, i) => `Tag ${i}`);
    expect(addTag(ten, "One more")).toEqual({
      ok: false,
      error: "A guest can have up to 10 tags.",
    });
    expect(addTag(ten, "tag 3")).toEqual({ ok: true, tags: ten });
  });
});

describe("removeTag", () => {
  it("removes the tag ignoring case and keeps the rest in order", () => {
    expect(removeTag(["Family", "Work", "Golf"], "work")).toEqual(["Family", "Golf"]);
    expect(removeTag(["Family"], "Nope")).toEqual(["Family"]);
  });
});
