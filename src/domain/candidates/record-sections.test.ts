import { describe, expect, it } from "vitest";
import {
  flatSections,
  isFitSection,
  recordSections,
  resolveSection,
  sectionHref,
} from "./record-sections";

const venue = recordSections({
  kind: "venue",
  files: true,
  includedCount: 2,
  noteCount: 1,
  todosLabel: "To-dos (3)",
});
const vendor = recordSections({
  kind: "vendor",
  files: false,
  includedCount: 0,
  noteCount: 0,
  todosLabel: "To-dos",
});
const top = (groups: typeof venue) =>
  groups.map((g) => (g.kind === "fit" ? g.label : g.section.label));

describe("record sections (RD-04A)", () => {
  it("groups the fit facts under Fit and keeps a short top level", () => {
    expect(top(venue)).toEqual([
      "Overview",
      "Info",
      "Quotes",
      "Scorecard",
      "Notes (1)",
      "Files",
      "To-dos (3)",
    ]);
    expect(top(vendor)).toEqual(["Overview", "Info", "Quotes", "Notes", "To-dos"]);
  });

  it("keeps every earlier tab reachable, venue-only and vendor-only included", () => {
    expect(flatSections(venue).map((s) => s.id)).toEqual([
      "overview",
      "details",
      "spaces",
      "availability",
      "included",
      "quotes",
      "scorecard",
      "notes",
      "files",
      "todos",
    ]);
    expect(flatSections(vendor).map((s) => s.id)).toEqual([
      "overview",
      "details",
      "events",
      "availability",
      "included",
      "quotes",
      "notes",
      "todos",
    ]);
    expect(flatSections(venue).find((s) => s.id === "included")?.label).toBe("What's included (2)");
  });

  it("resolves old and cross-kind links, and falls back to Overview", () => {
    expect(resolveSection("comments", "venue", venue)).toBe("notes");
    expect(resolveSection("events", "venue", venue)).toBe("spaces");
    expect(resolveSection("spaces", "vendor", vendor)).toBe("events");
    expect(resolveSection(["availability", "x"], "venue", venue)).toBe("availability");
    expect(resolveSection("scorecard", "vendor", vendor)).toBe("overview");
    expect(resolveSection("files", "vendor", vendor)).toBe("overview");
    expect(resolveSection(undefined, "vendor", vendor)).toBe("overview");
  });

  it("knows which sections are Fit", () => {
    expect(["details", "spaces", "events", "availability", "included"].every(isFitSection)).toBe(
      true,
    );
    expect(isFitSection("quotes")).toBe(false);
  });

  it("writes section links with back and no tab for Overview", () => {
    expect(sectionHref("/r", "overview", null)).toBe("/r");
    expect(sectionHref("/r", "overview", "venues?q=a")).toBe("/r?back=venues%3Fq%3Da");
    expect(sectionHref("/r", "notes", "saved")).toBe("/r?tab=notes&back=saved");
  });
});
