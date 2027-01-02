import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { pick, openSections } from "./pick";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
} from "../integration/helpers";

// Drives the real app against the real local Supabase stack (see membership.spec.ts).
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for navigation specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";

async function ownerWithWorkspace(label: string) {
  const email = `${label}-${randomUUID()}@example.test`;
  const { data, error } = await adminClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error("createUser failed");
  const client = anonClient();
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  const user = { id: data.user.id, email, client };
  const wedding = await createWedding(user, { name: "Nav, Test" });
  return { email, wedding, user };
}

async function addEvent(
  { user, wedding }: { user: { client: ReturnType<typeof anonClient> }; wedding: string },
  name: string,
  kind: string,
  localDate: string,
) {
  const { data, error } = await user.client.rpc("create_event", {
    p_wedding: wedding,
    p_event: { name, kind, localDate },
  });
  if (error) throw new Error(error.message);
  return data as string;
}

/** The mobile section chooser's visible label, such as "Plan pages: Checklist". */
const chooser = (page: Page) => page.locator("main summary").filter({ hasText: / pages/ });

async function signIn(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByLabel(/^Email/).fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

test("the mobile bar opens Home and four sections at useful work, and Share is in the account menu", async ({
  page,
}) => {
  const { email, wedding } = await ownerWithWorkspace("nav");
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, email);
  await page.goto(`/app/${wedding}`);

  const nav = page.getByRole("navigation", { name: "Workspace" });
  // Destination map (docs/04-UX-FLOWS.md): My team, Checklist, the Guests dashboard (GC-6), then
  // the overviews. Plan and Guests before Vendors: the guest list comes before venues (ADR-074).
  const phases = [
    ["Plan", "plan", "Checklist"],
    ["Guests", "guests/overview", "Dashboard"],
    ["Vendors", "vendors", "My team"],
    ["Money", "money", "Money"],
  ] as const;
  // Home first (RF-06A); Share and Settings moved into the account menu.
  await expect(nav.getByRole("link")).toHaveText(["Home", ...phases.map(([label]) => label)]);
  await expect(nav.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  for (const [label, path, heading] of phases) {
    const phase = nav.getByRole("link", { name: label, exact: true });
    await expect(phase).toHaveAttribute("href", `/app/${wedding}/${path}`);
    await phase.click();
    await expect(page).toHaveURL(`/app/${wedding}/${path}`);
    await expect(phase).toHaveAttribute("aria-current", "page");
    await expect(nav.locator("[aria-current]")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
  }
  await page.getByRole("banner").getByRole("button", { name: "Account menu" }).click();
  await page
    .getByRole("dialog", { name: "Account" })
    .getByRole("link", { name: "Share", exact: true })
    .click();
  await expect(page).toHaveURL(`/app/${wedding}/share`);
  await expect(page.getByRole("heading", { name: "Coordinator handoffs" })).toBeVisible();
  await expect(nav.locator("[aria-current]")).toHaveCount(0);
  await nav.getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(`/app/${wedding}`);
});

test("section pages reflow at five widths and pass axe on mobile and desktop", async ({
  page,
}, info) => {
  const { email, wedding } = await ownerWithWorkspace("nav-a11y");
  await signIn(page, email);
  for (const width of [320, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of [
      "vendors",
      "plan",
      "plan/overview",
      "guests",
      "guests/overview",
      "money",
      "share",
    ]) {
      await page.goto(`/app/${wedding}/${path}`);
      if (width === 320 || width === 1280) {
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(results.violations, path).toEqual([]);
      }
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, path).toBeLessThanOrEqual(0);
      if (path === "plan" || (path === "money" && (width === 320 || width === 1280))) {
        await page.screenshot({ path: info.outputPath(`${path.replace("/", "-")}-${width}.png`) });
      }
    }
  }
});

test("landing offers sign-up and sign-in and no longer says accounts are closed", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText(/accounts aren't open/i)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Create account" })).toHaveAttribute(
    "href",
    "/sign-up",
  );
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in");
});

