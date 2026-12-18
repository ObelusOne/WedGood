import { describe, expect, it } from "vitest";
import { rowLabels } from "./row-label";

describe("rowLabels", () => {
  it("keeps a unique name as it is", () => {
    const labels = rowLabels([
      { id: "a", name: "Old Barn", detail: "Napa" },
      { id: "b", name: "Lens Co", detail: null },
    ]);
    expect(labels.get("a")).toBe("Old Barn");
    expect(labels.get("b")).toBe("Lens Co");
  });

  it("adds the row's own detail to a repeated name, ignoring case and spaces", () => {
    const labels = rowLabels([
      { id: "a", name: "Rose Hall", detail: "Venue · Napa" },
      { id: "b", name: "rose hall ", detail: "Venue · Sonoma" },
    ]);
    expect(labels.get("a")).toBe("Rose Hall (Venue · Napa)");
    expect(labels.get("b")).toBe("rose hall  (Venue · Sonoma)");
  });

  it("falls back to the position when the detail is missing or also repeated", () => {
    const labels = rowLabels([
      { id: "a", name: "Rose Hall", detail: "Napa" },
      { id: "b", name: "Rose Hall", detail: "Napa" },
      { id: "c", name: "Rose Hall", detail: null },
      { id: "d", name: "Rose Hall", detail: "Sonoma" },
    ]);
    expect([...labels.values()]).toEqual([
      "Rose Hall (1 of 4)",
      "Rose Hall (2 of 4)",
      "Rose Hall (3 of 4)",
      "Rose Hall (Sonoma)",
    ]);
    expect(new Set(labels.values()).size).toBe(4);
  });
});
