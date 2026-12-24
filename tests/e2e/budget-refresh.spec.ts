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

// Drives the real app against the real local Supabase stack (see membership.spec.ts).
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for budget specs");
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

async function rpc<T>(user: TestUser, fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await user.client.rpc(fn, args);
  if (r.error) throw new Error(`${fn}: ${r.error.message}`);
  return r.data as T;
}

async function scalar(sql: string, params: unknown[]): Promise<unknown> {
  return withSuperuser(async (db) => (await db.query(sql, params)).rows[0]?.v);
}

const page_ = (wedding: string) => `/app/${wedding}/plan/budget`;

async function viewerOf(wedding: string, label: string): Promise<TestUser> {
  const viewer = await appUser(label);
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  return viewer;
}

async function axeClean(page: Page, where: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((x) => `${where}: ${x.id}`)).toEqual([]);
}

async function noOverflow(page: Page, where: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${where} overflow`).toBeLessThanOrEqual(0);
}

test("the chart compares the forecast with the target, in words and as a table, and unknown is never zero", async ({
  page,
}) => {
  const owner = await appUser("bud-chart");
  const wedding = await createWedding(owner, { name: "Chart", budgetMinor: 100_000 });
  const music = await rpc<string>(owner, "create_budget_category", {
    p_wedding: wedding,
    p_name: "Music",
    p_allocation_minor: 50_000,
  });
  const food = await rpc<string>(owner, "create_budget_category", {
    p_wedding: wedding,
    p_name: "Food",
  });
  await rpc(owner, "create_budget_item", {
    p_wedding: wedding,
    p_category: music,
    p_name: "DJ",
    p_amount_minor: 60_000,
  });
  await rpc(owner, "create_budget_item", {
    p_wedding: wedding,
    p_category: food,
    p_name: "Cake",
  });
  await signInViaUi(page, owner);
  await page.goto(page_(wedding));

  // The forecast is a lower bound while a cost has no amount. The Budget page keeps its cents.
  const chart = page.getByTestId("budget-chart");
  await expect(page.getByTestId("budget-chart-summary")).toHaveText(
    "At least $600.00 planned of your $1,000.00 target.",
  );
  await expect(chart.getByRole("img")).toHaveAttribute(
    "aria-label",
    "At least $600.00 planned of your $1,000.00 target.",
  );

  // The same facts as a table; a category with only unknown costs says so, never $0.
  await chart.getByText("Show as a table").click();
  const table = page.getByTestId("budget-chart-table");
  await expect(table.getByRole("row", { name: /Music/ })).toContainText("$600.00");
  await expect(table.getByRole("row", { name: /Music/ })).toContainText("$500.00");
  await expect(table.getByRole("row", { name: /Food/ })).toContainText("Not known yet");
  await expect(table.getByRole("row", { name: /Food/ })).toContainText("No target");
  await expect(table).not.toContainText("$0");

  // Past the target, the text says by how much; colour is not the only signal.
  await rpc(owner, "create_budget_item", {
    p_wedding: wedding,
    p_category: music,
    p_name: "Band",
    p_amount_minor: 70_000,
  });
  await page.reload();
  await expect(page.getByTestId("budget-chart-summary")).toContainText(
    "At least $1,300.00 planned, at least $300.00 over your $1,000.00 target.",
  );
  await expect(page.getByTestId("budget-chart-summary").getByText("Over")).toBeVisible();

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(page_(wedding));
    await page.getByTestId("budget-chart").getByText("Show as a table").click();
    await axeClean(page, `chart@${width}`);
    await noOverflow(page, `chart@${width}`);
    await page.screenshot({
      path: `test-results/screenshots/${width}/budget-chart.png`,
      fullPage: true,
    });
  }
});

test("no target, no chart; a category with no costs folds to one line", async ({ page }) => {
  const owner = await appUser("bud-fold");
  const wedding = await createWedding(owner, { name: "Fold" });
  await rpc(owner, "create_budget_category", { p_wedding: wedding, p_name: "Flowers" });
  const cake = await rpc<string>(owner, "create_budget_category", {
    p_wedding: wedding,
    p_name: "Cake",
    p_allocation_minor: 20_000,
  });
  await signInViaUi(page, owner);
  await page.goto(page_(wedding));
  await expect(page.getByTestId("budget-chart")).toHaveCount(0);
  for (const [name, text] of [
    ["Flowers", "No costs yet · No target"],
    ["Cake", "No costs yet of $200.00 target"],
  ] as const) {
    const row = page.getByTestId("budget-category").filter({ hasText: name });
    await expect(row).toContainText(text);
    await expect(row.locator("ul")).toHaveCount(0);
    await expect(row).not.toContainText("No costs in this category yet");
    // One line: the heading and its figures, with the menu beside them.
    const box = await row.boundingBox();
    expect(box?.height ?? 999).toBeLessThan(80);
  }
  expect(cake).toBeTruthy();
});

test("an amount changes in place with the item's version, and everything else keeps its tray", async ({
  page,
}) => {
  const owner = await appUser("bud-inline");
  const wedding = await createWedding(owner, { name: "Inline", guests: 100 });
  const cat = await rpc<string>(owner, "create_budget_category", {
    p_wedding: wedding,
    p_name: "Music",
  });
  const dj = await rpc<string>(owner, "create_budget_item", {
    p_wedding: wedding,
    p_category: cat,
    p_name: "DJ",
    p_amount_minor: 100_000,
  });
  await rpc(owner, "create_budget_item", {
    p_wedding: wedding,
    p_category: cat,
    p_name: "Dinner",
    p_cost_mode: "per_guest",
    p_amount_minor: 9_500,
    p_count_source: "guest_target",
  });
  const amountOf = () =>
    scalar("select amount_minor::int as v from public.budget_items where id=$1", [dj]);
  await signInViaUi(page, owner);
  await page.goto(page_(wedding));

  // A calculated cost keeps its tray; only a one-amount cost has the in-place button.
  await expect(page.getByRole("button", { name: /^Change the amount for Dinner/ })).toHaveCount(0);
  const button = page.getByRole("button", { name: /^Change the amount for DJ/ });
  await expect(button).toHaveText("$1,000.00");

  // Escape cancels and puts focus back on the button.
  await button.click();
  const input = page.getByLabel(/^Amount for DJ/);
  await expect(input).toBeFocused();
  await input.fill("5");
  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(await amountOf()).toBe(100_000);

  // Enter saves, cents included.
  await button.click();
  await page.getByLabel(/^Amount for DJ/).fill("900.50");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /^Change the amount for DJ/ })).toHaveText(
    "$900.50",
  );
  expect(await amountOf()).toBe(90_050);

  // A bad amount keeps the input and says what is wrong.
  await page.getByRole("button", { name: /^Change the amount for DJ/ }).click();
  await page.getByLabel(/^Amount for DJ/).fill("abc");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("inline-amount-form").getByRole("alert")).toContainText(
    "Enter an amount like 950",
  );
  await expect(page.getByLabel(/^Amount for DJ/)).toHaveValue("abc");
  await axeClean(page, "inline-error");

  // Blank means "not known yet", never $0.
  await page.getByLabel(/^Amount for DJ/).fill("");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /^Change the amount for DJ/ })).toHaveText(
    "Not known yet",
  );
  expect(await amountOf()).toBeNull();

  // Someone else changes it first: refused, nothing overwritten.
  await page.getByRole("button", { name: /^Change the amount for DJ/ }).click();
  await rpc(owner, "update_budget_item", {
    p_wedding: wedding,
    p_item: dj,
    p_expected_version: await scalar(
      "select version::int as v from public.budget_items where id=$1",
      [dj],
    ),
    p_category: cat,
    p_name: "DJ",
    p_cost_mode: "fixed",
    p_amount_minor: 120_000,
  });
  await page.getByLabel(/^Amount for DJ/).fill("700");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("inline-amount-form").getByRole("alert")).toContainText(
    "Someone changed this",
  );
  expect(await amountOf()).toBe(120_000);

  // After a reload it saves.
  await page.reload();
  await page.getByRole("button", { name: /^Change the amount for DJ/ }).click();
  await page.getByLabel(/^Amount for DJ/).fill("700");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /^Change the amount for DJ/ })).toHaveText(
    "$700.00",
  );
  expect(await amountOf()).toBe(70_000);

  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto(page_(wedding));
  await page.getByRole("button", { name: /^Change the amount for DJ/ }).click();
  await noOverflow(page, "inline@320");
  await page.screenshot({ path: "test-results/screenshots/320/budget-inline.png", fullPage: true });
  const box = await page.getByLabel(/^Amount for DJ/).boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await axeClean(page, "inline@320");
});

test("a viewer sees amounts as text; an empty budget leads with one action for the owner and help for a viewer", async ({
  browser,
  page,
}) => {
  const owner = await appUser("bud-empty");
  const wedding = await createWedding(owner, { name: "Empty" });
  const viewer = await viewerOf(wedding, "bud-empty-viewer");

  await signInViaUi(page, owner);
  await page.goto(page_(wedding));
  const empty = page.getByTestId("budget-empty");
  await expect(empty.getByRole("heading", { name: "Start with some categories" })).toBeVisible();
  await expect(empty.getByRole("button", { name: "Add suggested categories" })).toBeVisible();
  await page.goto(`/app/${wedding}/money`);
  await expect(page.getByTestId("money-start")).toContainText("Start with your costs");
  await expect(
    page.getByTestId("money-start").getByRole("link", { name: "Open the budget" }),
  ).toBeVisible();

  const ctx = await browser.newContext();
  const vp = await ctx.newPage();
  await signInViaUi(vp, viewer);
  await vp.goto(page_(wedding));
  await expect(vp.getByTestId("budget-empty")).toContainText("appear here once the owner");
  await expect(vp.getByTestId("budget-empty").getByRole("button")).toHaveCount(0);

  // With a cost in place, a viewer reads the amount and has no way to change it.
  const cat = await rpc<string>(owner, "create_budget_category", {
    p_wedding: wedding,
    p_name: "Music",
  });
  await rpc(owner, "create_budget_item", {
    p_wedding: wedding,
    p_category: cat,
    p_name: "DJ",
    p_amount_minor: 100_000,
  });
  await vp.reload();
  await expect(vp.getByTestId("budget-cost-amount")).toHaveText("$1,000.00");
  await expect(vp.getByRole("button", { name: /^Change the amount/ })).toHaveCount(0);
  await ctx.close();
});
