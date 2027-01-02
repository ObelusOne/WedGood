import { describe, expect, it } from "vitest";
import {
  intakeBatchError,
  MAX_PASTE_BYTES,
  MAX_PASTE_CHARS,
  normalizePastedText,
  parsePastedMessage,
  parseRecordChoice,
  pastedTitle,
  utf8Length,
} from "./paste";

describe("normalizePastedText", () => {
  it("keeps the message's lines and tabs, with one kind of line break", () => {
    expect(normalizePastedText("Hello\r\nPackage A\t$95\rThanks")).toBe(
      "Hello\nPackage A\t$95\nThanks",
    );
  });

  it("removes control and zero-width characters that can hide text", () => {
    expect(normalizePastedText("Ser\u0000vice\u200b charge\u0007 22%\ufeff")).toBe(
      "Service charge 22%",
    );
  });

  it("trims spaces at line ends and blank lines at either end, not inside", () => {
    expect(normalizePastedText("\n\n  Dear Sam,  \n\nPrices below.\t\n\n")).toBe(
      "  Dear Sam,\n\nPrices below.",
    );
  });
});

describe("parsePastedMessage", () => {
  it("keeps From and Subject apart from the text", () => {
    const r = parsePastedMessage({
      text: "Hi, our Saturday rate is $9,500.",
      sender: "  Rosa   at Willow Barn ",
      subject: "Re:\nyour date",
    });
    expect(r).toEqual({
      ok: true,
      value: {
        text: "Hi, our Saturday rate is $9,500.",
        sender: "Rosa at Willow Barn",
        subject: "Re: your date",
        title: "Re: your date",
      },
    });
  });

  it("treats blank From and Subject as not given", () => {
    const r = parsePastedMessage({ text: "Menu attached", sender: "  ", subject: "" });
    expect(r.ok && r.value.sender).toBeNull();
    expect(r.ok && r.value.subject).toBeNull();
  });

  it("refuses empty or whitespace-only text", () => {
    expect(parsePastedMessage({ text: " \n\t \u200b" })).toEqual({
      ok: false,
      errors: { text: "Paste the message or text to keep." },
    });
  });

  it("accepts text at the limit and refuses one character over, naming the limit", () => {
    expect(parsePastedMessage({ text: "a".repeat(MAX_PASTE_CHARS) }).ok).toBe(true);
    const over = parsePastedMessage({ text: "a".repeat(MAX_PASTE_CHARS + 1) });
    expect(over.ok).toBe(false);
    expect(!over.ok && over.errors.text).toContain("50,000 characters");
  });

  it("keeps the largest accepted text within the stored size cap", () => {
    // Three UTF-8 bytes per UTF-16 unit is the most any text can take, so 50,000 characters
    // always fit in 200 KB.
    const widest = "€".repeat(MAX_PASTE_CHARS);
    expect(parsePastedMessage({ text: widest }).ok).toBe(true);
    expect(utf8Length(widest)).toBeLessThanOrEqual(MAX_PASTE_BYTES);
  });

  it("refuses From or Subject over 200 characters", () => {
    const r = parsePastedMessage({ text: "x", sender: "a".repeat(201), subject: "b".repeat(201) });
    expect(r.ok).toBe(false);
    expect(!r.ok && Object.keys(r.errors).sort()).toEqual(["sender", "subject"]);
  });
});

describe("pastedTitle", () => {
  it("prefers the Subject, then From, then the first line, then a plain name", () => {
    expect(pastedTitle("Line", "Rosa", "Quote")).toBe("Quote");
    expect(pastedTitle("Line", "Rosa", null)).toBe("Message from Rosa");
    expect(pastedTitle("\n  First   line \nSecond", null, null)).toBe("First line");
    expect(pastedTitle("", null, null)).toBe("Pasted text");
  });

  it("shortens a long title to 160 characters", () => {
    const t = pastedTitle("x".repeat(300), null, null);
    expect(t).toHaveLength(160);
    expect(t.endsWith("…")).toBe(true);
  });
});

describe("intakeBatchError", () => {
  it("needs one to ten non-empty files up to 10 MB together", () => {
    expect(intakeBatchError([])).toMatch(/at least one/);
    expect(intakeBatchError(Array.from({ length: 10 }, () => ({ size: 1 })))).toBeNull();
    expect(intakeBatchError(Array.from({ length: 11 }, () => ({ size: 1 })))).toMatch(/up to 10/);
    expect(intakeBatchError([{ size: 5 }, { size: 0 }])).toMatch(/empty/);
    expect(intakeBatchError([{ size: 6 * 1024 * 1024 }, { size: 5 * 1024 * 1024 }])).toMatch(
      /10 MB/,
    );
  });
});

describe("parseRecordChoice", () => {
  const id = "0b6f1f5e-3c55-4b55-9d5b-9e6d7b0e2a11";
  it("reads the three answers", () => {
    expect(parseRecordChoice("")).toEqual({ kind: "later" });
    expect(parseRecordChoice("later")).toEqual({ kind: "later" });
    expect(parseRecordChoice("new:vendor")).toEqual({ kind: "new", recordKind: "vendor" });
    expect(parseRecordChoice(`saved:${id}`)).toEqual({ kind: "saved", candidateId: id });
  });
  it("refuses anything else", () => {
    expect(parseRecordChoice("new:caterer")).toBeNull();
    expect(parseRecordChoice("saved:nope")).toBeNull();
    expect(parseRecordChoice(`saved:${id}:x`)).toBeNull();
    expect(parseRecordChoice(id)).toBeNull();
  });
});
