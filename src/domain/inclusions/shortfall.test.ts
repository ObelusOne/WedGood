import { describe, expect, it } from "vitest";
import { buildIncludedRows, type InclusionItem, type InclusionRecord } from "./inclusions";
import {
  checkItems,
  demandFor,
  itemSuggestions,
  shortfallText,
  type EventFigures,
} from "./shortfall";

const ev = (name: string, guests: number | null, tables: number | null): EventFigures => ({
  eventId: name.toLowerCase(),
  name,
  guests,
  tables,
});
const it_ = (over: Partial<InclusionItem>): InclusionItem => ({
  id: over.label ?? "i",
  need: "rentals",
  itemKey: null,
  label: "Item",
  quantity: null,
  note: null,
  ...over,
});
const saved = (
  need: InclusionRecord["need"],
  status: InclusionRecord["status"],
): InclusionRecord => ({
  need,
  status,
  quantity: null,
  note: null,
  evidence: null,
  source: "manual",
  confirmed: true,
  version: 1,
});
const rowsWith = (inclusions: InclusionRecord[], items: InclusionItem[] = []) =>
  buildIncludedRows({ inclusions, items, quote: null, booked: false, guestCount: null });

describe("demandFor", () => {
  it("takes the event asking for the most, and ignores unknown figures", () => {
    const events = [ev("Rehearsal", 40, null), ev("Reception", 120, 18), ev("Brunch", null, 6)];
    expect(demandFor("tables", events)).toMatchObject({ count: 18, event: { name: "Reception" } });
    expect(demandFor("chairs", events)).toMatchObject({ count: 120, basis: "guests" });
    expect(demandFor("tent", events)).toBeNull();
    expect(demandFor("tables", [ev("Reception", 100, null)])).toBeNull();
    expect(demandFor("chairs", [ev("Reception", 0, 10)])).toBeNull();
  });
});

describe("checkItems", () => {
  const events = [ev("Reception", 150, 18)];
  it("finds a shortfall and says it plainly", () => {
    const [tables] = checkItems(
      [it_({ label: "Tables", itemKey: "tables", quantity: 15 })],
      events,
    );
    expect(tables).toMatchObject({ have: 15, need: 18, short: 3 });
    expect(shortfallText(tables!, "Rosewood Hall")).toBe(
      "Your seating plan for Reception uses 18 tables; Rosewood Hall includes 15. That's 3 short.",
    );
  });

  it("reports enough as zero short, and compares guests for chairs and napkins", () => {
    const checks = checkItems(
      [
        it_({ label: "Chairs", itemKey: "chairs", quantity: 200 }),
        it_({ label: "Napkins", need: "linens", itemKey: "napkins", quantity: 100 }),
      ],
      events,
    );
    expect(checks.map((c) => [c.label, c.short, c.basisText])).toEqual([
      ["Chairs", 0, "Reception plans for 150 guests"],
      ["Napkins", 50, "Reception plans for 150 guests"],
    ]);
  });

  it("never compares an unknown quantity, an unkeyed item or an item with no plan", () => {
    expect(
      checkItems(
        [
          it_({ label: "Tables", itemKey: "tables", quantity: null }),
          it_({ label: "Lounge", quantity: 4 }),
          it_({ label: "Tent", itemKey: "tent", quantity: 1 }),
        ],
        events,
      ),
    ).toEqual([]);
    expect(
      checkItems([it_({ itemKey: "tables", quantity: 5 })], [ev("Reception", 80, null)]),
    ).toEqual([]);
  });
});

describe("itemSuggestions", () => {
  it("suggests missing table and linen items only once a seating plan exists", () => {
    const rows = rowsWith(
      [saved("rentals", "included"), saved("linens", "extra")],
      [it_({ label: "Chairs", itemKey: "chairs", quantity: 150 })],
    );
    expect(itemSuggestions(rows, [ev("Reception", 150, null)])).toEqual([]);
    expect(itemSuggestions(rows, [ev("Reception", 150, 18)]).map((s) => s.label)).toEqual([
      "Tables",
      "Tablecloths",
      "Napkins",
    ]);
  });

  it("skips needs not offered or not set, and chairs without a guest figure", () => {
    const rows = rowsWith([saved("rentals", "included"), saved("linens", "not_offered")]);
    expect(itemSuggestions(rows, [ev("Reception", null, 12)]).map((s) => s.label)).toEqual([
      "Tables",
    ]);
  });
});
