import { describe, expect, it } from "vitest";
import { buildTeam } from "@/domain/candidates/team";
import type { PipelineStage } from "@/domain/proposals/stages";
import {
  buildCoverage,
  settledNeeds,
  warningText,
  warningsFor,
  type CoverageCandidate,
  type CoverageInclusion,
  type WeddingNeedSetting,
} from "./coverage";

const rec = (id: string, category: string, stage: PipelineStage, name = id): CoverageCandidate => ({
  id,
  name,
  kind: category === "venue" ? "venue" : "vendor",
  category,
  stage,
});
const inc = (
  candidateId: string,
  need: CoverageInclusion["need"],
  status: CoverageInclusion["status"],
) => ({
  candidateId,
  need,
  status,
});
const setting = (need: WeddingNeedSetting["need"], status: WeddingNeedSetting["status"]) => ({
  need,
  status,
  note: null,
  version: 1,
});

function cover(
  candidates: CoverageCandidate[],
  inclusions: CoverageInclusion[] = [],
  settings: WeddingNeedSetting[] = [],
) {
  return buildCoverage({ candidates, inclusions, settings });
}
const state = (c: ReturnType<typeof cover>, need: string) =>
  c.needs.find((n) => n.need.key === need)!;

describe("buildCoverage", () => {
  it("starts with every need open and no warnings", () => {
    const c = cover([]);
    expect(c.needs).toHaveLength(15);
    expect(c.needs.every((n) => n.state === "open")).toBe(true);
    expect(c.warnings).toEqual([]);
    expect(settledNeeds(c).size).toBe(0);
  });

  it("counts only chosen and booked records, chosen as offered and booked as confirmed", () => {
    const c = cover(
      [rec("hall", "venue", "chosen", "Hall"), rec("barn", "venue", "considering", "Barn")],
      [inc("hall", "food", "included"), inc("barn", "bar", "included")],
    );
    expect(state(c, "food")).toMatchObject({
      state: "chosen",
      providers: [{ id: "hall", stage: "chosen", via: "inclusion", mustUse: false }],
    });
    expect(state(c, "bar").state).toBe("open");
    const booked = cover([rec("hall", "venue", "booked")], [inc("hall", "food", "must_use")]);
    expect(state(booked, "food")).toMatchObject({
      state: "booked",
      providers: [{ mustUse: true }],
    });
  });

  it("lets a kind of vendor cover its own need unless its tab says otherwise", () => {
    const c = cover(
      [rec("cat", "caterer", "booked", "Fern Catering"), rec("dj", "music", "chosen")],
      [inc("dj", "music", "not_offered")],
    );
    expect(state(c, "food")).toMatchObject({ state: "booked", providers: [{ via: "kind" }] });
    // A caterer doesn't cover the bar unless it says so.
    expect(state(c, "bar").state).toBe("open");
    expect(state(c, "music")).toMatchObject({ state: "open", notOfferedBy: [{ id: "dj" }] });
  });

  it("treats extra cost as an offer, not coverage", () => {
    const c = cover([rec("hall", "venue", "chosen", "Hall")], [inc("hall", "bar", "extra")]);
    expect(state(c, "bar")).toMatchObject({ state: "open", extraFrom: [{ name: "Hall" }] });
  });

  it("uses the couple's own setting when no record covers the need, and a record over it", () => {
    const c = cover(
      [rec("cat", "caterer", "chosen")],
      [],
      [setting("cake", "diy"), setting("lighting", "not_needed"), setting("food", "not_needed")],
    );
    expect(state(c, "cake").state).toBe("diy");
    expect(state(c, "lighting").state).toBe("not_needed");
    expect(state(c, "food")).toMatchObject({ state: "chosen", setting: { status: "not_needed" } });
    expect([...settledNeeds(c)].sort()).toEqual(["cake", "food", "lighting"]);
  });

  it("warns when a must-use need is also covered by someone else", () => {
    const c = cover(
      [
        rec("hall", "venue", "booked", "Rosewood Hall"),
        rec("cat", "caterer", "chosen", "Fern Catering"),
      ],
      [inc("hall", "food", "must_use")],
    );
    expect(c.warnings).toEqual([
      {
        kind: "must_use_conflict",
        need: expect.objectContaining({ key: "food" }),
        requiredBy: { id: "hall", name: "Rosewood Hall", stage: "booked" },
        other: { id: "cat", name: "Fern Catering", stage: "chosen" },
      },
    ]);
    expect(warningText(c.warnings[0]!)).toBe(
      "Rosewood Hall (booked) says you must use its own food, but Fern Catering is also chosen for it. Check with Rosewood Hall before you rely on both.",
    );
    expect(warningsFor(c, "cat")).toHaveLength(1);
    expect(warningsFor(c, "nobody")).toEqual([]);
  });

  it("warns once when two bookings cover a need, and not for a booking plus a choice", () => {
    const two = cover([
      rec("a", "photographer", "booked", "A Studio"),
      rec("b", "photographer", "booked", "B Studio"),
    ]);
    expect(two.warnings).toHaveLength(1);
    expect(two.warnings[0]).toMatchObject({ kind: "double_booked", need: { key: "photography" } });
    expect(warningText(two.warnings[0]!)).toMatch(
      /^Photography is covered by 2 bookings: A Studio and B Studio\./,
    );
    const mixed = cover([rec("a", "photographer", "booked"), rec("b", "photographer", "chosen")]);
    expect(mixed.warnings).toEqual([]);
    // A must-use conflict between two bookings isn't repeated as a double booking.
    const both = cover(
      [rec("hall", "venue", "booked"), rec("cat", "caterer", "booked")],
      [inc("hall", "food", "must_use")],
    );
    expect(both.warnings.map((w) => w.kind)).toEqual(["must_use_conflict"]);
  });

  it("ignores passed and cancelled records entirely", () => {
    const c = cover(
      [rec("hall", "venue", "declined"), rec("cat", "caterer", "cancelled")],
      [inc("hall", "food", "must_use")],
    );
    expect(state(c, "food").state).toBe("open");
    expect(c.warnings).toEqual([]);
  });
});

