import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// RF-01B (record highlight and trail), RF-06A (phone bar, masthead, account menu) and RF-06B (one
// desktop control per level). Drives the real app against the local Supabase stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for shell navigation specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";

async function appUser(label: string): Promise<TestUser> {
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
  return { id: data.user.id, email, client };
}

async function signIn(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByLabel(/^Email/).fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

async function addCandidate(
  owner: TestUser,
  wedding: string,
  kind: "venue" | "vendor",
  name: string,
): Promise<string> {
  const { data, error } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: kind,
    p_category: kind === "venue" ? "venue" : "florist",
    p_name: name,
  });
  if (error) throw new Error(error.message);
  return data as string;
}

async function addEvent(owner: TestUser, wedding: string, name: string): Promise<string> {
  const { data, error } = await owner.client.rpc("create_event", {
    p_wedding: wedding,
    p_event: { name, kind: "reception", localDate: "2030-06-12" },
  });
  if (error) throw new Error(error.message);
  return data as string;
}

const workspaceNav = (page: Page) =>
  page.getByRole("navigation", { name: "Workspace" }).filter({ visible: true });

test.describe("RF-01B record pages mark the right menu page and name the record", () => {
  test("a venue marks Venues and a vendor marks Vendors, never My team", async ({ page }) => {
    const owner = await appUser("shell-record");
    const wedding = await createWedding(owner, { name: "Record" });
    const venue = await addCandidate(owner, wedding, "venue", "Garden House");
    const vendor = await addCandidate(owner, wedding, "vendor", "Petal Co");
    await signIn(page, owner.email);
    const base = `/app/${wedding}`;

    await page.setViewportSize({ width: 1280, height: 900 });
    for (const [id, current, other] of [
      [venue, "Venues", "Vendors"],
      [vendor, "Vendors", "Venues"],
    ] as const) {
      await page.goto(`${base}/discover/${id}`);
      const rail = workspaceNav(page);
      const page_ = rail.getByRole("link", { name: current, exact: true });
      // The sidebar's own "Vendors" section link has the same name as the Vendors page.
      const marked = rail.locator("ul ul [aria-current]");
      await expect(marked).toHaveCount(1);
      await expect(marked).toHaveText(current);
      await expect(page_.first()).toBeVisible();
      await expect(
        rail.locator("ul ul").getByRole("link", { name: "My team" }),
      ).not.toHaveAttribute("aria-current", /.+/);
      await expect(
        rail.locator("ul ul").getByRole("link", { name: other, exact: true }),
      ).not.toHaveAttribute("aria-current", /.+/);
      await expect(
        rail.getByRole("link", { name: "Vendors", exact: true }).first(),
      ).toHaveAttribute("aria-current", "location");
      // Recording a booking is still a page of the record.
      await page.goto(`${base}/discover/${id}/book`);
      await expect(rail.locator("ul ul [aria-current]")).toHaveText(current);
    }

    // The trail names the record and keeps the way back to the list.
    await page.goto(`${base}/discover/${venue}`);
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    await expect(crumbs.getByRole("listitem")).toHaveText([
      "Home",
      "Vendors",
      "Venues",
      "Garden House",
    ]);
  });

  test("the phone bar keeps Vendors current on a record, and a viewer sees the same", async ({
    page,
  }) => {
    const owner = await appUser("shell-record-owner");
    const wedding = await createWedding(owner, { name: "Record phone" });
    const venue = await addCandidate(owner, wedding, "venue", "Garden House");
    const viewer = await appUser("shell-record-viewer");
    await withSuperuser((db) =>
      db.query(
        "insert into public.memberships (wedding_id, user_id, role) values ($1, $2, 'viewer')",
        [wedding, viewer.id],
      ),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    for (const who of [owner, viewer]) {
      await signIn(page, who.email);
      await page.goto(`/app/${wedding}/discover/${venue}`);
      const bar = workspaceNav(page);
      await expect(page.getByRole("heading", { level: 1, name: "Garden House" })).toBeVisible();
      await expect(bar.getByRole("link", { name: "Vendors", exact: true })).toHaveAttribute(
        "aria-current",
        "location",
      );
      await expect(bar.locator("[aria-current]")).toHaveCount(1);
      await page.context().clearCookies();
    }
  });

  test("an event's pages name the event in the trail", async ({ page }) => {
    const owner = await appUser("shell-event");
    const wedding = await createWedding(owner, { name: "Event trail" });
    const reception = await addEvent(owner, wedding, "Welcome Reception");
    await signIn(page, owner.email);
    await page.setViewportSize({ width: 1280, height: 900 });
    const base = `/app/${wedding}/plan/events/${reception}`;
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    await page.goto(base);
    await expect(crumbs.getByRole("listitem")).toHaveText([
      "Home",
      "Plan",
      "Events",
      "Welcome Reception",
    ]);
    await page.goto(`${base}/seating`);
    await expect(crumbs.getByRole("listitem")).toHaveText([
      "Home",
      "Plan",
      "Events",
      "Welcome Reception",
      "Seating plan",
    ]);
    // The event's own crumb is the way back to the event.
    await expect(crumbs.getByRole("link", { name: "Welcome Reception" })).toHaveAttribute(
      "href",
      base,
    );
    await page.goto(`${base}/meals`);
    await expect(crumbs.getByRole("listitem")).toHaveText([
      "Home",
      "Plan",
      "Events",
      "Welcome Reception",
      "Meal plan",
    ]);
    // Leaving the event drops the name: the next event page reads from its own registration.
    await page.goto(`/app/${wedding}/plan/events`);
    await expect(crumbs).toHaveCount(0);
  });
});

test.describe("RF-06A phone bar, masthead and account menu", () => {
  test("the bar holds Home, Plan, Guests, Vendors and Money; the masthead holds the name, Search, Quick add and the avatar", async ({
    page,
  }) => {
    const owner = await appUser("shell-bar");
    const wedding = await createWedding(owner, { name: "Bar, Test" });
    await signIn(page, owner.email);
    const base = `/app/${wedding}`;
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(base);
      const bar = workspaceNav(page);
      // The guest list comes before venues (ADR-074).
      await expect(bar.getByRole("link")).toHaveText([
        "Home",
        "Plan",
        "Guests",
        "Vendors",
        "Money",
      ]);
      await expect(bar.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
      await expect(bar.getByRole("link", { name: "Home" })).toHaveAttribute("href", base);
      const masthead = page.getByRole("banner");
      await expect(masthead).toContainText("Bar, Test");
      await expect(masthead.getByRole("button", { name: "Search everything" })).toBeVisible();
      await expect(masthead.getByRole("button", { name: "Quick add" })).toBeVisible();
      await expect(masthead.getByRole("button", { name: "Account menu" })).toBeVisible();
      // Home, Settings, the theme switch and the role badge moved out of the masthead.
      await expect(masthead.getByRole("link")).toHaveCount(0);
      await expect(masthead.getByRole("button")).toHaveCount(3);
      const box = await masthead.getByRole("button", { name: "Account menu" }).boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    }
  });

  test("the sheet lists the account's pages, shows the role, and focus returns to the avatar", async ({
    page,
  }) => {
    const owner = await appUser("shell-sheet");
    const wedding = await createWedding(owner, { name: "Sheet" });
    await createWedding(owner, { name: "Second wedding" });
    await signIn(page, owner.email);
    const base = `/app/${wedding}`;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base);
    const avatar = page.getByRole("banner").getByRole("button", { name: "Account menu" });
    await avatar.click();
    const sheet = page.getByRole("dialog", { name: "Account" });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText(owner.email);
    await expect(sheet).toContainText("Your role: Owner");
    await expect(sheet.getByRole("navigation", { name: "Account" }).getByRole("link")).toHaveText([
      "Share",
      "Shared with you",
      "Settings",
    ]);
    await expect(sheet.getByRole("link", { name: "Share", exact: true })).toHaveAttribute(
      "href",
      `${base}/share`,
    );
    await expect(
      sheet.getByRole("navigation", { name: "Your other workspaces" }).getByRole("link"),
    ).toHaveText(["Second wedding", "All workspaces"]);
    await expect(sheet.getByRole("button", { name: "Sign out" })).toBeVisible();
    await expect(sheet.getByRole("radio", { name: "Match this device" })).toBeChecked();

    // Appearance applies at once and is kept in the browser, as the old switch did.
    await sheet.getByText("Dark", { exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await sheet.getByText("Match this device", { exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "system");

    const results = await new AxeBuilder({ page })
      .include("dialog")
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations).toEqual([]);

    // Escape and the Close button both return focus to the avatar.
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(avatar).toBeFocused();
    await avatar.click();
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toBeHidden();
    await expect(avatar).toBeFocused();

    // A link closes the sheet and opens its page.
    await avatar.click();
    await sheet.getByRole("link", { name: "Shared with you" }).click();
    await expect(page).toHaveURL(`${base}/shared`);
    await expect(sheet).toBeHidden();
    await avatar.click();
    await sheet.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(`${base}/settings`);
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();

    // Another workspace opens in its own place.
    await avatar.click();
    await sheet
      .getByRole("navigation", { name: "Your other workspaces" })
      .getByRole("link", { name: "Second wedding" })
      .click();
    await expect(page).toHaveURL(/\/app\/[0-9a-f-]{36}$/);
    await expect(page).not.toHaveURL(base);

    await avatar.click();
    await sheet.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in/);
  });

  test("the sheet fits at 320px and the keyboard reaches every control in order", async ({
    page,
  }) => {
    const owner = await appUser("shell-sheet-keys");
    const wedding = await createWedding(owner, { name: "Keys" });
    await signIn(page, owner.email);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(`/app/${wedding}`);
    const avatar = page.getByRole("banner").getByRole("button", { name: "Account menu" });
    await avatar.focus();
    await page.keyboard.press("Enter");
    const sheet = page.getByRole("dialog", { name: "Account" });
    await expect(sheet.getByRole("link", { name: "Share", exact: true })).toBeFocused();
    const box = await sheet.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    // Tab moves through the links, the appearance choice and Sign out without leaving the sheet.
    const seen: string[] = [];
    for (let i = 0; i < 12 && !seen.some((entry) => entry.endsWith("Sign out")); i++) {
      await page.keyboard.press("Tab");
      seen.push(
        await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          const name =
            el?.textContent?.trim() ||
            el?.getAttribute("aria-label") ||
            (el as HTMLInputElement | null)?.value ||
            "";
          return `${el?.closest("dialog") ? "in" : "out"}:${name}`;
        }),
      );
    }
    expect(
      seen.every((entry) => entry.startsWith("in:")),
      seen.join("|"),
    ).toBe(true);
    expect(seen.join("|")).toContain("Sign out");
  });

  test("a member without Share access gets no Share link, and a viewer's sheet says so", async ({
    page,
  }) => {
    const owner = await appUser("shell-viewer-owner");
    const wedding = await createWedding(owner, { name: "Viewer sheet" });
    const viewer = await appUser("shell-viewer");
    await withSuperuser((db) =>
      db.query(
        "insert into public.memberships (wedding_id, user_id, role) values ($1, $2, 'viewer')",
        [wedding, viewer.id],
      ),
    );
    await signIn(page, viewer.email);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/app/${wedding}`);
    await page.getByRole("banner").getByRole("button", { name: "Account menu" }).click();
    const sheet = page.getByRole("dialog", { name: "Account" });
    await expect(sheet).toContainText("Your role: Family / viewer");
    await expect(sheet.getByRole("link", { name: "Share", exact: true })).toHaveCount(0);
    await expect(sheet.getByRole("link", { name: "Shared with you" })).toBeVisible();
    // No list of other workspaces when there is only this one.
    await expect(sheet.getByRole("navigation", { name: "Your other workspaces" })).toHaveCount(0);
    await expect(sheet.getByRole("button", { name: "Sign out" })).toBeVisible();
  });

  test("on desktop the sidebar foot is the same menu, and the masthead has no avatar", async ({
    page,
  }) => {
    const owner = await appUser("shell-desktop");
    const wedding = await createWedding(owner, { name: "Desktop" });
    await signIn(page, owner.email);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/app/${wedding}`);
    const avatars = page.getByRole("button", { name: "Account menu" });
    await expect(avatars).toHaveCount(1);
    await expect(
      page.getByRole("banner").getByRole("button", { name: "Account menu" }),
    ).toHaveCount(0);
    const foot = page.locator("aside").getByRole("button", { name: "Account menu" });
    await expect(foot).toContainText(owner.email);
    await expect(foot).toContainText("Owner");
    await foot.click();
    const sheet = page.getByRole("dialog", { name: "Account" });
    await expect(sheet.getByRole("navigation", { name: "Account" }).getByRole("link")).toHaveText([
      "Share",
      "Shared with you",
      "Settings",
    ]);
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(foot).toBeFocused();
    // Sign out is no longer a bare button in the sidebar.
    await expect(page.locator("aside").getByRole("button", { name: "Sign out" })).toHaveCount(0);
  });
});

