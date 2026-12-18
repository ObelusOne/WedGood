import { describe, expect, it } from "vitest";
import {
  buildIncludedRows,
  currentQuoteId,
  summarizeExtras,
  summarizeIncluded,
  type InclusionRecord,
  type QuoteLineWithNeed,
} from "./inclusions";
import {
  ITEM_KEYS,
  NEEDS,
  NEED_KEYS,
  extraLineDescription,
  isItemKey,
  isNeedKey,
  needLabel,
} from "./needs";

let n = 0;
const line = (over: Partial<QuoteLineWithNeed>): QuoteLineWithNeed => ({
  id: `l${++n}`,
  description: "Line",
  costMode: "fixed",
  amountMinor: null,
  quantity: null,
  minQty: null,
  maxQty: null,
  rateBp: null,
  percentBase: false,
  required: true,
  certainty: "quoted",
  includedInLineId: null,
  need: null,
  ...over,
});

const saved = (over: Partial<InclusionRecord>): InclusionRecord => ({
  need: "food",
  status: "included",
  quantity: null,
  note: null,
  evidence: null,
  source: "manual",
  confirmed: true,
  version: 1,
  ...over,
});

const quote = (lines: QuoteLineWithNeed[]) => ({ id: "q1", title: "Quote", version: 3, lines });
const row = (rows: ReturnType<typeof buildIncludedRows>, need: string) =>
  rows.find((r) => r.need.key === need)!;

describe("needs catalog", () => {
  it("has about fifteen fixed needs with unique keys matching the list", () => {
    expect(NEEDS).toHaveLength(15);
    expect(NEEDS.map((x) => x.key)).toEqual([...NEED_KEYS]);
    expect(isNeedKey("food")).toBe(true);
    expect(isNeedKey("venue")).toBe(false);
    expect(isNeedKey(undefined)).toBe(false);
    expect(needLabel("bar")).toBe("Bar and drinks");
  });

  it("only offers item keys the database accepts", () => {
    const offered = NEEDS.flatMap((x) => x.items.map((i) => i.key));
    expect(offered.every(isItemKey)).toBe(true);
    expect(new Set(offered).size).toBe(ITEM_KEYS.length);
  });

  it("names the extra quote line after the need", () => {
    expect(extraLineDescription("bar")).toBe("Bar and drinks (extra)");
  });
});

describe("currentQuoteId", () => {
  const quotes = [
    { id: "a", status: "open" as const, archived: false },
    { id: "b", status: "open" as const, archived: false },
    { id: "c", status: "declined" as const, archived: false },
  ];
  it("uses the newest open quote", () => {
    expect(currentQuoteId(quotes, null)).toBe("b");
  });
  it("uses the booked quote when there is one", () => {
    expect(currentQuoteId(quotes, "a")).toBe("a");
  });
  it("falls back when the booked quote was removed, and is null with no open quote", () => {
    expect(currentQuoteId(quotes, "zzz")).toBe("b");
    expect(currentQuoteId([quotes[2]!], null)).toBeNull();
    expect(currentQuoteId([], null)).toBeNull();
  });
});

