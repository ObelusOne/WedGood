import { describe, expect, it } from "vitest";
import { BULK_MAX } from "./bulk";
import { summarizeSelection } from "./selection";

const base = { kind: "venue" as const, hidden: 0, saved: 10, canManage: true };

describe("summarizeSelection", () => {
  it("hides the bar with nothing picked and teaches the tick boxes", () => {
    const s = summarizeSelection({ ...base, picked: 0 });
    expect(s).toMatchObject({ showBar: false, canCompare: false, showBulk: false, status: null });
    expect(s.hint).toBe(
      "Tick 2 to 4 venues to compare them side by side, or several to change at once.",
    );
    expect(summarizeSelection({ ...base, picked: 0, canManage: false }).hint).toBe(
      "Tick 2 to 4 venues to compare them side by side.",
    );
  });

  it("asks for another saved record when there is only one", () => {
    expect(summarizeSelection({ ...base, kind: "vendor", saved: 1, picked: 0 }).hint).toBe(
      "Save another vendor to compare them side by side.",
    );
    const one = summarizeSelection({ ...base, kind: "vendor", saved: 1, picked: 1 });
    expect(one).toMatchObject({ showBar: true, canCompare: false });
    expect(one.hint).toBe("Save another vendor to compare.");
  });

  it("one pick shows the count and the minimum", () => {
    const s = summarizeSelection({ ...base, picked: 1 });
    expect(s).toMatchObject({ showBar: true, canCompare: false, showBulk: true });
    expect(s.status).toBe("1 venue selected.");
    expect(s.hint).toBe("Pick at least 2 to compare.");
  });

  it.each([2, 3, 4])("%i picks can be compared with no hint", (picked) => {
    const s = summarizeSelection({ ...base, picked });
    expect(s).toMatchObject({ showBar: true, canCompare: true, hint: null });
    expect(s.status).toBe(`${picked} venues selected.`);
  });

  it("five picks keep bulk actions and explain the compare limit", () => {
    const s = summarizeSelection({ ...base, picked: 5 });
    expect(s).toMatchObject({ canCompare: false, showBulk: true });
    expect(s.hint).toBe("Compare works with 2 to 4. Changes apply to all 5.");
    const viewer = summarizeSelection({ ...base, picked: 5, canManage: false });
    expect(viewer).toMatchObject({ canCompare: false, showBulk: false });
    expect(viewer.hint).toBe("Compare works with 2 to 4.");
  });

  it("names the bulk limit at the maximum", () => {
    const s = summarizeSelection({ ...base, saved: BULK_MAX, picked: BULK_MAX });
    expect(s.showBulk).toBe(true);
    expect(s.hint).toBe(
      `Compare works with 2 to 4. Changes apply to all ${BULK_MAX}. ${BULK_MAX} is the most one change can include.`,
    );
    expect(summarizeSelection({ ...base, picked: BULK_MAX - 1 }).hint).not.toContain("the most");
  });

  it("counts picks hidden by filters", () => {
    expect(summarizeSelection({ ...base, picked: 2, hidden: 1 }).status).toBe(
      "2 venues selected, 1 hidden by filters.",
    );
  });
});
