import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/supabase/admin", () => ({ createAdminClient: () => null }));
vi.mock("@/server/rsvp/public", () => ({ clientKey: async () => null, tokenDigest: () => "" }));

import { toPublicSite } from "./public";

const full = {
  template: "modern",
  title: "Alex & Morgan",
  tagline: "Hello",
  date: "2027-06-12",
  location: "Somewhere",
  story: "A story",
  travel: "A trip",
  faq: [{ q: "Q", a: "A" }],
  registry: [{ label: "Gifts", url: "https://shop.example.com" }],
  events: [
    { name: "Ceremony", kind: "ceremony", visibility: "public", when: "4 pm", where: "Here" },
  ],
  hotels: [{ name: "Inn", blocks: [{ checkIn: "2027-06-11", checkOut: "2027-06-13" }] }],
  invitation: { label: "The Smiths" },
};

describe("toPublicSite (RF-04A adds no fields to what a visitor receives)", () => {
  it("returns only the allowlisted keys, whatever else the RPC sends", () => {
    const site = toPublicSite({
      ...full,
      weddingId: "w-1",
      timeZone: "America/Chicago",
      theme: "dark",
      guestEmails: ["x@example.test"],
      events: [{ ...full.events[0], eventId: "e-1", venueId: "v-1", visibility: "public" }],
    });
    expect(site).not.toBeNull();
    expect(Object.keys(site ?? {}).sort()).toEqual(
      [
        "events",
        "faq",
        "hotels",
        "invitation",
        "date",
        "location",
        "registry",
        "story",
        "tagline",
        "template",
        "title",
        "travel",
      ].sort(),
    );
    expect(Object.keys(site?.events[0] ?? {}).sort()).toEqual(
      ["kind", "name", "visibility", "when", "where"].sort(),
    );
    expect(JSON.stringify(site)).not.toMatch(/w-1|e-1|v-1|Chicago|example\.test/);
  });
  it("refuses a shape that does not match", () => {
    expect(toPublicSite({ ...full, template: "unknown" })).toBeNull();
    expect(toPublicSite(null)).toBeNull();
  });
});