test.describe("RF-06B one desktop control per level", () => {
  test("Vendors pages show the tab row under 1024px only", async ({ page }) => {
    const owner = await appUser("shell-tabs");
    const wedding = await createWedding(owner, { name: "Tabs" });
    await signIn(page, owner.email);
    const base = `/app/${wedding}`;
    const tabs = page.getByRole("navigation", { name: "Vendors", exact: true });
    for (const path of [
      "vendors",
      "discover/venues",
      "discover/vendors",
      "discover/compare",
      "design",
    ]) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`${base}/${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(tabs).toBeHidden();
      await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
      for (const width of [320, 768, 1023]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(tabs).toBeVisible();
        await expect(tabs.getByRole("link")).toHaveText([
          "My team",
          "Venues",
          "Vendors",
          "Compare",
          "Mood boards",
        ]);
        await expect(page.locator("summary").filter({ hasText: " pages" })).toHaveCount(0);
      }
    }
  });

  test("a section page has no breadcrumb on desktop, and a deeper page keeps its trail", async ({
    page,
  }) => {
    const owner = await appUser("shell-crumbs");
    const wedding = await createWedding(owner, { name: "Crumbs" });
    await addEvent(owner, wedding, "Reception");
    await signIn(page, owner.email);
    const base = `/app/${wedding}`;
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const path of ["plan", "plan/events", "guests/overview", "plan/budget", "share"]) {
      await page.goto(`${base}/${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(crumbs, path).toHaveCount(0);
      // The sidebar is the one control for this level.
      await expect(page.locator("main summary").filter({ hasText: " pages" }), path).toBeHidden();
    }
    // Another page below the section keeps its trail.
    await page.goto(`${base}/plan/review-dates`);
    await expect(crumbs.getByRole("listitem")).toHaveText(["Home", "Plan", "Review dates"]);

    // Under 1024px a section page keeps its labeled chooser.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/plan/events`);
    await expect(
      page.locator("main summary").filter({ hasText: "Plan pages: Events" }),
    ).toBeVisible();
  });
});
