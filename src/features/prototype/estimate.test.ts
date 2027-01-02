import { describe, expect, it } from "vitest";
import { estimate, estimateHeadline } from "./estimate";
import { sampleBySlug, SAMPLES, SAMPLE_WEDDING } from "./samples";

const { guests, currency } = SAMPLE_WEDDING;

describe("the prototype's estimate (the comparison's own figures)", () => {
  it("adds up the venue quote for the sample's 120 guests, saying how", () => {
    const e = estimate(sampleBySlug("cedar-lodge")!.costs!, guests, currency);
    expect(e.complete).toBe(true);
    expect(e.totalMinor).toBe(2_662_000);
    expect(estimateHeadline(e, currency)).toBe("About $26,620");
    expect(e.lines.map((l) => [l.description, l.how, l.amountMinor])).toEqual([
      ["Dinner", "$145 × 120 guests", 1_740_000],
      ["Venue fee", "", 400_000],
      ["Service charge", "22% of Dinner", 382_800],
      ["Sales tax", "8% of Dinner", 139_200],
    ]);
  });

  it("charges the minimum when fewer guests are coming", () => {
    const e = estimate(sampleBySlug("cedar-lodge")!.costs!, 90, currency);
    expect(e.lines[0]).toMatchObject({ how: "$145 × 120 guests", amountMinor: 1_740_000 });
  });

  it("gives each package its own figure and the florist's quote a total", () => {
    const packages = sampleBySlug("tideline-catering")!.packages!;
    expect(packages.map((p) => estimate(p.costs, guests, currency).totalMinor)).toEqual([
      1_140_000, 1_500_000, 1_920_000,
    ]);
    const flowers = estimate(sampleBySlug("bloom-florals")!.costs!, guests, currency);
    expect(flowers.totalMinor).toBe(153_400);
    expect(flowers.lines[0]).toMatchObject({ how: "$85 × 12", amountMinor: 102_000 });
  });

  it("says “at least” while an amount is missing, never counting it as zero", () => {
    const costs = [
      { id: "a", description: "Venue fee", mode: "fixed" as const, amountMinor: 400_000 },
      { id: "b", description: "Dinner", mode: "per_guest" as const, amountMinor: null },
    ];
    const e = estimate(costs, guests, currency);
    expect(e.complete).toBe(false);
    expect(estimateHeadline(e, currency)).toBe("At least $4,000");
    expect(e.lines[1]!.amountMinor).toBeNull();
  });

  it("marks every phrase it points to in its own file", () => {
    for (const s of SAMPLES) {
      const text = s.file.parts.flatMap((p) => p.lines);
      const wheres = [
        ...(s.costs ?? []),
        ...(s.packages ?? []),
        ...s.glance,
        ...(s.spaces ?? []),
        ...s.included,
        ...s.toKnow,
        ...(s.contact ?? []),
        ...(s.conflict ? [s.conflict] : []),
      ]
        .map((x) => x.where)
        .filter((w): w is string => w !== undefined);
      for (const w of wheres)
        expect(
          text.some((line) => line.includes(w)),
          `${s.slug}: ${w}`,
        ).toBe(true);
    }
  });
});
