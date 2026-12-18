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

// VEN-2: the What's included tab. Mark needs, price an extra (saved on the quote, which is created
// when there is none), keep an unknown price unknown, add items, and read tagged quote lines.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for what's-included specs");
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

async function setup(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Included Wedding", guests: 100 });
  const hall = await rpc<string>(
    owner.client.rpc("create_candidate", {
      p_wedding: w,
      p_kind: "venue",
      p_category: "venue",
      p_name: "Rosewood Hall",
    }),
  );
  return { owner, w, hall };
}

test("marks needs, prices an extra on a new quote, keeps unknown unknown and adds items", async ({
  page,
}) => {
  const { owner, w, hall } = await setup("included-flow");
  await signIn(page, owner);
  await page.goto(`/app/${w}/discover/${hall}?tab=included`);
  await expect(page.getByRole("heading", { name: "What's included" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Not set yet" })).toBeVisible();

  // Food: included, with a note.
  await page.getByRole("button", { name: "Set Food" }).click();
  let tray = page.getByRole("dialog", { name: "Food at Rosewood Hall" });
  await tray.getByRole("radio", { name: /^Included/ }).check();
  await tray.getByLabel("Note").fill("Plated dinner");
  await tray.getByRole("button", { name: "Save" }).click();
  await expect(tray).toBeHidden();
  const food = page.getByTestId("need-food");
  await expect(food).toContainText("Included");
  // Coverage is the same for every need, so it is said once in the summary, not on each row.
  await expect(page.getByTestId("included-summary")).toContainText("offered, not booked yet");
  await expect(food).not.toContainText("Offered");
  await expect(food).toContainText("Plated dinner");

  // Bar: extra cost with no figure yet is "Price unknown", never $0, and starts no quote.
  await page.getByRole("button", { name: "Set Bar and drinks" }).click();
  tray = page.getByRole("dialog", { name: "Bar and drinks at Rosewood Hall" });
  await tray.getByRole("radio", { name: /^Extra cost/ }).check();
  await expect(tray.getByLabel(/^Price \(USD\)/)).toBeVisible();
  await tray.getByRole("button", { name: "Save" }).click();
  await expect(tray).toBeHidden();
  const bar = page.getByTestId("need-bar");
  await expect(bar).toContainText("Price unknown");
  await expect(bar).not.toContainText("$0");
  const quotesBefore = await withSuperuser(
    async (db) =>
      (await db.query("select id from public.proposals where candidate_id = $1", [hall])).rowCount,
  );
  expect(quotesBefore).toBe(0);

  // Then a per-guest price: saved on a new quote and shown at the guest count (100 × $25).
  await page.getByRole("button", { name: "Edit Bar and drinks" }).click();
  tray = page.getByRole("dialog", { name: "Bar and drinks at Rosewood Hall" });
  await tray.getByLabel("How is it priced?").selectOption("per_guest");
  await tray.getByLabel(/^Price per guest/).fill("25");
  await tray.getByRole("button", { name: "Save" }).click();
  await expect(tray).toBeHidden();
  await expect(bar).toContainText("$2,500.00");
  await expect(bar.getByRole("link", { name: "Bar and drinks (extra)" })).toBeVisible();
  // The cost strip: the quote's total and what the extras add up to, both from the one quote.
  const costs = page.getByTestId("included-costs");
  await expect(costs).toContainText("$2,500.00 known total");
  await expect(costs).toContainText("Extra costs$2,500.00");

  // Rentals: included, with 15 tables added inside it.
  await page.getByRole("button", { name: "Set Rentals" }).click();
  tray = page.getByRole("dialog", { name: "Rentals at Rosewood Hall" });
  await tray.getByRole("radio", { name: /^Included/ }).check();
  await tray.getByRole("button", { name: "Save" }).click();
  await expect(tray).toBeHidden();
  await page.getByRole("button", { name: "Add an item to Rentals" }).click();
  tray = page.getByRole("dialog", { name: "Add an item to Rentals" });
  await tray.getByLabel(/^Item/).fill("tables");
  await tray.getByLabel("How many").fill("15");
  await tray.getByRole("button", { name: "Add item" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByRole("list", { name: "Rentals items" })).toContainText("Tables × 15");

  await expect(page.getByRole("link", { name: "What's included (3)" })).toBeVisible();

  // The price lives on the quote: the Quotes tab shows the same line, tagged with its need.
  await bar.getByRole("link", { name: "Bar and drinks (extra)" }).click();
  const line = page.getByTestId("quote-line").filter({ hasText: "Bar and drinks (extra)" });
  await expect(line).toContainText("$2,500.00");
  await expect(line).toContainText("Covers bar and drinks");
});

test("a quote line tagged with a need fills the tab, and viewers can't edit", async ({ page }) => {
  const { owner, w, hall } = await setup("included-quote");
  const quote = await rpc<string>(
    owner.client.rpc("create_proposal", { p_wedding: w, p_candidate: hall, p_title: "Package" }),
  );
  const pkg = await rpc<string>(
    owner.client.rpc("add_proposal_line", {
      p_wedding: w,
      p_proposal: quote,
      p_expected_version: 1,
      p_description: "Wedding package",
      p_cost_mode: "fixed",
      p_amount_minor: 1_200_000,
    }),
  );
  await rpc(
    owner.client.rpc("add_proposal_line", {
      p_wedding: w,
      p_proposal: quote,
      p_expected_version: 2,
      p_description: "Linens",
      p_cost_mode: "included",
      p_included_in_line_id: pkg,
      p_need: "linens",
    }),
  );
  const viewer = await appUser("included-viewer");
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role, permissions) values ($1,$2,'viewer','{}')",
      [w, viewer.id],
    ),
  );

  await signIn(page, owner);
  await page.goto(`/app/${w}/discover/${hall}?tab=included`);
  const linens = page.getByTestId("need-linens");
  await expect(linens).toContainText("Included");
  await expect(linens).toContainText("Read from the quote");
  await expect(linens.getByRole("link", { name: "Linens" })).toBeVisible();

  await page.context().clearCookies();
  await signIn(page, viewer);
  await page.goto(`/app/${w}/discover/${hall}?tab=included`);
  await expect(page.getByTestId("need-linens")).toContainText("Included");
  await expect(page.getByRole("button", { name: /^(Set|Edit) / })).toHaveCount(0);
});

test("the tab and its tray fit a phone and pass axe", async ({ page }) => {
  const { owner, w, hall } = await setup("included-axe");
  await rpc(
    owner.client.rpc("save_candidate_inclusion", {
      p_wedding: w,
      p_candidate: hall,
      p_need: "food",
      p_expected_version: 0,
      p_status: "must_use",
      p_note: "In-house catering only",
    }),
  );
  await signIn(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${w}/discover/${hall}?tab=included`);
    await expect(page.getByTestId("need-food")).toContainText("Must use theirs");
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    expect(await overflow()).toBeLessThanOrEqual(0);
    let results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations).toEqual([]);
    await page.screenshot({
      path: `test-results/screenshots/included-${width}.png`,
      fullPage: true,
    });

    await page.getByRole("button", { name: "Edit Food" }).click();
    await expect(page.getByRole("dialog", { name: "Food at Rosewood Hall" })).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations).toEqual([]);
    await page.screenshot({ path: `test-results/screenshots/included-tray-${width}.png` });
  }
});
