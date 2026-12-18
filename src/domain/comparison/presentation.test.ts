import { describe, expect, it } from "vitest";
import { evaluateComparison, type OptionInput } from "./evaluate";
import { decisionSteps, rankLabels } from "./presentation";

const option = (id: string, ratings: Record<string, number>, seated: number | null = 200) =>
  ({
    id,
    proposalId: `p-${id}`,
    label: id,
    kind: "venue",
    seatedCapacity: seated,
    currency: "USD",
    lines: [
      {
        id: `l-${id}`,
        description: "Hire",
        costMode: "fixed",
        amountMinor: 100000,
        quantity: null,
        minQty: null,
        maxQty: null,
        rateBp: null,
        percentBase: false,
        required: true,
        certainty: "quoted",
        includedInLineId: null,
      },
    ],
    ratings,
  }) satisfies OptionInput;

const evaluate = (options: OptionInput[]) =>
  evaluateComparison({
    guestCount: 100,
    currency: "USD",
    criteria: [{ id: "c", label: "Style", weight: 5 }],
    options,
    acceptsUnknowns: false,
  }).options;

describe("rankLabels", () => {
  it("never calls equal scores first and second; a tie takes its group's best place", () => {
    const labels = rankLabels(
      evaluate([
        option("a", { c: 90 }),
        option("b", { c: 70 }),
        option("c", { c: 70 }),
        option("d", { c: 50 }),
      ]),
    );
    expect(labels.get("a")?.text).toBe("Ranked #1");
    expect(labels.get("b")?.text).toBe("Tied for #2");
    expect(labels.get("c")?.text).toBe("Tied for #2");
    expect(labels.get("d")?.text).toBe("Ranked #4");
  });

  it("leaves unranked options out, so a blocked option with the same score is no tie", () => {
    const labels = rankLabels(
      evaluate([option("a", { c: 80 }), option("short", { c: 80 }, 50), option("none", {})]),
    );
    expect(labels.get("a")).toEqual({ position: 1, tied: false, text: "Ranked #1" });
    expect(labels.has("short")).toBe(false);
    expect(labels.has("none")).toBe(false);
  });
});

describe("decisionSteps", () => {
  it("keeps preferred, chosen and booked apart", () => {
    expect(decisionSteps("considering")).toEqual({
      steps: [
        { key: "preferred", label: "Preferred quote", done: true },
        { key: "chosen", label: "Marked as chosen", done: false },
        { key: "booked", label: "Booking recorded", done: false },
      ],
      next: "choose",
    });
    const chosen = decisionSteps("chosen");
    expect(chosen.steps.map((s) => s.done)).toEqual([true, true, false]);
    expect(chosen.next).toBe("book");
    const booked = decisionSteps("booked");
    expect(booked.steps.map((s) => s.done)).toEqual([true, true, true]);
    expect(booked.next).toBeNull();
  });

  it("offers nothing for a passed, cancelled or removed record", () => {
    expect(decisionSteps("declined").next).toBeNull();
    expect(decisionSteps("cancelled").next).toBeNull();
    expect(decisionSteps(null).next).toBeNull();
    expect(decisionSteps(null).steps[1]!.done).toBe(false);
  });
});
