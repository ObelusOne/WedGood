import { describe, expect, it } from "vitest";
import { SECTIONS } from "./catalog";
import type { PackageDocument } from "./document";
import { changedParts, changedSentence, listLabels, reviewPackage } from "./review";

const off = { includeContacts: false, includeNotes: false };

const doc = (over: Partial<PackageDocument> = {}): PackageDocument => ({
  title: "T",
  recipient: "Caterer",
  presetLabel: "Caterer brief",
  weddingDate: "2027-06-12",
  sections: [
    { id: "events", title: "Events", blocks: [{ type: "text", tone: "plain", text: "A" }] },
    { id: "timeline", title: "Schedule", blocks: [{ type: "text", tone: "plain", text: "B" }] },
  ],
  ...over,
});

describe("reviewPackage", () => {
  it("lists what is in and what is left out, covering every section exactly once", () => {
    const r = reviewPackage(["overview", "events", "rsvp"], off);
    expect(r.included.map((s) => s.id)).toEqual(["overview", "events", "rsvp"]);
    expect(r.included.length + r.leftOut.length).toBe(SECTIONS.length);
    expect(r.leftOut.every((l) => l.reason === "not-chosen")).toBe(true);
  });

  it("states no money figures unless the budget or payments are in", () => {
    expect(reviewPackage(["overview", "events", "timeline", "rsvp"], off).money).toBe(false);
    expect(reviewPackage(["budget"], off).money).toBe(true);
    expect(reviewPackage(["overview", "payments"], off).money).toBe(true);
  });

  it("separates sections the role cannot include from sections that were not chosen", () => {
    const r = reviewPackage(["overview"], off, ["budget", "payments"]);
    expect(r.leftOut.filter((l) => l.reason === "role").map((l) => l.id)).toEqual([
      "budget",
      "payments",
    ]);
    expect(r.leftOut.find((l) => l.id === "seating")?.reason).toBe("not-chosen");
  });

  it("reports private details in both directions and always lists what is never included", () => {
    const r = reviewPackage(["timeline"], { includeContacts: true, includeNotes: false });
    expect(r.details).toEqual([
      { label: "Contact details on schedule items", included: true },
      { label: "Notes on schedule and design items", included: false },
    ]);
    expect(r.neverIncluded.join(" ")).toMatch(/Guest names/);
  });

  it("orders included sections canonically whatever order they were given", () => {
    expect(reviewPackage(["rsvp", "overview"], off).included.map((s) => s.id)).toEqual([
      "overview",
      "rsvp",
    ]);
  });
});

describe("changedParts", () => {
  it("is empty for equal documents", () => {
    const p = changedParts(doc(), doc());
    expect(p).toEqual({ sections: [], cover: false });
    expect(changedSentence(p)).toBe("");
  });

  it("names only the sections whose content moved", () => {
    const next = doc({
      sections: [
        doc().sections[0]!,
        { id: "timeline", title: "Schedule", blocks: [{ type: "text", tone: "plain", text: "C" }] },
      ],
    });
    const p = changedParts(doc(), next);
    expect(p.sections).toEqual([{ id: "timeline", title: "Schedule" }]);
    expect(changedSentence(p)).toBe("Schedule has changed.");
  });

  it("counts a section present on one side only and a moved wedding date", () => {
    const next = doc({ weddingDate: "2027-07-01", sections: [doc().sections[0]!] });
    const p = changedParts(doc(), next);
    expect(p.sections.map((s) => s.id)).toEqual(["timeline"]);
    expect(p.cover).toBe(true);
    expect(changedSentence(p)).toBe("Schedule and Wedding date have changed.");
  });
});

describe("listLabels", () => {
  it("joins in words", () => {
    expect(listLabels([])).toBe("");
    expect(listLabels(["A"])).toBe("A");
    expect(listLabels(["A", "B"])).toBe("A and B");
    expect(listLabels(["A", "B", "C"])).toBe("A, B and C");
  });
});
