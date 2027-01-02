import { describe, expect, it } from "vitest";
import { textSummary } from "./text-summary";

const part = (kind: string, imageOnly = false) => ({ kind, imageOnly });

describe("textSummary", () => {
  it("counts pages and says which have no text", () => {
    expect(textSummary([part("page"), part("page")])).toBe("2 pages");
    expect(textSummary([part("page"), part("page", true)])).toBe("2 pages · 1 without text");
    expect(textSummary([part("page", true)])).toBe("1 page, no text layer");
  });
  it("counts sheets, or Word parts", () => {
    expect(textSummary([part("sheet")])).toBe("1 sheet");
    expect(textSummary([part("paragraph"), part("table"), part("paragraph")])).toBe("3 parts");
  });
  it("says nothing for photos, pasted messages or a document not read", () => {
    expect(textSummary([part("image", true)])).toBeNull();
    expect(textSummary([part("field"), part("message")])).toBeNull();
    expect(textSummary([])).toBeNull();
  });
});
