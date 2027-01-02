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

// Vendors › My team: booked vendors with what's due, kinds still open, and the section tabs.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for My team specs");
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

async function signIn(page: Page, user: { email: string }) {
  await page.goto("/sign-in");
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

async function rpc<T>(
  p: PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T> {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

/** A photographer booked with one installment, a music option and a venue still in play. */
async function setup(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Team Wedding", tz: "America/New_York" });
  const mk = (kind: "venue" | "vendor", category: string, name: string) =>
    rpc<string>(
      owner.client.rpc("create_candidate", {
        p_wedding: w,
        p_kind: kind,
        p_category: category,
        p_name: name,
      }),
    );
  const lens = await mk("vendor", "photographer", "Lens Co");
  await mk("vendor", "music", "Good Notes");
  await mk("venue", "venue", "Old Barn");
  const cat = await rpc<string>(
    owner.client.rpc("create_budget_category", { p_wedding: w, p_name: "Photo" }),
  );
  const item = await rpc<string>(
    owner.client.rpc("create_budget_item", {
      p_wedding: w,
      p_category: cat,
      p_name: "Photo package",
      p_amount_minor: 500_000,
    }),
  );
  await rpc(
    owner.client.rpc("book_commitment", {
      p_wedding: w,
      p_candidate: lens,
      p_expected_candidate_version: 1,
      p_title: "Photo contract",
      p_amount_minor: 500_000,
      p_allocations: [{ itemId: item, amountMinor: 500_000 }],
      p_installments: [{ dueOn: "2099-05-08", amountMinor: 500_000 }],
      p_confirmed: true,
    }),
  );
  return { owner, w };
}

test("My team shows the booking and what's still to choose, with tabs across the section", async ({
  page,
}) => {
  const { owner, w } = await setup("my-team");
  await signIn(page, owner);
  // The tab row is the phone and tablet chooser; on desktop the sidebar lists these pages (RF-06B).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/vendors`);

  const tabs = page.getByRole("navigation", { name: "Vendors", exact: true });
  expect(await tabs.getByRole("link").allTextContents()).toEqual([
    "My team",
    "Venues",
    "Vendors",
    "Compare",
    "Mood boards",
  ]);
  await expect(tabs.getByRole("link", { name: "My team" })).toHaveAttribute("aria-current", "page");

  const team = page.getByRole("region", { name: "Booked", exact: true });
  await expect(team.getByRole("heading", { level: 3, name: "Photographer" })).toBeVisible();
  await expect(team.getByRole("link", { name: "Lens Co" })).toBeVisible();
  await expect(team).toContainText("$5,000.00 booked · $0.00 paid");
  await expect(team).toContainText(/Next \$5,000\.00 · .*2099/);
  await expect(team.getByRole("link", { name: "Booking details" })).toBeVisible();

  const open = page.getByRole("region", { name: "Still to choose" });
  await expect(open.getByRole("link", { name: /Venue.*1 option, no quote yet/ })).toBeVisible();
  await expect(open.getByRole("link", { name: /Music.*1 option/ })).toBeVisible();
  await expect(open.getByRole("link", { name: /Caterer.*Nothing saved yet/ })).toBeVisible();
  await expect(open.getByRole("link", { name: /Photographer/ })).toHaveCount(0);

  await open.getByRole("link", { name: /Music/ }).click();
  await expect(page).toHaveURL(`/app/${w}/discover/vendors?category=music`);
  await expect(tabs.getByRole("link", { name: "Vendors" })).toHaveAttribute("aria-current", "page");
  await tabs.getByRole("link", { name: "Compare" }).click();
  await expect(page).toHaveURL(`/app/${w}/discover/compare`);
  await expect(tabs.getByRole("link", { name: "Compare" })).toHaveAttribute("aria-current", "page");
  await tabs.getByRole("link", { name: "Venues" }).click();
  await expect(page).toHaveURL(`/app/${w}/discover/venues`);

  // Mood boards are back in Vendors (ADR-080), listed after Compare; the section is open here.
  await page.setViewportSize({ width: 1280, height: 900 });
  const rail = page.getByRole("navigation", { name: "Workspace" });
  await rail.getByRole("link", { name: "Mood boards" }).click();
  await expect(page).toHaveURL(`/app/${w}/design`);
  // A Vendors page: the sidebar is the one control, so there is no trail at section level (RF-06B).
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
  await expect(rail.getByRole("link", { name: "Mood boards" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("My team starts empty, fits a phone and passes axe", async ({ page }) => {
  const owner = await appUser("my-team-empty");
  const w = await createWedding(owner, { name: "Empty Team", tz: "America/New_York" });
  await signIn(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${w}/vendors`);
    await expect(page.getByRole("region", { name: "Booked", exact: true })).toContainText(
      "Nothing booked yet",
    );
    await expect(
      page.getByRole("region", { name: "Still to choose" }).getByRole("link", { name: /Venue/ }),
    ).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations).toEqual([]);
  }
});

test("My team leads with what's still to choose, then chosen, then booked; a passed hold says so", async ({
  page,
}) => {
  const { owner, w } = await setup("my-team-order");
  // Old Barn chosen with a hold that has passed, and a caterer chosen with one still ahead.
  const chosen = async (kind: "venue" | "vendor", category: string, name: string, hold: string) => {
    const id = await rpc<string>(
      owner.client.rpc("create_candidate", {
        p_wedding: w,
        p_kind: kind,
        p_category: category,
        p_name: name,
      }),
    );
    await rpc(
      owner.client.rpc("choose_candidate", {
        p_wedding: w,
        p_candidate: id,
        p_expected_version: 1,
      }),
    );
    await rpc(
      owner.client.rpc("set_candidate_hold", {
        p_wedding: w,
        p_candidate: id,
        p_expected_version: 2,
        p_held_until: hold,
      }),
    );
    return id;
  };
  const hall = await chosen("venue", "venue", "Hilltop Hall", "2026-01-15");
  await chosen("vendor", "caterer", "Fern Catering", "2099-04-30");
  await signIn(page, owner);

  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${w}/vendors`);
    await expect(page.getByRole("heading", { level: 1, name: "My team" })).toBeVisible();
    const summary = page.getByRole("heading", { level: 1 }).locator("xpath=following-sibling::*");
    await expect(summary).toHaveText(/^\d+ still to choose · 2 chosen · 1 booked$/);
    // Page order: gaps, chosen, booked, then every need.
    const order = await page
      .locator("main h2")
      .evaluateAll((hs) => hs.map((h) => h.textContent?.trim()));
    expect(order.filter((t) => t !== "What you’re planning for")).toEqual([
      "Still to choose",
      "Chosen, not booked yet",
      "Booked",
      "Every need",
    ]);
    // The first gap is on the first screen, above the phone's bottom bar.
    await page.evaluate(() => window.scrollTo(0, 0));
    const first = page.getByRole("region", { name: "Still to choose" }).getByRole("link").first();
    const box = await first.boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(width < 1024 ? height - 64 : height);

    const picked = page.getByRole("region", { name: "Chosen, not booked yet" });
    await expect(picked).toContainText("Hold ended Jan 15, 2026");
    await expect(picked).not.toContainText("Held until Jan 15, 2026");
    await expect(picked).toContainText("Held until Apr 30, 2099");
    const book = picked.getByRole("link", { name: "Record the booking for Hilltop Hall" });
    await expect(book).toHaveAttribute("href", `/app/${w}/discover/${hall}/book`);
    const target = await book.boundingBox();
    expect(target!.height).toBeGreaterThanOrEqual(44);
    await expect(
      page
        .getByRole("region", { name: "Booked", exact: true })
        .getByRole("link", { name: "Lens Co" }),
    ).toBeVisible();
    // Every need as one bar (ADR-080 amendment): booked, chosen and still open each printed with
    // their count; the booking's paid meter beside its words.
    const needs = page.getByRole("region", { name: "Every need" });
    await expect(needs.getByTestId("needs-booked")).toHaveText(/^Booked\s*:?\s*[1-9]\d*$/);
    await expect(needs.getByTestId("needs-chosen")).toHaveText(
      /^Chosen, not booked\s*:?\s*[1-9]\d*$/,
    );
    await expect(needs.getByTestId("needs-open")).toHaveText(/^Still open\s*:?\s*[1-9]\d*$/);
    await expect(needs.getByTestId("needs-settled")).toHaveText(/^[1-9]\d* of \d+ settled/);
    await expect(page.getByTestId("booking-paid-meter")).toHaveCount(1);
    await page.screenshot({
      path: `test-results/screenshots/my-team-${width}.png`,
      fullPage: true,
    });

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations, `My team at ${width}`).toEqual([]);
  }
});
