import { describe, expect, it } from "vitest";
import { canPrefill, checkSource, normalizeEvidence, type EvidencePart } from "./evidence";

const text = (body: string): EvidencePart => ({ body, imageOnly: false });
const src = (part: number, quote: string, cell: string | null = null) => ({ part, cell, quote });
const money = (value: number, minorDigits = 2) => ({ kind: "money" as const, value, minorDigits });

describe("normalizing", () => {
  it("ignores case, spacing, curly quotes, dashes and invisible characters", () => {
    expect(normalizeEvidence("  We’re   OPEN – “Saturdays”​ ")).toBe(`we're open - "saturdays"`);
  });
});

describe("checking a value", () => {
  const page = [
    text("Dinner: $1,450.00 per table.\nService charge 22.5% on food.\nWe seat one hundred."),
  ];

  it("passes when the words and the figure are there, however the figure is written", () => {
    expect(
      checkSource(src(1, "Dinner: $1,450.00 per table."), "stated", page, money(145000)).status,
    ).toBe("checked");
    expect(checkSource(src(1, "dinner:   $1,450.00"), "stated", page, money(145000)).status).toBe(
      "checked",
    );
    expect(
      checkSource(src(1, "Service charge 22.5%"), "stated", page, { kind: "percent", value: 2250 })
        .status,
    ).toBe("checked");
  });

  it("fails when the words aren't on that part", () => {
    const r = checkSource(src(1, "Dinner: $1,500 per table."), "stated", page, money(150000));
    expect(r).toEqual({ status: "not_found", why: "Those words aren't on part 1." });
    expect(checkSource(src(2, "Dinner"), "stated", page, money(145000)).status).toBe("not_found");
    expect(checkSource(null, "stated", page, money(145000)).status).toBe("not_found");
  });

  it("fails when the words are there but the figure isn't", () => {
    expect(
      checkSource(src(1, "Dinner: $1,450.00 per table."), "stated", page, money(14500)),
    ).toEqual({
      status: "not_found",
      why: "The figure isn't in the quoted words.",
    });
    expect(
      checkSource(src(1, "Service charge 22.5%"), "stated", page, { kind: "percent", value: 2200 })
        .status,
    ).toBe("not_found");
  });

  it("accepts small counts written as words, and whole currency units", () => {
    const p = [text("Eight boutonnieres at $18 each. Exclusive use: ¥500,000.")];
    expect(
      checkSource(src(1, "Eight boutonnieres"), "stated", p, { kind: "count", value: 8 }).status,
    ).toBe("checked");
    expect(
      checkSource(src(1, "Exclusive use: ¥500,000."), "stated", p, money(500000, 0)).status,
    ).toBe("checked");
    expect(
      checkSource(src(1, "Eight boutonnieres"), "stated", p, { kind: "count", value: 9 }).status,
    ).toBe("not_found");
  });

  it("checks a sheet cell, or the sheet when a quote spans cells", () => {
    const sheet: EvidencePart = {
      body: "Menu\tPrice\nGarden\t78",
      imageOnly: false,
      cells: new Map([["B2", "78"]]),
    };
    expect(checkSource(src(1, "78", "B2"), "stated", [sheet], money(7800)).status).toBe("checked");
    expect(checkSource(src(1, "Garden 78", "B2"), "stated", [sheet], money(7800)).status).toBe(
      "checked",
    );
    expect(checkSource(src(1, "96", "B2"), "stated", [sheet], money(9600)).status).toBe(
      "not_found",
    );
  });

  it("marks values from an image-only part as seen, and worked-out values as such", () => {
    const scan: EvidencePart = { body: "", imageOnly: true };
    expect(
      checkSource(src(1, "Seats 140"), "stated", [scan], { kind: "count", value: 140 }).status,
    ).toBe("seen");
    expect(checkSource(null, "worked_out", page, money(1)).status).toBe("worked_out");
  });
});

describe("what may be prefilled", () => {
  const r = (status: "checked" | "seen" | "not_found" | "worked_out", kind: "money" | "count") => ({
    path: "x",
    label: "x",
    kind,
    value: 1,
    status,
    part: 1,
    quote: "x",
  });
  it("prefills checked and seen values, never a value that couldn't be confirmed", () => {
    expect(canPrefill(r("checked", "money"))).toBe(true);
    expect(canPrefill(r("seen", "money"))).toBe(true);
    expect(canPrefill(r("not_found", "count"))).toBe(false);
  });
  it("never prefills worked-out money", () => {
    expect(canPrefill(r("worked_out", "money"))).toBe(false);
    expect(canPrefill(r("worked_out", "count"))).toBe(true);
  });
});