describe("buildIncludedRows", () => {
  it("lists every need, unset by default, with nothing covered", () => {
    const rows = buildIncludedRows({
      inclusions: [],
      items: [],
      quote: null,
      booked: false,
      guestCount: 100,
    });
    expect(rows).toHaveLength(15);
    expect(rows.every((r) => r.status === null && r.coverage === null && r.version === 0)).toBe(
      true,
    );
    expect(summarizeIncluded(rows)).toEqual({ set: 0, covered: 0, unconfirmed: 0 });
  });

  it("marks covered needs offered until booked, then confirmed; not offered covers nothing", () => {
    const inclusions = [
      saved({ need: "food", status: "included" }),
      saved({ need: "bar", status: "not_offered" }),
      saved({ need: "rentals", status: "must_use" }),
    ];
    const open = buildIncludedRows({
      inclusions,
      items: [],
      quote: null,
      booked: false,
      guestCount: null,
    });
    expect(row(open, "food").coverage).toBe("offered");
    expect(row(open, "rentals").coverage).toBe("offered");
    expect(row(open, "bar").coverage).toBeNull();
    const booked = buildIncludedRows({
      inclusions,
      items: [],
      quote: null,
      booked: true,
      guestCount: null,
    });
    expect(row(booked, "food").coverage).toBe("confirmed");
    expect(summarizeIncluded(booked)).toEqual({ set: 3, covered: 2, unconfirmed: 0 });
  });

  it("shows an extra cost with no quote line as price unknown, never zero, and editable", () => {
    const rows = buildIncludedRows({
      inclusions: [saved({ need: "bar", status: "extra" })],
      items: [],
      quote: null,
      booked: false,
      guestCount: 100,
    });
    const bar = row(rows, "bar");
    expect(bar.price).toEqual({ state: "unknown" });
    expect(bar.priceDefaults).toEqual({ mode: "fixed", amountMinor: null, quantity: null });
    // Included needs carry no price at all.
    expect(
      row(
        buildIncludedRows({
          inclusions: [saved({ need: "food", status: "included" })],
          items: [],
          quote: null,
          booked: false,
          guestCount: 100,
        }),
        "food",
      ).price,
    ).toBeNull();
  });

  it("reads the price from the one tagged quote line, per guest at the guest count", () => {
    const rows = buildIncludedRows({
      inclusions: [saved({ need: "bar", status: "extra" })],
      items: [],
      quote: quote([line({ need: "bar", costMode: "per_guest", amountMinor: 2500 })]),
      booked: false,
      guestCount: 120,
    });
    const bar = row(rows, "bar");
    expect(bar.price).toEqual({ state: "known", amountMinor: 300_000 });
    expect(bar.pricedLines).toBe(1);
    expect(bar.priceDefaults).toEqual({ mode: "per_guest", amountMinor: 2500, quantity: null });
  });

  it("keeps a tagged line with no amount unknown, and a per-guest price unknown without a count", () => {
    const blank = buildIncludedRows({
      inclusions: [saved({ need: "bar", status: "extra" })],
      items: [],
      quote: quote([line({ need: "bar", amountMinor: null })]),
      booked: false,
      guestCount: 120,
    });
    expect(row(blank, "bar").price).toEqual({ state: "unknown" });
    const noCount = buildIncludedRows({
      inclusions: [saved({ need: "bar", status: "extra" })],
      items: [],
      quote: quote([line({ need: "bar", costMode: "per_guest", amountMinor: 2500 })]),
      booked: false,
      guestCount: null,
    });
    expect(row(noCount, "bar").price).toEqual({ state: "unknown" });
  });

  it("adds several priced lines as a lower bound when one is unknown, and stops tab editing", () => {
    const rows = buildIncludedRows({
      inclusions: [saved({ need: "food", status: "must_use" })],
      items: [],
      quote: quote([
        line({ need: "food", amountMinor: 500_000 }),
        line({ need: "food", amountMinor: null }),
        line({ need: "bar", amountMinor: 100 }),
      ]),
      booked: false,
      guestCount: 100,
    });
    const food = row(rows, "food");
    expect(food.price).toEqual({ state: "partial", amountMinor: 500_000 });
    expect(food.pricedLines).toBe(2);
    expect(food.priceDefaults).toBeNull();
  });

  it("fills unset needs from tagged quote lines: priced is extra, included-in is included", () => {
    const pkg = line({ description: "Package", amountMinor: 900_000 });
    const rows = buildIncludedRows({
      inclusions: [],
      items: [],
      quote: quote([
        pkg,
        line({
          need: "food",
          costMode: "included",
          includedInLineId: pkg.id,
          description: "Dinner",
        }),
        line({ need: "bar", amountMinor: 120_000 }),
      ]),
      booked: false,
      guestCount: 100,
    });
    const food = row(rows, "food");
    expect(food).toMatchObject({
      status: "included",
      from: "quote",
      coverage: "offered",
      price: null,
    });
    expect(food.quoteLines).toEqual([
      { id: expect.any(String), description: "Dinner", state: "included" },
    ]);
    expect(row(rows, "bar")).toMatchObject({
      status: "extra",
      from: "quote",
      price: { state: "known", amountMinor: 120_000 },
    });
    expect(row(rows, "cake").status).toBeNull();
  });

  it("lets the couple's saved status win over the quote", () => {
    const rows = buildIncludedRows({
      inclusions: [saved({ need: "bar", status: "not_offered" })],
      items: [],
      quote: quote([line({ need: "bar", amountMinor: 120_000 })]),
      booked: false,
      guestCount: 100,
    });
    expect(row(rows, "bar")).toMatchObject({ status: "not_offered", from: "record", price: null });
  });

  it("flags website-read needs until confirmed and groups items under their need", () => {
    const rows = buildIncludedRows({
      inclusions: [
        saved({ need: "rentals", source: "website", confirmed: false }),
        saved({ need: "food", source: "website", confirmed: true }),
      ],
      items: [
        { id: "i1", need: "rentals", itemKey: "tables", label: "Tables", quantity: 15, note: null },
        { id: "i2", need: "linens", itemKey: null, label: "Runners", quantity: null, note: null },
      ],
      quote: null,
      booked: false,
      guestCount: 100,
    });
    expect(row(rows, "rentals").unconfirmed).toBe(true);
    expect(row(rows, "food").unconfirmed).toBe(false);
    expect(row(rows, "rentals").items.map((i) => i.label)).toEqual(["Tables"]);
    expect(summarizeIncluded(rows).unconfirmed).toBe(1);
  });
});

