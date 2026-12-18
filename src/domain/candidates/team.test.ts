import { describe, expect, it } from "vitest";
import type { PipelineStage } from "@/domain/proposals/stages";
import { buildTeam, openProgress, teamSummary, type TeamCandidate } from "./team";

let next = 0;
const c = (
  category: string,
  stage: PipelineStage,
  name = `${category} ${++next}`,
): TeamCandidate => ({
  id: String(++next),
  kind: category === "venue" ? "venue" : "vendor",
  category,
  name,
  stage,
});

describe("buildTeam", () => {
  it("starts with the common kinds open and nothing booked", () => {
    const team = buildTeam([]);
    expect(team.booked).toEqual([]);
    expect(team.open.map((o) => o.category)).toEqual([
      "venue",
      "photographer",
      "caterer",
      "florist",
      "music",
      "officiant",
    ]);
    expect(team.open.every((o) => o.inPlay === 0)).toBe(true);
    expect(team.open[0]?.kind).toBe("venue");
  });

  it("puts the venue first and sorts booked vendors by category, then name", () => {
    const team = buildTeam([
      c("florist", "booked", "Petal"),
      c("photographer", "booked", "Zed Photo"),
      c("photographer", "booked", "Alma Photo"),
      c("venue", "booked", "The Barn"),
    ]);
    expect(team.booked.map((g) => g.label)).toEqual(["Venue", "Photographer", "Florist"]);
    expect(team.booked[1]?.members.map((m) => m.name)).toEqual(["Alma Photo", "Zed Photo"]);
    expect(team.open.map((o) => o.category)).not.toContain("venue");
  });

  it("counts only options still in play, and lists other kinds the couple is looking at", () => {
    const team = buildTeam([
      c("venue", "considering"),
      c("venue", "declined"),
      c("venue", "contacted"),
      c("bakery", "saved"),
      c("bakery", "cancelled"),
      c("rentals", "declined"),
    ]);
    expect(team.open.find((o) => o.category === "venue")?.inPlay).toBe(2);
    expect(team.open.find((o) => o.category === "bakery")?.inPlay).toBe(1);
    // Only passed options: not common, so not listed.
    expect(team.open.some((o) => o.category === "rentals")).toBe(false);
  });

  it("never offers the vague 'Something else' as open, but shows it once booked", () => {
    expect(buildTeam([c("other", "saved")]).open.some((o) => o.category === "other")).toBe(false);
    expect(buildTeam([c("other", "booked")]).booked.map((g) => g.label)).toEqual([
      "Something else",
    ]);
  });

  it("does not count a cancelled booking as booked", () => {
    const team = buildTeam([c("caterer", "cancelled")]);
    expect(team.booked).toEqual([]);
    expect(team.open.find((o) => o.category === "caterer")?.inPlay).toBe(0);
  });

  it("shows chosen apart from booked and counts that kind as decided", () => {
    const team = buildTeam([
      c("venue", "chosen", "Hill House"),
      c("venue", "declined"),
      c("photographer", "chosen", "B Studio"),
      c("photographer", "chosen", "A Studio"),
      c("caterer", "considering"),
    ]);
    expect(team.booked).toEqual([]);
    expect(team.chosen.map((g) => g.category)).toEqual(["venue", "photographer"]);
    expect(team.chosen[1]!.members.map((m) => m.name)).toEqual(["A Studio", "B Studio"]);
    const open = team.open.map((o) => o.category);
    expect(open).not.toContain("venue");
    expect(open).not.toContain("photographer");
    expect(open).toContain("caterer");
  });

  it("keeps a booked and a chosen record of one kind in their own groups", () => {
    const team = buildTeam([c("florist", "booked"), c("florist", "chosen")]);
    expect(team.booked.map((g) => g.members.length)).toEqual([1]);
    expect(team.chosen.map((g) => g.members.length)).toEqual([1]);
  });
});

describe("openProgress (FLOW-4)", () => {
  it("says where a kind stands and what comes next", () => {
    expect(openProgress(0, 0)).toBe("Nothing saved yet. Next: find options.");
    expect(openProgress(1, 0)).toBe("1 option, no quote yet. Next: ask for a quote.");
    expect(openProgress(1, 1)).toBe("1 option with a quote. Next: choose it or save another.");
    expect(openProgress(3, 1)).toBe("3 options, 1 with a quote. Next: get quotes to compare.");
    expect(openProgress(3, 2)).toBe("3 options, 2 with quotes. Next: compare them.");
    // Never more quoted than in play.
    expect(openProgress(2, 5)).toBe("2 options, 2 with quotes. Next: compare them.");
  });
});

describe("teamSummary", () => {
  it("lists still to choose, chosen and booked in page order, leaving out zeros", () => {
    const team = buildTeam([
      c("venue", "chosen"),
      c("photographer", "booked"),
      c("caterer", "booked"),
    ]);
    expect(teamSummary(team)).toBe(`${team.open.length} still to choose · 1 chosen · 2 booked`);
    expect(teamSummary(buildTeam([]))).toBe("6 still to choose");
  });

  it("says when nothing is left open", () => {
    expect(teamSummary({ booked: [], chosen: [], open: [] })).toBe(
      "Everything is chosen or settled",
    );
  });
});
