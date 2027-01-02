import { afterEach, describe, expect, it, vi } from "vitest";
import type { MemberGrants, MembershipRole } from "@/domain/permissions";

vi.mock("server-only", () => ({}));
const { workspaceNavigation } = await import("./navigation");
const { sectionsFor, workspaceNavLocation, workspaceSections } =
  await import("@/components/shell/nav-groups");

type Access = Parameters<typeof workspaceNavigation>[0];
const access = (role: MembershipRole, grants: MemberGrants = {}): Access => ({
  user: { id: "u", email: "member@example.test" } as Access["user"],
  wedding: { id: "w", name: "Test", date: null, timezone: "UTC", shareGuestTotals: false },
  membership: { id: "m", role, grants, version: 1 },
});

/** Where each section link opens for this member, and the pages listed under Plan and Guests. */
function entry(member: Access) {
  const items = workspaceNavigation(member);
  const sections = sectionsFor(items);
  return {
    open: Object.fromEntries(sections.map(({ key, segment }) => [key, segment])),
    plan: (items.plan ?? []).map(({ label }) => label),
    guests: (items.guests ?? []).map(({ label }) => label),
    vendors: (items.vendors ?? []).map(({ label }) => label),
    money: (items.money ?? []).map(({ label }) => label),
  };
}

afterEach(() => vi.unstubAllEnvs());

describe("section entry points by role and feature (RD-02A)", () => {
  it("opens an owner on My team, the Checklist and the Guests dashboard (GC-6)", () => {
    vi.stubEnv("GUEST_LODGING", "on");
    vi.stubEnv("GUEST_EMAIL", "on");
    const owner = entry(access("owner"));
    expect(owner.open).toEqual({
      home: "",
      vendors: "vendors",
      plan: "plan",
      guests: "guests/overview",
      money: "money",
      share: "share",
      settings: "settings",
    });
    // ADR-080: Mood boards in Vendors, Lodging in Guests, Meals before Seating, Money's overview.
    expect(owner.plan).toEqual(["Checklist", "Events", "Wedding day"]);
    expect(owner.guests).toEqual([
      "Dashboard",
      "Guest list",
      // Guest emails are part of Invitations & replies (GC-4), whatever the switch.
      "Invitations & replies",
      "Guest website",
      "Meals",
      "Seating",
      "Lodging",
    ]);
    expect(owner.vendors).toEqual(["My team", "Venues", "Vendors", "Compare", "Mood boards"]);
    expect(owner.money).toEqual(["Overview", "Budget", "Bookings & payments"]);
  });

  it("leaves disabled features out without moving the entry points", () => {
    vi.stubEnv("GUEST_LODGING", "off");
    vi.stubEnv("GUEST_EMAIL", "");
    const owner = entry(access("owner"));
    expect(owner.guests).not.toContain("Lodging");
    expect(owner.guests).toContain("Invitations & replies");
    expect([owner.open.plan, owner.open.guests]).toEqual(["plan", "guests/overview"]);
  });

  it("opens Guests on the Dashboard for a viewer or an ungranted editor too", () => {
    vi.stubEnv("GUEST_LODGING", "on");
    vi.stubEnv("GUEST_EMAIL", "on");
    for (const member of [access("viewer"), access("editor")]) {
      const seen = entry(member);
      // No Guest list (private contact details), invitations, emails, website, seating or lodging.
      // The Dashboard shows them counts only.
      expect(seen.guests).toEqual(["Dashboard", "Meals"]);
      expect(seen.open.guests).toBe("guests/overview");
      expect(seen.plan).toEqual(["Checklist", "Events", "Wedding day"]);
      expect(seen.vendors).toContain("Mood boards");
      expect(seen.open.plan).toBe("plan");
      // Share has no tools for them, so it keeps its overview, which says who to ask.
      expect(seen.open.share).toBe("share");
    }
  });

  it("lists the Guest list once an editor is granted it, still opening on the Dashboard", () => {
    const editor = entry(access("editor", { guests: true }));
    expect(editor.open.guests).toBe("guests/overview");
    expect(editor.guests.slice(0, 2)).toEqual(["Dashboard", "Guest list"]);
  });
});

describe("record pages and the account menu (RF-01B, RF-06A)", () => {
  it("keeps saved records in the Vendors section for every role, selecting no page by path alone", () => {
    for (const role of ["owner", "partner", "editor", "viewer"] as const) {
      const items = workspaceNavigation(access(role));
      const sections = sectionsFor(items);
      for (const path of ["discover", "discover/abc", "discover/abc/book"]) {
        const found = workspaceNavLocation(path, items, sections);
        expect(found?.group.key, `${role} ${path}`).toBe("vendors");
        expect(found?.item, `${role} ${path}`).toBeUndefined();
      }
      // A record that names its kind selects Venues or Vendors, which every role has.
      for (const [item, label] of [
        ["discover/venues", "Venues"],
        ["discover/vendors", "Vendors"],
      ] as const) {
        const found = workspaceNavLocation("discover/abc", items, sections, { item });
        expect(found?.item?.label, role).toBe(label);
      }
    }
    expect(workspaceSections.map(({ key }) => key)).toContain("share");
  });

  it("lists Share for members who can create packages and Settings for those with a page", () => {
    const share = (member: Access) => workspaceNavigation(member).share?.length ?? 0;
    expect(share(access("owner"))).toBe(1);
    expect(share(access("viewer"))).toBe(0);
    expect(workspaceNavigation(access("viewer")).settings?.length).toBeGreaterThan(0);
    expect(workspaceNavigation(access("viewer")).home?.map(({ path }) => path)).toContain("shared");
  });

  it("keeps Home's pages and Packages out of the menu but in their sections (ADR-080)", () => {
    const items = workspaceNavigation(access("owner"));
    const sections = sectionsFor(items);
    for (const [path, group] of [
      ["plan/attention", "home"],
      ["shared", "home"],
      ["plan/packages", "share"],
    ] as const) {
      const found = workspaceNavLocation(path, items, sections);
      expect(found?.group.key, path).toBe(group);
      expect(found?.item?.menu, path).toBe(false);
    }
  });
});