describe("buildTeam with coverage", () => {
  it("stops suggesting a caterer when the chosen venue includes food", () => {
    const candidates = [
      rec("hall", "venue", "chosen", "Hall"),
      rec("c1", "caterer", "considering"),
    ];
    const without = buildTeam(candidates);
    expect(without.open.map((o) => o.key)).toContain("caterer");
    const team = buildTeam(candidates, cover(candidates, [inc("hall", "food", "included")]));
    expect(team.open.map((o) => o.key)).not.toContain("caterer");
  });

  it("drops a kind the couple handles themselves or doesn't need", () => {
    const team = buildTeam(
      [],
      cover([], [], [setting("photography", "not_needed"), setting("florals", "diy")]),
    );
    const keys = team.open.map((o) => o.key);
    expect(keys).not.toContain("photographer");
    expect(keys).not.toContain("florist");
    expect(keys).toContain("music");
  });

  it("says why a need is open, and lists a need no common kind stands for", () => {
    const candidates = [rec("hall", "venue", "booked", "Hall")];
    const c = cover(candidates, [
      inc("hall", "food", "not_offered"),
      inc("hall", "bar", "extra"),
      inc("hall", "getting_ready", "not_offered"),
    ]);
    const team = buildTeam(candidates, c);
    expect(team.open.find((o) => o.key === "caterer")).toMatchObject({
      need: "food",
      reason: "Hall doesn't offer it",
    });
    expect(team.open.find((o) => o.key === "need:bar")).toMatchObject({
      label: "Bar and drinks",
      category: "caterer",
      reason: "Hall offers it at extra cost",
    });
    expect(team.open.find((o) => o.key === "need:getting_ready")).toMatchObject({
      category: null,
      inPlay: 0,
    });
    // A plain open need with nothing said about it isn't listed on its own.
    expect(team.open.some((o) => o.key === "need:cake")).toBe(false);
  });
});
