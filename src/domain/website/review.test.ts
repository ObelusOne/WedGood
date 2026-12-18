import { describe, expect, it } from "vitest";
import {
  firstSectionWithErrors,
  isSectionId,
  reviewPublication,
  sectionErrorCounts,
  sectionForField,
} from "./review";
import { emptyDraft, type SiteDraft } from "./site";

const CEREMONY = "11111111-1111-4111-8111-111111111111";
const DINNER = "22222222-2222-4222-8222-222222222222";
const BRUNCH = "33333333-3333-4333-8333-333333333333";
const events = [
  { id: CEREMONY, name: "Ceremony" },
  { id: DINNER, name: "Rehearsal dinner" },
  { id: BRUNCH, name: "Brunch" },
];
const none = { hotelsMarked: null, weddingDate: null };

function draft(patch: Partial<SiteDraft> = {}): SiteDraft {
  return { ...emptyDraft("Alex & Morgan"), ...patch };
}

describe("sections and errors", () => {
  it("maps every server error key to the section that holds the field", () => {
    expect(sectionForField("title")).toBe("basics");
    expect(sectionForField("date")).toBe("basics");
    expect(sectionForField("travel")).toBe("travel");
    expect(sectionForField("story")).toBe("story");
    expect(sectionForField("faq_2")).toBe("faqs");
    expect(sectionForField("reg_0")).toBe("registry");
    expect(sectionForField(`event_${CEREMONY}`)).toBe("events");
    // Keys that belong to the publish form are not the editor's.
    expect(sectionForField("slug")).toBeNull();
    expect(sectionForField("confirm")).toBeNull();
  });

  it("counts problems per section and finds the first in editor order", () => {
    const errors = { reg_0: "x", faq_1: "x", faq_3: "x", slug: "x" };
    const counts = sectionErrorCounts(errors);
    expect(counts.faqs).toBe(2);
    expect(counts.registry).toBe(1);
    expect(counts.basics).toBe(0);
    expect(firstSectionWithErrors(errors)).toBe("faqs");
    expect(firstSectionWithErrors({ slug: "x" })).toBeNull();
    expect(firstSectionWithErrors({})).toBeNull();
  });

  it("recognizes only real section ids", () => {
    expect(isSectionId("story")).toBe(true);
    expect(isSectionId("publish")).toBe(false);
    expect(isSectionId(undefined)).toBe(false);
  });
});

describe("reviewPublication: audience", () => {
  it("separates public, invited-only and left-off events", () => {
    const r = reviewPublication(
      draft({
        events: [
          { eventId: CEREMONY, visibility: "public", when: "4 pm", where: "The Garden" },
          { eventId: DINNER, visibility: "invited" },
        ],
      }),
      events,
      none,
    );
    expect(r.audience.everyone).toEqual([{ name: "Ceremony", details: "4 pm · The Garden" }]);
    expect(r.audience.invitedOnly).toEqual([
      { name: "Rehearsal dinner", details: "No time or place written" },
    ]);
    expect(r.audience.hidden).toEqual(["Brunch"]);
    expect(r.checks.map((c) => c.message)).toContain(
      "Rehearsal dinner has no time or place written.",
    );
  });

  it("skips an event that no longer exists and says so", () => {
    const r = reviewPublication(
      draft({
        events: [{ eventId: "99999999-9999-4999-8999-999999999999", visibility: "public" }],
      }),
      events,
      none,
    );
    expect(r.audience.everyone).toEqual([]);
    expect(r.audience.removedEvents).toBe(1);
    expect(r.checks.map((c) => c.message).join(" ")).toMatch(/no longer exists/);
  });

  it("reports the date, registry links and hotels", () => {
    const r = reviewPublication(
      draft({
        date: "2027-06-12",
        registry: [{ label: "Gifts", url: "https://shop.example.com/a" }],
        hotels: true,
      }),
      events,
      { hotelsMarked: 2, weddingDate: "2027-06-12" },
    );
    expect(r.audience.dateShown).toBe(true);
    expect(r.audience.registryLinks).toBe(1);
    expect(r.audience.hotels).toBe("shown");
    expect(r.checks.some((c) => /differs/.test(c.message))).toBe(false);
  });

  it("flags hotels turned on with none marked, and only when lodging exists", () => {
    const on = reviewPublication(draft({ hotels: true }), events, {
      hotelsMarked: 0,
      weddingDate: null,
    });
    expect(on.audience.hotels).toBe("none-marked");
    expect(on.checks.map((c) => c.section)).toContain("travel");
    // Lodging off: the setting is ignored and the hotels line is not shown at all.
    const off = reviewPublication(draft({ hotels: true }), events, none);
    expect(off.audience.hotels).toBe("off");
    expect(off.content.some((l) => l.label === "Hotels")).toBe(false);
  });

  it("notices a website date that differs from the wedding date, but not a hidden date", () => {
    const differs = reviewPublication(draft({ date: "2027-06-13" }), events, {
      hotelsMarked: null,
      weddingDate: "2027-06-12",
    });
    expect(differs.checks.some((c) => c.section === "basics" && /differs/.test(c.message))).toBe(
      true,
    );
    const hidden = reviewPublication(draft(), events, {
      hotelsMarked: null,
      weddingDate: "2027-06-12",
    });
    expect(hidden.audience.dateShown).toBe(false);
    expect(hidden.checks.some((c) => /differs/.test(c.message))).toBe(false);
  });
});

describe("reviewPublication: content", () => {
  it("says what will not appear instead of leaving a blank", () => {
    const r = reviewPublication(draft(), events, none);
    const byLabel = Object.fromEntries(r.content.map((l) => [l.label, l]));
    expect(byLabel["Our story"]).toMatchObject({
      filled: false,
      value: "None. Our story won't appear.",
    });
    expect(byLabel["Questions and answers"]).toMatchObject({
      filled: false,
      value: "None. This section won't appear.",
    });
    expect(byLabel["Date"]).toMatchObject({ filled: false, value: "Hidden on purpose" });
    expect(byLabel["Title"]).toMatchObject({ filled: true, value: "Alex & Morgan" });
    expect(r.checks.some((c) => c.section === "events")).toBe(true);
  });

  it("counts what is written, in editor-section terms", () => {
    const r = reviewPublication(
      draft({
        story: "We met at a bakery.",
        faq: [
          { q: "Parking?", a: "Yes." },
          { q: "Kids?", a: "Welcome." },
        ],
        registry: [{ label: "Gifts", url: "https://shop.example.com/a" }],
      }),
      events,
      none,
    );
    const byLabel = Object.fromEntries(r.content.map((l) => [l.label, l]));
    expect(byLabel["Our story"]?.value).toBe("19 characters");
    expect(byLabel["Questions and answers"]?.value).toBe("2 questions");
    expect(byLabel["Registry links"]?.value).toBe("1 link");
    expect(byLabel["Registry links"]?.section).toBe("registry");
  });

  it("flags a missing title", () => {
    const r = reviewPublication(draft({ title: "" }), events, none);
    expect(r.checks[0]).toEqual({ section: "basics", message: "Add a title." });
  });
});
