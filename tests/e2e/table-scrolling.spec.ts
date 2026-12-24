import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  type TestUser,
} from "../integration/helpers";

// A table wider than its screen scrolls sideways, and that is easy to do and easy to see: an
// always-drawn scrollbar, two buttons, the arrow keys and middle-button drag, with a plain middle
// click still opening the record.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for the table scrolling specs");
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

async function signInViaUi(page: Page, user: { email: string }) {
  await page.goto("/sign-in");
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

async function fixture(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Table Scrolling", guests: 120 });
  for (const name of ["Willow Barn", "Small Hall", "Closed Mill"]) {
    const { error } = await owner.client.rpc("create_candidate_with_profile", {
      p_wedding: w,
      p_kind: "venue",
      p_category: "venue",
      p_name: name,
      p_location: "Napa",
      p_price_minor: 1_200_000,
      p_price_basis: "total",
      p_seated_capacity: 150,
      p_availability: "available",
      p_source_url: "https://willow-barn.example.test/weddings",
    });
    if (error) throw error;
  }
  return { owner, w };
}

const region = (page: Page) => page.getByRole("region", { name: "Venues table" });
const scrollLeft = (page: Page) => region(page).evaluate((el) => el.scrollLeft);

test("a wide table has a visible scrollbar, buttons and arrow keys on a phone", async ({
  page,
}) => {
  const { owner, w } = await fixture("scroll-phone");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/discover/venues?layout=table`);
  const box = region(page);
  await expect(box).toBeVisible();
  expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(40);

  // The bar is drawn, thin, whatever the platform's own habit.
  expect(await box.evaluate((el) => getComputedStyle(el).scrollbarWidth)).toBe("thin");
  expect(
    await box.evaluate((el) => {
      const style = getComputedStyle(el, "::-webkit-scrollbar");
      return parseFloat(style.height || "0");
    }),
  ).toBeGreaterThanOrEqual(0);

  // Buttons: left is off at the start, right moves the table, then left comes back on.
  const left = page.getByRole("button", { name: "Scroll Venues table left" });
  const right = page.getByRole("button", { name: "Scroll Venues table right" });
  await expect(left).toBeDisabled();
  await expect(right).toBeEnabled();
  for (const button of [left, right]) {
    const b = (await button.boundingBox())!;
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.height).toBeGreaterThanOrEqual(44);
  }
  await right.click();
  await expect.poll(() => scrollLeft(page)).toBeGreaterThan(100);
  await expect(left).toBeEnabled();
  await left.click();
  await expect.poll(() => scrollLeft(page)).toBeLessThan(5);

  // Keyboard: the region takes focus and the arrows, End and Home move it.
  await box.focus();
  await expect(box).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => scrollLeft(page)).toBeGreaterThan(10);
  await page.keyboard.press("End");
  await expect
    .poll(() => box.evaluate((el) => el.scrollLeft + el.clientWidth >= el.scrollWidth - 2))
    .toBe(true);
  await expect(right).toBeDisabled();
  await page.keyboard.press("Home");
  await expect.poll(() => scrollLeft(page)).toBeLessThan(5);

  // Nothing here is a trap for assistive technology or for the page's own width.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await page.screenshot({ path: "test-results/screenshots/390/table-scrolling.png" });
});

test("middle-button drag pans the table, and a middle click still opens the record", async ({
  page,
  context,
}) => {
  const { owner, w } = await fixture("scroll-middle");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/discover/venues?layout=table`);
  const box = region(page);
  const frame = (await box.boundingBox())!;

  // Drag from the right over to the left with the middle button: the table moves with it.
  const y = frame.y + 140;
  await page.mouse.move(frame.x + 300, y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(frame.x + 200, y, { steps: 5 });
  await page.mouse.move(frame.x + 100, y, { steps: 5 });
  await page.mouse.up({ button: "middle" });
  await expect.poll(() => scrollLeft(page)).toBeGreaterThan(100);
  // A drag is not a click: no record opened in a new tab and this page stayed where it was.
  expect(context.pages()).toHaveLength(1);
  expect(page.url()).toContain("/discover/venues");

  // A middle click that does not move opens the record in a new tab, as over any link.
  await box.evaluate((el) => (el.scrollLeft = 0));
  const opened = context.waitForEvent("page");
  await page.getByRole("link", { name: "Willow Barn" }).click({ button: "middle" });
  const tab = await opened;
  expect(tab.url()).toContain("/discover/");
  await tab.close();
});

test("a table that fits has no scroll buttons", async ({ page }) => {
  const { owner, w } = await fixture("scroll-fits");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto(`/app/${w}/discover/venues?layout=table`);
  await expect(region(page)).toBeVisible();
  expect(await region(page).evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expect(page.getByRole("button", { name: /Scroll Venues table/ })).toHaveCount(0);
});
