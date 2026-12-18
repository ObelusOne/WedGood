import { describe, expect, it } from "vitest";
import { nextSteps, type NextStepInput } from "./next-steps";

const base: NextStepInput = {
  vendorName: "Garden House",
  kind: "venue",
  hasLivePayment: false,
  hasContract: false,
  canKeepFiles: true,
  events: [],
  venueId: "v1",
  vendorEventCount: 0,
  nextOpen: { label: "Photographer", kind: "vendor", category: "photographer" },
};

describe("nextSteps", () => {
  it("suggests the deposit, the contract, events and the next kind right after booking a venue", () => {
    expect(nextSteps(base).map((s) => s.key)).toEqual([
      "deposit",
      "contract",
      "add-events",
      "next-kind",
    ]);
  });

  it("drops each step once it's done", () => {
    const done = nextSteps({
      ...base,
      hasLivePayment: true,
      hasContract: true,
      events: [{ id: "e1", name: "Reception", venueId: "v1" }],
      nextOpen: null,
    });
    expect(done).toEqual([]);
  });

  it("offers to place only events without a place, at most three", () => {
    const steps = nextSteps({
      ...base,
      events: [
        { id: "a", name: "Ceremony", venueId: null },
        { id: "b", name: "Reception", venueId: "other" },
        { id: "c", name: "Rehearsal", venueId: null },
        { id: "d", name: "Brunch", venueId: null },
        { id: "e", name: "Welcome", venueId: null },
      ],
    }).filter((s) => s.key === "place");
    expect(steps.map((s) => s.title)).toEqual([
      "Make it the place for Ceremony",
      "Make it the place for Rehearsal",
      "Make it the place for Brunch",
    ]);
  });

  it("asks a vendor's events only when there are events and none is linked", () => {
    const vendor = { ...base, kind: "vendor" as const, venueId: null };
    expect(nextSteps(vendor).some((s) => s.key === "works-at")).toBe(false);
    const withEvents = { ...vendor, events: [{ id: "e", name: "Reception", venueId: null }] };
    expect(nextSteps(withEvents).some((s) => s.key === "works-at")).toBe(true);
    expect(
      nextSteps({ ...withEvents, vendorEventCount: 1 }).some((s) => s.key === "works-at"),
    ).toBe(false);
  });

  it("never suggests uploading where files can't be kept", () => {
    expect(nextSteps({ ...base, canKeepFiles: false }).some((s) => s.key === "contract")).toBe(
      false,
    );
  });
});
