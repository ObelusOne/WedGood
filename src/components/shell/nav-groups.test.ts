import { describe, expect, it } from "vitest";
import {
  sectionsFor,
  workspaceCrumbs,
  workspaceNavLocation,
  workspaceSections,
} from "./nav-groups";

const items = {
  home: [{ path: "shared", label: "Shared with you" }],
  vendors: [
    { path: "vendors", label: "My team", exact: true, sectionPaths: ["discover"] },
    { path: "discover/venues", label: "Venues" },
    { path: "discover/vendors", label: "Vendors" },
    { path: "discover/compare", label: "Compare" },
  ],
  plan: [
    { path: "plan", label: "Checklist", exact: true, aliases: ["plan/tasks", "plan/review-dates"] },
    { path: "plan/events", label: "Events" },
    { path: "plan/day-of", label: "Wedding day" },
    { path: "design", label: "Mood boards" },
  ],
  guests: [
    { path: "guests/overview", label: "Dashboard" },
    { path: "guests", label: "Guest list" },
    { path: "guests/invitations", label: "Invitations & replies" },
    { path: "seating", label: "Seating" },
    { path: "plan/meals", label: "Meals" },
  ],
  money: [
    { path: "plan/budget", label: "Budget" },
    { path: "plan/budget/bookings", label: "Bookings & payments" },
  ],
  share: [{ path: "plan/packages", label: "Packages" }],
  settings: [
    { path: "settings/event", label: "Wedding details" },
    { path: "settings/regions", label: "Regions" },
    { path: "settings/members", label: "People & access" },
  ],
};

const groupOf = (path: string) => workspaceNavLocation(path, items, workspaceSections)?.group.key;
const crumbs = (path: string) =>
  workspaceCrumbs(path, items, workspaceSections).map((crumb) => crumb.label);

