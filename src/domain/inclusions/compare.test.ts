import { describe, expect, it } from "vitest";
import type { BudgetItem } from "@/domain/budget/summary";
import { compareNeeds, needEstimates } from "./compare";
import { buildIncludedRows, type InclusionRecord, type QuoteLineWithNeed } from "./inclusions";
import type { NeedKey } from "./needs";

let n = 0;
const item = (
  need: NeedKey | null,
  over: Partial<BudgetItem> = {},
): BudgetItem & { need: NeedKey | null } => ({
  id: `b${++n}`,
  categoryId: "c",
  name: `Item ${n}`,
  costMode: "fixed",
  amountMinor: 100_000,
  quantity: null,
  minQty: null,
  need,
  ...over,
});

const saved = (need: NeedKey, status: InclusionRecord["status"]): InclusionRecord => ({
  need,
  status,
  quantity: null,
  note: null,
  evidence: null,
  source: "manual",
  confirmed: true,
  version: 1,
});

const rows = (inclusions: InclusionRecord[], lines: QuoteLineWithNeed[] = []) =>
  buildIncludedRows({
    inclusions,
    items: [],
    quote: lines.length ? { id: "q", title: "Q", version: 1, lines } : null,
    booked: false,
    guestCount: 100,
  });

describe("needEstimates", () => {
  it("sums tagged items per need, naming them, and skips untagged ones", () => {
    const e = needEstimates(
      [
        item("food", { name: "Catering", amountMinor: 800_000 }),
        item("food", { name: "Late snack", costMode: "per_guest", amountMinor: 500 }),
        item(null, { name: "Dress" }),
      ],
      100,
    );
    expect(e.get("food")).toEqual({
      state: "known",
      amountMinor: 850_000,
      sources: ["Catering", "Late snack"],
    });
    expect(e.size).toBe(1);
  });

  it("keeps unknown unknown and a mix as a lower bound", () => {
    const unknown = needEstimates([item("bar", { amountMinor: null })], 100);
    expect(unknown.get("bar")).toEqual({
      state: "unknown",
      amountMinor: null,
      sources: ["Item 4"],
    });
    const mixed = needEstimates(
      [
        item("bar", { amountMinor: 20_000 }),
        item("bar", { costMode: "per_guest", amountMinor: 900 }),
      ],
      null,
    );
    expect(mixed.get("bar")).toMatchObject({ state: "partial", amountMinor: 20_000 });
    const unknownFirst = needEstimates(
      [item("cake", { amountMinor: null }), item("cake", { amountMinor: 5_000 })],
      null,
    );
    expect(unknownFirst.get("cake")).toMatchObject({ state: "partial", amountMinor: 5_000 });
  });
});

describe("compareNeeds", () => {
  it("lists needs an option covers and prices the gaps from the couple's estimates", () => {
    const estimates = needEstimates(
      [item("food", { name: "Catering", amountMinor: 900_000 })],
      100,
    );
    const result = compareNeeds({
      options: [
        {
          id: "a",
          category: "venue",
          rows: rows([saved("food", "included"), saved("bar", "extra")]),
        },
        { id: "b", category: "venue", rows: rows([saved("food", "not_offered")]) },
      ],
      settled: new Set(),
      estimates,
    });
    expect(result.needs).toEqual(["food", "bar"]);
    expect(result.cells.get("a")!.get("food")).toMatchObject({ covered: true, estimate: null });
    expect(result.cells.get("a")!.get("bar")).toMatchObject({
      status: "extra",
      covered: true,
      price: { state: "unknown" },
    });
    expect(result.cells.get("b")!.get("food")).toMatchObject({
      status: "not_offered",
      covered: false,
      estimate: { state: "known", amountMinor: 900_000, sources: ["Catering"] },
    });
    // B says nothing about the bar: not covered, and with no estimate its cost is unknown.
    expect(result.cells.get("b")!.get("bar")).toMatchObject({
      status: null,
      covered: false,
      estimate: null,
    });
    expect(result.uncovered.get("a")).toEqual({ needs: [], knownMinor: 0, unknownCount: 0 });
    expect(result.uncovered.get("b")).toEqual({
      needs: ["food", "bar"],
      knownMinor: 900_000,
      unknownCount: 1,
    });
  });

  it("lets a kind of vendor cover its own need, and its tab overrule that", () => {
    const result = compareNeeds({
      options: [
        { id: "a", category: "caterer", rows: rows([]) },
        { id: "b", category: "caterer", rows: rows([saved("food", "not_offered")]) },
      ],
      settled: new Set(),
      estimates: new Map(),
    });
    expect(result.needs).toEqual(["food"]);
    expect(result.cells.get("a")!.get("food")).toMatchObject({ byKind: true, covered: true });
    expect(result.cells.get("b")!.get("food")).toMatchObject({ byKind: false, covered: false });
  });

  it("leaves out needs the wedding has settled elsewhere", () => {
    const result = compareNeeds({
      options: [{ id: "a", category: "venue", rows: rows([saved("food", "not_offered")]) }],
      settled: new Set<NeedKey>(["food"]),
      estimates: needEstimates([item("food")], 100),
    });
    expect(result.needs).toEqual([]);
    expect(result.uncovered.get("a")!.needs).toEqual([]);
  });

  it("counts a partial estimate's known part and still calls it unknown", () => {
    const result = compareNeeds({
      options: [{ id: "a", category: "venue", rows: rows([]) }],
      settled: new Set(),
      estimates: needEstimates(
        [item("music", { amountMinor: 30_000 }), item("music", { amountMinor: null })],
        100,
      ),
    });
    expect(result.uncovered.get("a")).toEqual({
      needs: ["music"],
      knownMinor: 30_000,
      unknownCount: 1,
    });
  });

  it("reads an extra-cost price from the option's quote", () => {
    const result = compareNeeds({
      options: [
        {
          id: "a",
          category: "venue",
          rows: rows(
            [saved("bar", "extra")],
            [
              {
                id: "l1",
                description: "Bar",
                costMode: "fixed",
                amountMinor: 250_000,
                quantity: null,
                minQty: null,
                maxQty: null,
                rateBp: null,
                percentBase: false,
                required: true,
                certainty: "quoted",
                includedInLineId: null,
                need: "bar",
              },
            ],
          ),
        },
      ],
      settled: new Set(),
      estimates: new Map(),
    });
    expect(result.cells.get("a")!.get("bar")!.price).toEqual({
      state: "known",
      amountMinor: 250_000,
    });
  });
});
