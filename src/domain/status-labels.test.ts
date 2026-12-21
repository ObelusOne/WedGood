import { describe, expect, it } from "vitest";
import { AVAILABILITY_OPTIONS, availabilityLabel } from "@/domain/candidates/input";
import { INCLUSION_STATUSES } from "@/domain/inclusions/needs";
import { bookingHeader } from "@/domain/ledger/booking-header";
import { PIPELINE_STAGES } from "@/domain/proposals/stages";
import { seatingProgress } from "@/domain/seating/progress";

/**
 * Status labels are a coloured dot and a few words, two where possible (RF-02D). Anything that needs more says it
 * in a visible line of text beside the label, never in the label. These checks cover the label
 * sources that live in the domain code; pages with their own labels follow the same rule.
 */
const MAX_WORDS = 3;
const MAX_CHARS = 20;

function expectShort(label: string) {
  expect(label.trim(), label).toBe(label);
  expect(label.split(/\s+/).length, `"${label}" has too many words`).toBeLessThanOrEqual(MAX_WORDS);
  expect(label.length, `"${label}" is too long`).toBeLessThanOrEqual(MAX_CHARS);
  // Sentence case: never shouted.
  expect(label, label).not.toBe(label.toUpperCase());
}

const totals = (accepted: number, confirmedSeated: number) => ({
  accepted,
  confirmedSeated,
  unassignedAccepted: accepted - confirmedSeated,
});

describe("status labels", () => {
  it("keeps every vendor pipeline stage short", () => {
    for (const s of PIPELINE_STAGES) expectShort(s.label);
  });

  it("keeps availability and inclusion statuses short", () => {
    for (const o of AVAILABILITY_OPTIONS) expectShort(o.label);
    expectShort(availabilityLabel(null));
    for (const s of INCLUSION_STATUSES) expectShort(s.label);
  });

  it("keeps every seating progress label short, in every state", () => {
    const cases = [
      { state: "stale", totals: totals(4, 3), tableCount: 2 },
      { state: "current", totals: totals(4, 3), tableCount: 2 },
      { state: "none", totals: totals(2, 0), tableCount: 0 },
      { state: "none", totals: totals(0, 0), tableCount: 2 },
      { state: "none", totals: totals(4, 1), tableCount: 2 },
      { state: "none", totals: totals(4, 4), tableCount: 2 },
    ] as const;
    for (const c of cases) expectShort(seatingProgress(c).label);
  });

  it("no longer uses the long labels the UX review flagged", () => {
    const ready = seatingProgress({ state: "none", totals: totals(4, 4), tableCount: 2 });
    expect(ready.label).toBe("Ready");
    expect(ready.summary).toBe("4 of 4 seated · 2 tables");
    const waiting = seatingProgress({ state: "none", totals: totals(0, 0), tableCount: 2 });
    expect(waiting.label).toBe("Waiting");
  });

  it("keeps every booking status short", () => {
    for (const status of ["active", "cancelled", "voided", "superseded"] as const) {
      const h = bookingHeader({
        status,
        canEdit: true,
        contractMinor: 1_000_000,
        netPaidMinor: 0,
        overdueMinor: 0,
        cancellation: null,
        hasReplacement: false,
        format: (m) => String(m),
      });
      expectShort(h.status.label);
    }
  });
});