describe("workspace navigation", () => {
  it("lists Home, the five sections and Settings in order: Plan and Guests before Vendors (ADR-074)", () => {
    expect(workspaceSections.map((section) => section.label)).toEqual([
      "Home",
      "Plan",
      "Guests",
      "Vendors",
      "Money",
      "Share",
      "Settings",
    ]);
  });

  it("places checklist routes under Plan without capturing Money or Guests pages under plan/", () => {
    for (const path of ["plan", "plan/tasks/123", "plan/review-dates", "plan/events/1/seating"]) {
      expect(groupOf(path)).toBe("plan");
      expect(crumbs(path)).toContain("Plan");
    }
    // Plan opens on the Checklist, so a task's parent is Plan itself, as My team is for Vendors.
    expect(crumbs("plan/tasks/123")).toEqual(["Home", "Plan", "Task details"]);
    expect(groupOf("plan/budget/bookings/1")).toBe("money");
    expect(crumbs("plan/budget/bookings/1")).toEqual([
      "Home",
      "Money",
      "Budget",
      "Bookings & payments",
      "Booking details",
    ]);
    expect(groupOf("plan/meals")).toBe("guests");
    expect(groupOf("plan/packages/1")).toBe("share");
  });

  it("marks an event's tools as sections of the event, so a phone's back link returns to Events", () => {
    const trail = (path: string) => workspaceCrumbs(path, items, workspaceSections);
    for (const tool of ["guests", "meals", "seating", "agenda", "budget", "vendors", "shuttles"]) {
      const route = trail(`plan/events/1/${tool}`);
      expect(route.at(-1)?.section).toBe(true);
      expect(route.at(-2)?.label).toBe("Event details");
      expect(route.at(-3)?.label).toBe("Events");
    }
    expect(trail("plan/events/1").at(-1)?.section).toBeUndefined();
    // A saved seating version is a page of the seating plan, not a tool: its parent stays.
    expect(trail("plan/events/1/seating/versions/2").at(-1)?.section).toBeUndefined();
  });

  it("places discovery tools and their details under Vendors", () => {
    for (const path of [
      "discover/venues",
      "discover/vendors",
      "discover/compare/123",
      "discover/123",
      "discover",
    ]) {
      expect(groupOf(path)).toBe("vendors");
      expect(crumbs(path)).toContain("Vendors");
    }
    expect(workspaceSections.map((section) => section.key)).not.toContain("prepare");
  });

  it("lands Vendors on My team and files records directly under the section", () => {
    expect(workspaceNavLocation("vendors", items, workspaceSections)?.item?.label).toBe("My team");
    expect(crumbs("vendors")).toEqual(["Home", "Vendors"]);
    // A record is in the section, but without being told which kind it is, no menu page is marked.
    const bare = workspaceNavLocation("discover/123", items, workspaceSections);
    expect(bare?.group.key).toBe("vendors");
    expect(bare?.item).toBeUndefined();
    expect(crumbs("discover/123")).toEqual(["Home", "Vendors", "Venue or vendor"]);
    expect(crumbs("discover/123/book")).toEqual([
      "Home",
      "Vendors",
      "Venue or vendor",
      "Record a booking",
    ]);
    expect(crumbs("discover")).toEqual(["Home", "Vendors", "All saved"]);
    // The import page is not a record (ADR-053).
    expect(crumbs("discover/import")).toEqual(["Home", "Vendors", "Import venues and vendors"]);
    // The bulk links page sits under Invitations & replies, not under a guest record (RF-03D).
    expect(crumbs("guests/invitations/bulk")).toEqual([
      "Home",
      "Guests",
      "Invitations & replies",
      "Prepare invitations",
    ]);
    expect(crumbs("guests/invitations/share")).toEqual([
      "Home",
      "Guests",
      "Invitations & replies",
      "Share by hand",
    ]);
    expect(crumbs("guests/invitations/send")).toEqual([
      "Home",
      "Guests",
      "Invitations & replies",
      "Send invitations",
    ]);
    // A guest's page sits under the Guest list, which is no longer the section's landing (GC-6).
    expect(crumbs("guests/7")).toEqual(["Home", "Guests", "Guest list", "Guest details"]);
    expect(crumbs("discover/compare/9")).toEqual([
      "Home",
      "Vendors",
      "Compare",
      "Comparison details",
    ]);
  });

  it("marks Venues or Vendors for a record that names its kind, never My team (RF-01B)", () => {
    for (const [item, label] of [
      ["discover/venues", "Venues"],
      ["discover/vendors", "Vendors"],
    ] as const) {
      for (const path of ["discover/123", "discover/123/book"]) {
        const found = workspaceNavLocation(path, items, workspaceSections, { item });
        expect(found?.group.key).toBe("vendors");
        expect(found?.item?.label).toBe(label);
      }
    }
    // All saved is a list of both kinds: the section is marked, no single page.
    expect(workspaceNavLocation("discover", items, workspaceSections)?.item).toBeUndefined();
    // The registered page wins over the route's prefix, but only when it is in the member's menu.
    const without = {
      ...items,
      vendors: items.vendors?.filter((i) => i.path !== "discover/venues"),
    };
    const found = workspaceNavLocation("discover/123", without, workspaceSections, {
      item: "discover/venues",
    });
    expect(found?.group.key).toBe("vendors");
    expect(found?.item).toBeUndefined();
  });

  it("keeps the trail's record crumbs and names an event instead of 'Event details'", () => {
    expect(crumbs("plan/events/1")).toEqual(["Home", "Plan", "Events", "Event details"]);
    const labels = { "plan/events/1": "Reception" };
    const named = (path: string) =>
      workspaceCrumbs(path, items, workspaceSections, { labels }).map((crumb) => crumb.label);
    expect(named("plan/events/1")).toEqual(["Home", "Plan", "Events", "Reception"]);
    expect(named("plan/events/1/seating")).toEqual([
      "Home",
      "Plan",
      "Events",
      "Reception",
      "Seating plan",
    ]);
    expect(named("plan/events/1/meals")).toEqual([
      "Home",
      "Plan",
      "Events",
      "Reception",
      "Meal plan",
    ]);
    // Another event's pages keep the generic label.
    expect(named("plan/events/2")).toEqual(["Home", "Plan", "Events", "Event details"]);
    // The links still point at the same routes.
    expect(
      workspaceCrumbs("plan/events/1/seating", items, workspaceSections, { labels }).map(
        (crumb) => crumb.path,
      ),
    ).toEqual(["", "plan", "plan/events", "plan/events/1", "plan/events/1/seating"]);
  });

  it("names the master agenda apart from an event's timeline", () => {
    expect(crumbs("plan/day-of/agenda")).toEqual(["Home", "Plan", "Wedding day", "Master agenda"]);
    expect(crumbs("plan/day-of/1")).toEqual(["Home", "Plan", "Wedding day", "Event timeline"]);
  });

  it("files mood boards under Plan", () => {
    expect(groupOf("design")).toBe("plan");
    expect(crumbs("design/123")).toEqual(["Home", "Plan", "Mood boards", "Mood board"]);
  });

  it("names the side-by-side pages under their list", () => {
    expect(crumbs("discover/venues/compare")).toEqual([
      "Home",
      "Vendors",
      "Venues",
      "Side by side",
    ]);
    expect(crumbs("discover/vendors/compare")).toEqual([
      "Home",
      "Vendors",
      "Vendors",
      "Side by side",
    ]);
  });

  it("opens Plan on the Checklist and Guests on its Dashboard, keeping the overview URLs", () => {
    const sections = sectionsFor(items);
    const href = (key: string) => sections.find((section) => section.key === key)?.segment;
    expect(sections.map(({ key }) => key)).toEqual(workspaceSections.map(({ key }) => key));
    expect([href("vendors"), href("plan"), href("guests"), href("money"), href("share")]).toEqual([
      "vendors",
      "plan",
      "guests/overview",
      "money",
      "share",
    ]);
    expect(workspaceNavLocation("plan", items, sections)?.item?.label).toBe("Checklist");
    expect(crumbs("plan")).toEqual(["Home", "Plan"]);
    // Plan's overview is still its landing with no tool marked; Guests' is its Dashboard (GC-6).
    expect(workspaceNavLocation("plan/overview", items, sections)).toEqual({
      group: expect.objectContaining({ key: "plan" }),
    });
    expect(workspaceNavLocation("guests/overview", items, sections)?.item?.label).toBe("Dashboard");
    expect(crumbs("plan/overview")).toEqual(["Home", "Plan", "Overview"]);
    expect(crumbs("guests/overview")).toEqual(["Home", "Guests"]);
    // The Guest list and Invitations & replies are the Dashboard's siblings, not nested.
    expect(workspaceNavLocation("guests", items, sections)?.item?.label).toBe("Guest list");
    expect(crumbs("guests")).toEqual(["Home", "Guests", "Guest list"]);
    expect(crumbs("guests/invitations")).toEqual(["Home", "Guests", "Invitations & replies"]);
    expect(crumbs("guests/import")).toEqual(["Home", "Guests", "Guest list", "Import guests"]);
    expect(crumbs("guests/abc")).toEqual(["Home", "Guests", "Guest list", "Guest details"]);
    expect(groupOf("guests/invitations")).toBe("guests");
    expect(crumbs("seating")).toEqual(["Home", "Guests", "Seating"]);
  });

  it("opens a section on the first page a member may open, then on its overview", () => {
    // A viewer: no Guest list (private contact details), Meals left; a lodging-free Plan.
    // Guests' Dashboard stays: every member may read it, as counts only (GC-6).
    const viewer = {
      ...items,
      guests: [
        { path: "guests/overview", label: "Dashboard" },
        { path: "plan/meals", label: "Meals" },
      ],
      plan: items.plan.filter(({ path }) => path !== "plan"),
    };
    const sections = sectionsFor(viewer);
    const guests = sections.find(({ key }) => key === "guests");
    expect(guests?.segment).toBe("guests/overview");
    expect(sections.find(({ key }) => key === "plan")?.segment).toBe("plan/events");
    expect(workspaceNavLocation("plan/meals", viewer, sections)).toMatchObject({
      group: expect.objectContaining({ key: "guests" }),
      item: expect.objectContaining({ label: "Meals" }),
    });
    // The Guest list URL still belongs to Guests for a member sent there directly.
    expect(workspaceCrumbs("guests/overview", viewer, sections).map((c) => c.label)).toEqual([
      "Home",
      "Guests",
    ]);
    expect(workspaceNavLocation("guests", viewer, sections)?.group.key).toBe("guests");
    expect(workspaceCrumbs("guests", viewer, sections).map((c) => c.label)).toEqual([
      "Home",
      "Guests",
      "Guest list",
    ]);
    const none = sectionsFor({ ...items, guests: [], share: [] });
    expect(none.find(({ key }) => key === "guests")?.segment).toBe("guests/overview");
    // Sections that open on an overview keep it even with no tools listed.
    expect(none.find(({ key }) => key === "share")?.segment).toBe("share");
    expect(sectionsFor(items, workspaceSections)).toEqual(sectionsFor(items));
  });

  it("keeps Shared with you under Home and wedding details under Settings", () => {
    expect(groupOf("shared")).toBe("home");
    expect(groupOf("settings/event")).toBe("settings");
    expect(crumbs("settings/members")).toEqual(["Home", "Settings", "People & access"]);
  });
});