describe("summarizeExtras", () => {
  const build = (
    lines: QuoteLineWithNeed[],
    inclusions: InclusionRecord[],
    guests: number | null,
  ) =>
    buildIncludedRows({
      inclusions,
      items: [],
      quote: quote(lines),
      booked: false,
      guestCount: guests,
    });

  it("adds known extras and counts unknown ones without treating them as zero", () => {
    const rows = build(
      [
        line({ need: "bar", amountMinor: 250_000 }),
        line({ need: "rentals", costMode: "per_guest", amountMinor: 1_000 }),
      ],
      [
        saved({ need: "food", status: "included" }),
        saved({ need: "bar", status: "extra" }),
        saved({ need: "rentals", status: "must_use" }),
        saved({ need: "lighting", status: "extra" }),
      ],
      null,
    );
    // Bar is known; rentals is per guest with no guest count; lighting has no price at all.
    expect(summarizeExtras(rows)).toEqual({ count: 3, knownMinor: 250_000, unknown: 2 });
  });

  it("is empty with no extra-cost needs, and complete once every price is known", () => {
    expect(summarizeExtras(build([], [saved({ need: "food" })], 100))).toEqual({
      count: 0,
      knownMinor: 0,
      unknown: 0,
    });
    const rows = build(
      [line({ need: "rentals", costMode: "per_guest", amountMinor: 1_000 })],
      [saved({ need: "rentals", status: "extra" })],
      100,
    );
    expect(summarizeExtras(rows)).toEqual({ count: 1, knownMinor: 100_000, unknown: 0 });
  });

  it("keeps the evidence a website finding rests on, apart from the note", () => {
    const rows = build(
      [],
      [saved({ need: "getting_ready", source: "website", confirmed: false, evidence: "A suite" })],
      100,
    );
    expect(row(rows, "getting_ready")).toMatchObject({
      evidence: "A suite",
      note: null,
      unconfirmed: true,
    });
  });
});