test("the rail and mobile section menu show ordered subpages with breadcrumbs", async ({
  page,
}) => {
  const { email, wedding } = await ownerWithWorkspace("nav-sections");
  await signIn(page, email);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/app/${wedding}`);
  const rail = page.getByRole("navigation", { name: "Workspace" });
  const toggle = rail.getByRole("button", { name: "Vendors pages" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(await rail.getByRole("link").allTextContents()).toEqual([
    "Home",
    "Plan",
    "Guests",
    "Vendors",
    "My team",
    "Venues",
    "Vendors",
    "Compare",
    "Mood boards",
    "Money",
    "Share",
    "Settings",
  ]);
  // Home and Share are plain links (ADR-080): nothing to expand.
  for (const name of ["Home pages", "Share pages"])
    await expect(rail.getByRole("button", { name })).toHaveCount(0);
  await rail.getByRole("link", { name: "Venues", exact: true }).click();
  await expect(rail.getByRole("link", { name: "Venues", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // On desktop the sidebar is the one control for this level: no tab row and no breadcrumb
  // (RF-06B).
  const tabs = page.getByRole("navigation", { name: "Vendors", exact: true });
  await expect(tabs).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);

  for (const [old, now] of [
    ["prospect", "vendors"],
    ["prepare", "vendors"],
    ["prepare?weights=1", "settings/planning-preferences?weights=1"],
    ["vendors?weights=1", "settings/planning-preferences?weights=1"],
    ["promote", "guests/overview"],
    ["package", "share"],
    ["pay", "money"],
  ]) {
    await page.goto(`/app/${wedding}/${old}`);
    await expect(page).toHaveURL(`/app/${wedding}/${now}`);
  }
  await page.goto(`/app/${wedding}/more`);
  await expect(page).toHaveURL(`/app/${wedding}`);
  await page.goto(`/app/${wedding}/discover/venues`);
  await page.setViewportSize({ width: 390, height: 844 });
  // On a phone the tab row is the only control for this level.
  await expect(tabs.getByRole("link", { name: "Venues" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator("summary").filter({ hasText: "Vendors pages" })).toHaveCount(0);
  await tabs.getByRole("link", { name: "Vendors", exact: true }).click();
  await expect(page).toHaveURL(`/app/${wedding}/discover/vendors`);
  await expect(tabs.getByRole("link", { name: "Vendors", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
});

test("Planning preferences save in Settings and saved venues explain fit using them", async ({
  page,
}) => {
  const { email, wedding } = await ownerWithWorkspace("planning-preferences");
  await signIn(page, email);
  // ADR-048 made /vendors My team; the preferences and their summary live in Settings (ADR-044).
  await page.goto(`/app/${wedding}/settings`);
  await page
    .getByRole("list", { name: "Settings tools" })
    .getByRole("link", { name: /Planning preferences/ })
    .click();
  await expect(page).toHaveURL(`/app/${wedding}/settings/planning-preferences`);
  await expect(page.getByRole("heading", { level: 1, name: "Planning preferences" })).toBeVisible();
  const form = page.getByRole("form", { name: "Planning preferences form" });
  await form.getByLabel("Preferred regions").fill("Sonoma\nSanta Barbara");
  await expect(form.getByLabel("Style and atmosphere")).toHaveCount(0);
  await expect(form.getByLabel("Venue and vendor requirements")).toHaveCount(0);
  await form.getByLabel("Priorities and non-negotiables").fill("Garden dinner");
  await form.getByLabel("Maximum travel time").fill("900");
  await form.getByRole("button", { name: "Save preferences" }).click();
  await expect(form.getByText("Enter a whole number from 1 to 720.")).toBeVisible();
  await form.getByLabel("Maximum travel time").fill("90");
  await form.getByRole("button", { name: "Save preferences" }).click();
  await expect(form.getByText("Planning preferences saved.")).toBeVisible();
  await page.reload();
  await expect(form.getByLabel("Priorities and non-negotiables")).toHaveValue("Garden dinner");
  await expect(form.getByLabel("Maximum travel time")).toHaveValue("90");

  await page.goto(`/app/${wedding}/discover/venues`);
  await page.getByRole("button", { name: "Add a venue" }).click();
  await openSections(page.getByRole("dialog"));
  const venue = page.getByRole("dialog", { name: "Add a venue" });
  await venue.getByLabel(/^Name/).fill("Garden venue");
  await venue.getByLabel(/^City or town/).fill("Sonoma");
  await pick(venue, "Country", "United States");
  await pick(venue, "State", "California");
  await venue.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/discover\/[0-9a-f-]{36}$/);
  await page.goto(`/app/${wedding}/discover/venues`);
  // The region matches; the airport limit is set but this venue has no travel time yet.
  await expect(page.getByText("Meets 1 of 2 checks · 1 unknown")).toBeVisible();
  await page.getByText("Meets 1 of 2 checks · 1 unknown").click();
  await expect(
    page.getByText("Saved location or region includes a preferred region"),
  ).toBeVisible();
  await expect(page.getByText("No airport travel time entered")).toBeVisible();
});

test("documents has no standalone page or navigation entry", async ({ page }) => {
  const { email, wedding } = await ownerWithWorkspace("nav-documents");
  await signIn(page, email);
  for (const path of ["plan", "plan/overview", "money", "share"]) {
    await page.goto(`/app/${wedding}/${path}`);
    await expect(page.getByRole("link", { name: "Documents", exact: true })).toHaveCount(0);
  }
  const response = await page.goto(`/app/${wedding}/plan/documents`);
  expect(response?.status()).toBe(404);
});

test("checklist is in Plan, guest tools in Guests, and wedding details in Settings", async ({
  page,
}) => {
  const { email, wedding } = await ownerWithWorkspace("nav-settings");
  await signIn(page, email);
  const base = `/app/${wedding}`;
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${base}/plan/overview`);
    const tools = page.getByRole("list", { name: "Plan tools" });
    await expect(tools.getByRole("link", { name: /Checklist/ })).toBeVisible();
    await expect(tools.getByRole("link", { name: /Wedding details/ })).toHaveCount(0);
    await page.goto(`${base}/guests/overview`);
    // The Dashboard is a tab with stats only; its tools are in the menu, not cards (ADR-077, GC-7).
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await expect(page.getByRole("list", { name: "Guests tools" })).toHaveCount(0);
    const guestTabs = page.getByRole("navigation", { name: "Guests", exact: true });
    if (width < 1024) {
      await expect(guestTabs.getByRole("link")).toHaveText([
        "Dashboard",
        "Guest list",
        "Invitations & replies",
      ]);
      await expect(guestTabs.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
        "aria-current",
        "page",
      );
    } else {
      // Under 1024px only, like the Vendors row: the sidebar lists the same pages (ADR-080).
      await expect(guestTabs).toBeHidden();
      await expect(
        page
          .getByRole("navigation", { name: "Workspace" })
          .getByRole("link", { name: "Dashboard", exact: true }),
      ).toHaveAttribute("aria-current", "page");
    }
    if (width < 1024) {
      await page.getByRole("banner").getByRole("button", { name: "Account menu" }).click();
      await page
        .getByRole("dialog", { name: "Account" })
        .getByRole("link", { name: "Settings" })
        .click();
    } else {
      await page
        .getByRole("navigation", { name: "Workspace" })
        .getByRole("link", { name: "Settings", exact: true })
        .click();
    }
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    const settings = page.getByRole("list", { name: "Settings tools" });
    await expect(settings.getByRole("link", { name: /Wedding details/ })).toBeVisible();
    await settings.getByRole("link", { name: /People & access/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "People and access" })).toBeVisible();
    await page.goto(`${base}/plan`);
    if (width < 1024) {
      await expect(page.locator("summary").filter({ hasText: "Plan pages" })).toHaveText(
        "Plan pages: Checklist",
      );
    } else {
      // The sidebar owns the section's pages on desktop; no trail at section level (RF-06B).
      await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
    }
  }
});

