import { describe, expect, it } from "vitest";
import { alreadyListed, endTimeLine, parseGoodToKnow } from "./good-to-know";

describe("Good to know", () => {
  it("keeps one line with its spaces collapsed, and refuses a blank or long one", () => {
    expect(parseGoodToKnow("  Music   ends by\n11 pm ")).toEqual({
      ok: true,
      value: "Music ends by 11 pm",
    });
    expect(parseGoodToKnow("   ")).toEqual({
      ok: false,
      error: "Write what's good to know, such as a curfew.",
    });
    expect(parseGoodToKnow("x".repeat(200)).ok).toBe(true);
    expect(parseGoodToKnow("x".repeat(201))).toEqual({
      ok: false,
      error: "Keep it to 200 characters.",
    });
  });

  it("treats the same words as the same line, as the database does", () => {
    const items = [{ body: "No confetti" }];
    expect(alreadyListed(items, "  no   CONFETTI ")).toBe(true);
    expect(alreadyListed(items, "No candles")).toBe(false);
  });

  it("turns a reading's end time into a line, in the file's words when they fit", () => {
    expect(endTimeLine("11:00 pm", "Music must end by 11:00 pm.")).toBe(
      "Music must end by 11:00 pm.",
    );
    expect(endTimeLine("11:00 pm", null)).toBe("Ends by 11:00 pm");
    // Words that don't hold the time, or are too long, give the plain line.
    expect(endTimeLine("11:00 pm", "See page 2")).toBe("Ends by 11:00 pm");
    expect(endTimeLine("11:00 pm", `${"x".repeat(200)} 11:00 pm`)).toBe("Ends by 11:00 pm");
    expect(endTimeLine(null, "Music must end by 11:00 pm.")).toBeNull();
    expect(endTimeLine("  ", null)).toBeNull();
  });
});
