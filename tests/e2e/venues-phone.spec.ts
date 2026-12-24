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
import { pinLayout } from "./pick";

// RF-07E: Venues on phones. A photo grid is the usual view below 1024px; a row there names the
// venue, its place, capacity, price and at most one warning, and the rest sits on the record.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for the venue phone specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const PHONE_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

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
  const w = await createWedding(owner, { name: "Venue Phones", guests: 140 });
  const venue = async (name: string, extra: Record<string, unknown> = {}) => {
    const { data, error } = await owner.client.rpc("create_candidate_with_profile", {
      p_wedding: w,
      p_kind: "venue",
      p_category: "venue",
      p_name: name,
      ...extra,
    });
    if (error) throw error;
    return data as string;
  };
  await venue("Willow Barn", {
    p_location: "Napa",
    p_price_minor: 1_200_000,
    p_price_basis: "total",
    p_seated_capacity: 160,
    p_availability: "available",
    p_source_url: "https://willow-barn.example.test/weddings",
    p_pricing_display: "Weekend rates on request",
  });
  await venue("Small Hall", {
    p_location: "Sonoma",
    p_price_minor: 600_000,
    p_price_basis: "total",
    p_seated_capacity: 80,
  });
  await venue("Closed Mill", {
    p_location: "Healdsburg",
    p_seated_capacity: 200,
    p_availability: "unavailable",
  });
  await venue("Unknown Place");
  return { owner, w };
}

test("with no layout chosen, a phone shows the photo grid and a laptop the list", async ({
  page,
  browser,
}) => {
  const { owner, w } = await fixture("vp-default");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${w}/discover/venues`);
  await expect(page.getByTestId("candidate-results")).toHaveAttribute("data-view", "list");
  expect(new URL(page.url()).searchParams.has("layout")).toBe(false);

  // Narrowed to a phone, the page redraws as the grid, still with no ?layout= in the address.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("candidate-results")).toHaveAttribute("data-view", "grid");
  expect(new URL(page.url()).searchParams.has("layout")).toBe(false);

  // A person's own choice wins on every screen.
  await page.goto(`/app/${w}/discover/venues?layout=list`);
  await expect(page.getByTestId("candidate-results")).toHaveAttribute("data-view", "list");
  await pinLayout(page, w, "table");
  await page.goto(`/app/${w}/discover/venues`);
  await expect(page.getByTestId("candidate-results")).toHaveAttribute("data-view", "table");

  // Vendors and All saved keep the list: only Venues changes.
  await page.context().clearCookies({ name: `wg-view-${w}` });
  await page.goto(`/app/${w}/discover`);
  await expect(page.getByTestId("candidate-results")).toHaveAttribute("data-view", "list");

  // A phone's own agent is drawn as the grid on the very first response.
  const phone = await browser.newContext({
    userAgent: PHONE_AGENT,
    viewport: { width: 390, height: 844 },
  });
  const mobile = await phone.newPage();
  await signInViaUi(mobile, owner);
  const response = await mobile.goto(`/app/${w}/discover/venues`);
  expect(await response?.text()).toContain('data-view="grid"');
  await phone.close();
});

test("a phone row has the name, place, capacity, price and one warning, and no more", async ({
  page,
}) => {
  const { owner, w } = await fixture("vp-rows");
  await signInViaUi(page, owner);
  for (const layout of ["grid", "list"]) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/app/${w}/discover/venues?layout=${layout}`);
    const willow = page.getByRole("link", { name: "Willow Barn" }).locator("xpath=ancestor::li[1]");
    // What stays: the name, the place, capacity and price.
    await expect(willow).toContainText("Napa");
    await expect(willow).toContainText("Seats 160");
    await expect(willow).toContainText("$12,000.00");
    // What moves to the record: availability, the pricing note, the source and the fit.
    await expect(willow.getByText("Available", { exact: true })).toBeHidden();
    await expect(willow.getByText("Weekend rates on request")).toBeHidden();
    await expect(willow.getByText("willow-barn.example.test")).toBeHidden();
    await expect(willow.getByText(/Needs rating/)).toBeHidden();
    await expect(willow.getByTestId("row-warning")).toHaveCount(0);

    // One warning, the most serious known one.
    const small = page.getByRole("link", { name: "Small Hall" }).locator("xpath=ancestor::li[1]");
    await expect(small.getByTestId("row-warning")).toHaveText("Below guest target");
    const closed = page.getByRole("link", { name: "Closed Mill" }).locator("xpath=ancestor::li[1]");
    await expect(closed.getByTestId("row-warning")).toHaveText("Not available");
    // An unknown is not a warning: it says what is missing where the figure would be.
    const unknown = page
      .getByRole("link", { name: "Unknown Place" })
      .locator("xpath=ancestor::li[1]");
    await expect(unknown.getByTestId("row-warning")).toHaveCount(0);
    await expect(unknown).toContainText("Price and capacity not entered yet");
    for (const row of [willow, small, closed, unknown]) {
      expect(await row.getByTestId("row-warning").count()).toBeLessThanOrEqual(1);
    }
  }
});

test("the laptop list keeps every detail, and the record still has them", async ({ page }) => {
  const { owner, w } = await fixture("vp-laptop");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${w}/discover/venues?layout=list`);
  const willow = page.getByRole("link", { name: "Willow Barn" }).locator("xpath=ancestor::li[1]");
  await expect(willow.getByText("Available", { exact: true })).toBeVisible();
  await expect(willow.getByText("Weekend rates on request")).toBeVisible();
  await expect(willow.getByText("willow-barn.example.test")).toBeVisible();
  await expect(willow.getByTestId("row-warning")).toBeHidden();
  // The row's link opens the record, which carries what the phone row leaves out.
  await page.getByRole("link", { name: "Willow Barn" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Willow Barn" })).toBeVisible();
  await expect(page.getByText(/Weekend rates on request/).first()).toBeVisible();
});

test("the phone grid reflows at 320, passes axe, and its first screen is short", async ({
  page,
}) => {
  const { owner, w } = await fixture("vp-a11y");
  await signInViaUi(page, owner);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/app/${w}/discover/venues?layout=grid`);
    await expect(page.getByRole("heading", { level: 1, name: "Venues" })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `overflow at ${width}`).toBeLessThanOrEqual(0);
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
    // The words in the first phone screen: the ticket's baseline was 441 and its aim about half.
    const words = await page.evaluate(() => {
      const out: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const el = walker.currentNode.parentElement;
        const text = walker.currentNode.textContent?.trim();
        if (!text || !el || el.closest(".sr-only, [hidden], script, style, noscript")) continue;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        const b = range.getBoundingClientRect();
        if (b.width < 2 || b.height < 2 || b.bottom <= 0 || b.top >= window.innerHeight) continue;
        out.push(...text.split(/\s+/));
      }
      return out.length;
    });
    expect(words, `words on the first screen at ${width}`).toBeLessThanOrEqual(220);
    await page.screenshot({ path: `test-results/screenshots/${width}/venues-phone-grid.png` });
  }
});
