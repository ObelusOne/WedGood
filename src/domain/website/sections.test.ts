import { describe, expect, it } from "vitest";
import { sectionAnchor, siteMenu } from "./sections";

const empty = { events: [], registry: [], faq: [] };

describe("siteMenu", () => {
  it("is empty for a site with nothing in it", () => {
    expect(siteMenu(empty)).toEqual([]);
  });
  it("lists only the sections that exist, in reading order", () => {
    const menu = siteMenu({
      events: [{ name: "Ceremony", kind: "ceremony", visibility: "public" }],
      story: "We met.",
      travel: "Fly in.",
      hotels: [{ name: "Inn", blocks: [] }],
      registry: [{ label: "Gifts", url: "https://shop.example.com" }],
      faq: [{ q: "Parking?", a: "Yes." }],
    });
    expect(menu.map((m) => m.label)).toEqual([
      "Events",
      "Story",
      "Travel",
      "Stay",
      "Registry",
      "FAQ",
    ]);
  });
  it("skips empty text and an empty hotel list", () => {
    expect(siteMenu({ ...empty, story: "", travel: "", hotels: [] })).toEqual([]);
  });
  it("gives every section one anchor", () => {
    expect(sectionAnchor("stay")).toBe("site-stay");
    expect(sectionAnchor("rsvp")).toBe("site-rsvp");
  });
});