test.describe("RD-02A: each section opens at useful work", () => {
  test("Plan opens on the Checklist with the next event and calendar; overviews and direct links keep a way up", async ({
    page,
  }) => {
    const owner = await ownerWithWorkspace("nav-entry");
    const reception = await addEvent(owner, "Reception", "reception", "2030-06-12");
    await addEvent(owner, "Engagement party", "other", "2020-01-01");
    await signIn(page, owner.email);
    const base = `/app/${owner.wedding}`;
    const rail = page.getByRole("navigation", { name: "Workspace" });
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });

    // Desktop: the sidebar owns the sections; the breadcrumb names the place.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(base);
    await expect(rail.getByRole("link", { name: "Plan", exact: true })).toHaveAttribute(
      "href",
      `${base}/plan`,
    );
    await expect(rail.getByRole("link", { name: "Guests", exact: true })).toHaveAttribute(
      "href",
      `${base}/guests/overview`,
    );
    await rail.getByRole("link", { name: "Plan", exact: true }).click();
    await expect(page).toHaveURL(`${base}/plan`);
    await expect(page.getByRole("heading", { level: 1, name: "Checklist" })).toBeVisible();
    await expect(rail.getByRole("link", { name: "Plan", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(rail.getByRole("link", { name: "Checklist" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // The sidebar owns a section's pages on desktop: no trail at section level (RF-06B).
    await expect(crumbs).toHaveCount(0);
    const events = page.getByTestId("checklist-events");
    await expect(events).toContainText("Next event:");
    await expect(events.getByRole("link", { name: "Reception" })).toHaveAttribute(
      "href",
      `${base}/plan/events/${reception}`,
    );
    await expect(events).not.toContainText("Engagement party");
    await expect(events.getByRole("link", { name: "All events" })).toHaveAttribute(
      "href",
      `${base}/plan/events`,
    );
    // The calendar is a page command (RD-03C), next to Review checklist dates.
    await page.getByRole("button", { name: "Checklist actions" }).click();
    const pageMenu = page.getByRole("menu", { name: "Actions for Checklist" });
    await expect(pageMenu.getByRole("menuitem")).toHaveText([
      "Download calendar (.ics)",
      "Review checklist dates",
    ]);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      pageMenu.getByRole("menuitem", { name: "Download calendar (.ics)" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("wedding-calendar.ics");

    await events.getByRole("link", { name: "Reception" }).click();
    await expect(page).toHaveURL(`${base}/plan/events/${reception}`);
    await expect(crumbs.getByRole("listitem")).toHaveText(["Home", "Plan", "Events", "Reception"]);
    await expect(crumbs.getByRole("link", { name: "Back to Events" })).toBeHidden();

    // The overviews keep their URLs, tools and calendar, under a link back to the section.
    // Plan's overview is a page beside its landing; Guests' is its landing, the Dashboard tab with
    // no tool cards (GC-6, GC-7).
    for (const [path, section, heading, tools, current] of [
      ["plan/overview", "Plan", "Plan", "Plan tools", "location"],
      ["guests/overview", "Guests", "Dashboard", null, "page"],
    ] as const) {
      await page.goto(`${base}/${path}`);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      if (tools) await expect(page.getByRole("list", { name: tools })).toBeVisible();
      // An overview is a section-level page: the sidebar is the one control (RF-06B).
      await expect(crumbs).toHaveCount(0);
      await expect(rail.getByRole("link", { name: section, exact: true })).toHaveAttribute(
        "aria-current",
        current,
      );
    }
    await expect(rail.getByRole("link", { name: "Dashboard", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // Every Guests page is in view in the sidebar, with no inner scroll hiding the last ones.
    for (const name of ["Guest website", "Seating", "Meals"]) {
      await expect(rail.getByRole("link", { name, exact: true })).toBeInViewport();
    }
    await page.goto(`${base}/plan/overview`);
    await expect(page.getByRole("link", { name: "Download calendar (.ics)" })).toBeVisible();

    // Phone, opened from a direct link: a short parent link, no full breadcrumb or chooser.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/plan/events/${reception}`);
    const up = crumbs.getByRole("link", { name: "Back to Events" });
    await expect(up).toBeVisible();
    await expect(up).toHaveAttribute("href", `${base}/plan/events`);
    expect((await up.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await expect(crumbs.getByRole("list")).toBeHidden();
    await expect(chooser(page)).toHaveCount(0);
    await up.click();
    await expect(page).toHaveURL(`${base}/plan/events`);
    // A section page: the labeled chooser is the only control for this level.
    await expect(chooser(page)).toHaveText("Plan pages: Events");
    await expect(crumbs).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(`${base}/plan/events/${reception}`);
    await expect(page.getByRole("heading", { level: 1, name: "Reception" })).toBeVisible();

    const bar = page.getByRole("navigation", { name: "Workspace" });
    // Guests opens on its Dashboard, with the Guests tabs instead of the chooser (GC-6).
    await bar.getByRole("link", { name: "Guests", exact: true }).click();
    await expect(page).toHaveURL(`${base}/guests/overview`);
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await expect(chooser(page)).toHaveCount(0);
    const guestTabs = page.getByRole("navigation", { name: "Guests", exact: true });
    await expect(guestTabs.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await guestTabs.getByRole("link", { name: "Guest list" }).click();
    await expect(page).toHaveURL(`${base}/guests`);
    await expect(page.getByRole("heading", { level: 1, name: "Guest list" })).toBeVisible();
    await expect(guestTabs.getByRole("link", { name: "Guest list" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(chooser(page)).toHaveCount(0);
    await expect(bar.getByRole("link", { name: "Guests", exact: true })).toHaveAttribute(
      "aria-current",
      "location",
    );
    // A tool keeps the chooser, which lists every Guests page.
    await page.goto(`${base}/seating`);
    await expect(chooser(page)).toHaveText("Guests pages: Seating");
    await chooser(page).click();
    const pages = page.getByRole("navigation", { name: "Guests pages" });
    // Meals before Seating, and Lodging (on in this suite) is a Guests tool (ADR-080).
    await expect(pages.getByRole("link")).toHaveText([
      "Dashboard",
      "Guest list",
      "Invitations & replies",
      "Guest website",
      "Meals",
      "Seating",
      "Lodging",
    ]);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 });
      for (const path of [`plan/events/${reception}`, "plan", "guests", "guests/overview"]) {
        await page.goto(`${base}/${path}`);
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(results.violations, `${path} at ${width}`).toEqual([]);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${path} at ${width}`).toBeLessThanOrEqual(0);
      }
    }
  });

  test("a viewer's Guests opens on the Dashboard, and the Guest list URL explains why", async ({
    page,
  }) => {
    const owner = await ownerWithWorkspace("nav-viewer-owner");
    const viewer = await ownerWithWorkspace("nav-viewer");
    await withSuperuser((db) =>
      db.query(
        "insert into public.memberships (wedding_id, user_id, role) values ($1, $2, 'viewer')",
        [owner.wedding, viewer.user.id],
      ),
    );
    await signIn(page, viewer.email);
    const base = `/app/${owner.wedding}`;

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(base);
    const rail = page.getByRole("navigation", { name: "Workspace" });
    // Every member may read the Dashboard, as counts only (GC-6).
    await expect(rail.getByRole("link", { name: "Guests", exact: true })).toHaveAttribute(
      "href",
      `${base}/guests/overview`,
    );
    // Lodging, Guest emails and the guest tools are on in this suite but not for a viewer.
    await rail.getByRole("button", { name: "Guests pages" }).click();
    const guestPages = rail.locator("li", {
      has: page.getByRole("button", { name: "Guests pages" }),
    });
    await expect(guestPages.getByRole("list").getByRole("link")).toHaveText(["Dashboard", "Meals"]);
    await rail.getByRole("button", { name: "Plan pages" }).click();
    const planPages = rail.locator("li", { has: page.getByRole("button", { name: "Plan pages" }) });
    // Mood boards are in Vendors now (ADR-080).
    await expect(planPages.getByRole("list").getByRole("link")).toHaveText([
      "Checklist",
      "Events",
      "Wedding day",
    ]);

    await page.setViewportSize({ width: 390, height: 844 });
    const bar = page.getByRole("navigation", { name: "Workspace" });
    await bar.getByRole("link", { name: "Guests", exact: true }).click();
    await expect(page).toHaveURL(`${base}/guests/overview`);
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await expect(bar.getByRole("link", { name: "Guests", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // No Guests tabs without the Guest list: the chooser is the way to Meals.
    await expect(page.getByRole("navigation", { name: "Guests", exact: true })).toHaveCount(0);
    await expect(chooser(page)).toHaveText("Guests pages: Dashboard");

    await bar.getByRole("link", { name: "Plan", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Checklist" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add a task" })).toHaveCount(0);
    // The calendar route refuses non-exporters, so the Checklist doesn't offer it.
    await expect(page.getByRole("link", { name: /Download calendar/ })).toHaveCount(0);
    // On a phone the page menu is a sheet: no calendar for a non-exporter.
    await page.getByRole("button", { name: "Checklist actions" }).click();
    const sheet = page.getByRole("dialog", { name: "Checklist" });
    await expect(sheet.getByRole("link")).toHaveText(["Review checklist dates"]);
    await sheet.getByRole("button", { name: "Close" }).click();

    await page.goto(`${base}/guests`);
    await expect(page.getByText(/limited to the workspace owner and partner/)).toBeVisible();
    await expect(bar.getByRole("link", { name: "Guests", exact: true })).toHaveAttribute(
      "aria-current",
      "location",
    );
    await expect(
      page
        .getByRole("navigation", { name: "Breadcrumb" })
        .getByRole("link", { name: "Back to Guests" }),
    ).toHaveAttribute("href", `${base}/guests/overview`);
  });

  test("switching weddings keeps each section's entry inside the chosen wedding", async ({
    page,
  }) => {
    const owner = await ownerWithWorkspace("nav-switch");
    const second = await createWedding(owner.user, { name: "Second wedding" });
    await addEvent(owner, "First reception", "reception", "2030-06-12");
    await signIn(page, owner.email);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/app/${owner.wedding}/plan`);
    await expect(page.getByTestId("checklist-events")).toContainText("First reception");

    await page.getByRole("banner").getByRole("button", { name: "Account menu" }).click();
    await page
      .getByRole("dialog", { name: "Account" })
      .getByRole("link", { name: "All workspaces" })
      .click();
    await page
      .getByRole("listitem")
      .filter({ hasText: "Second wedding" })
      .getByRole("link", { name: "Open" })
      .click();
    await expect(page).toHaveURL(`/app/${second}`);
    const bar = page.getByRole("navigation", { name: "Workspace" });
    for (const [label, path] of [
      ["Home", ""],
      ["Plan", "plan"],
      ["Guests", "guests/overview"],
      ["Vendors", "vendors"],
      ["Money", "money"],
    ] as const) {
      await expect(bar.getByRole("link", { name: label, exact: true })).toHaveAttribute(
        "href",
        path ? `/app/${second}/${path}` : `/app/${second}`,
      );
    }
    await bar.getByRole("link", { name: "Plan", exact: true }).click();
    await expect(page).toHaveURL(`/app/${second}/plan`);
    await expect(page.getByRole("heading", { level: 1, name: "Checklist" })).toBeVisible();
    await expect(page.getByText("First reception")).toHaveCount(0);
  });
});

test.describe("ADR-080: navigation order and the way back", () => {
  test("an event opened from Seating, Meals or Invitations keeps that page marked and returns to it", async ({
    page,
  }) => {
    const owner = await ownerWithWorkspace("nav-origin");
    const reception = await addEvent(owner, "Reception", "reception", "2030-06-12");
    await signIn(page, owner.email);
    const base = `/app/${owner.wedding}`;
    const rail = page.getByRole("navigation", { name: "Workspace" });
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    const marked = () => rail.locator("[aria-current]").allTextContents();

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${base}/seating`);
    await page
      .getByRole("link", { name: /Start a seating chart/ })
      .first()
      .click();
    await expect(page).toHaveURL(`${base}/plan/events/${reception}/seating?back=seating`);
    await expect(page.getByRole("heading", { level: 1, name: "Reception" })).toBeVisible();
    // Guests › Seating stays marked, not Plan › Events; the trail starts from Seating.
    expect(await marked()).toEqual(["Guests", "Seating"]);
    await expect(rail.getByRole("link", { name: "Seating", exact: true })).toHaveAttribute(
      "aria-current",
      "location",
    );
    await expect(crumbs.getByRole("listitem")).toHaveText([
      "Home",
      "Seating",
      "Reception",
      "Seating plan",
    ]);
    // The event's tabs carry it.
    await page
      .getByRole("navigation", { name: "Reception sections" })
      .getByRole("link", { name: "Agenda" })
      .click();
    await expect(page).toHaveURL(`${base}/plan/events/${reception}/agenda?back=seating`);
    expect(await marked()).toEqual(["Guests", "Seating"]);
    await expect(crumbs.getByRole("listitem")).toHaveText([
      "Home",
      "Seating",
      "Reception",
      "Agenda",
    ]);

    // Without it, the event is in Plan › Events as before.
    await page.goto(`${base}/plan/events/${reception}/seating`);
    expect(await marked()).toEqual(["Plan", "Events"]);
    await expect(crumbs.getByRole("listitem")).toHaveText([
      "Home",
      "Plan",
      "Events",
      "Reception",
      "Seating plan",
    ]);
    // An origin the member's menu doesn't list, or an unknown one, changes nothing.
    await page.goto(`${base}/plan/events/${reception}?back=elsewhere`);
    expect(await marked()).toEqual(["Plan", "Events"]);

    // Meals: the same, with Money's Budget the same way (unit-tested in return-path).
    await page.goto(`${base}/plan/meals`);
    await page
      .getByRole("link", { name: /Set up meals/ })
      .first()
      .click();
    await expect(page).toHaveURL(`${base}/plan/events/${reception}/meals?back=meals`);
    expect(await marked()).toEqual(["Guests", "Meals"]);

    // Phone: the short link goes back to the origin, and the bar marks Guests.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/plan/events/${reception}/seating?back=seating`);
    const up = crumbs.getByRole("link", { name: "Back to Seating" });
    await expect(up).toHaveAttribute("href", `${base}/seating`);
    const bar = page.getByRole("navigation", { name: "Workspace" });
    await expect(bar.getByRole("link", { name: "Guests", exact: true })).toHaveAttribute(
      "aria-current",
      "location",
    );
    await expect(bar.locator("[aria-current]")).toHaveCount(1);
    await up.click();
    await expect(page).toHaveURL(`${base}/seating`);

    // Invitations & replies: back to the same event's tab.
    await page.goto(`${base}/guests/invitations`);
    await page
      .getByRole("link", { name: /Open the event page/ })
      .first()
      .click();
    await expect(page).toHaveURL(/back=invitations/);
    await expect(
      crumbs.getByRole("link", { name: "Back to Invitations & replies" }),
    ).toHaveAttribute("href", `${base}/guests/invitations?tab=event-${reception}`);
  });

  test("Money marks its overview without repeating the menu; Share and Home's pages sit under a trail", async ({
    page,
  }) => {
    const owner = await ownerWithWorkspace("nav-flat");
    await signIn(page, owner.email);
    const base = `/app/${owner.wedding}`;
    const rail = page.getByRole("navigation", { name: "Workspace" });
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto(`${base}/money`);
    await expect(page.getByRole("heading", { level: 1, name: "Money" })).toBeVisible();
    await expect(rail.getByRole("link", { name: "Overview", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("list", { name: "Money tools" })).toHaveCount(0);
    await expect(crumbs).toHaveCount(0);

    await page.goto(`${base}/share`);
    await expect(page.getByRole("list", { name: "Share tools" })).toHaveCount(0);
    await expect(rail.getByRole("link", { name: "Share", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // Packages is below Share now: it has a trail and keeps Share marked.
    await page.goto(`${base}/plan/packages`);
    await expect(crumbs.getByRole("listitem")).toHaveText(["Home", "Share", "Packages"]);
    await expect(rail.getByRole("link", { name: "Share", exact: true })).toHaveAttribute(
      "aria-current",
      "location",
    );
    await page.goto(`${base}/plan/attention`);
    await expect(crumbs.getByRole("listitem")).toHaveText(["Home", "Needs attention"]);
    await expect(rail.getByRole("link", { name: "Home", exact: true })).toHaveAttribute(
      "aria-current",
      "location",
    );

    // Phone: Money's chooser lists its overview first; Share's pages have a link up.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/money`);
    await expect(chooser(page)).toHaveText("Money pages: Overview");
    await chooser(page).click();
    await expect(
      page.getByRole("navigation", { name: "Money pages" }).getByRole("link"),
    ).toHaveText(["Overview", "Budget", "Bookings & payments"]);
    await page.goto(`${base}/plan/packages`);
    await expect(crumbs.getByRole("link", { name: "Back to Share" })).toHaveAttribute(
      "href",
      `${base}/share`,
    );
    await page.goto(`${base}/share`);
    await expect(chooser(page)).toHaveCount(0);
  });
});
