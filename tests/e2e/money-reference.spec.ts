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

// RD-06C: Money overview, costs and booking changes (docs/20-UX-IMPLEMENTATION-PLAN.md). One synthetic
// wedding is traced through a count change, an amendment, a refund and a cancellation, and Money,
// Budget and Bookings must show the same figures after each. Real app, real local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for money specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const TZ = "America/Chicago";

/** A date-only string `days` from today in the wedding's time zone. */
const day = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: TZ });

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

async function book(
  owner: TestUser,
  wid: string,
  opts: {
    name: string;
    kind: "venue" | "vendor";
    category: string;
    amountMinor: number;
    item: string;
    installments: { dueOn: string; amountMinor: number; label?: string }[];
    paidMinor?: number;
  },
) {
  const candidate = await rpc<string>(owner, "create_candidate", {
    p_wedding: wid,
    p_kind: opts.kind,
    p_category: opts.category,
    p_name: opts.name,
  });
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wid,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: opts.name,
    p_amount_minor: opts.amountMinor,
    p_allocations: [{ itemId: opts.item, amountMinor: opts.amountMinor }],
    p_installments: opts.installments,
    p_confirmed: true,
  });
  if (opts.paidMinor) {
    await rpc(owner, "record_payment", {
      p_wedding: wid,
      p_kind: "charge",
      p_amount_minor: opts.paidMinor,
      p_paid_on: day(-12),
      p_commitment: commitment,
    });
  }
  return commitment;
}

/**
 * Synthetic wedding: $50,000 target, 100 guests, 10% reserve. Garden House venue $10,000 with a
 * $2,000 deposit past due and $1,000 paid; Bloom Studio florist $3,000 due in a month; a $95 per-guest
 * dinner not booked; an officiant with no amount yet.
 */
async function fixture(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, {
    name: "Money",
    tz: TZ,
    guests: 100,
    budgetMinor: 5_000_000,
  });
  await rpc(owner, "set_budget_reserve", {
    p_wedding: w,
    p_expected_version: 0,
    p_reserve_bp: 1000,
  });
  const cat = async (name: string) =>
    rpc<string>(owner, "create_budget_category", { p_wedding: w, p_name: name });
  const item = async (category: string, name: string, extra: Record<string, unknown>) =>
    rpc<string>(owner, "create_budget_item", {
      p_wedding: w,
      p_category: category,
      p_name: name,
      ...extra,
    });
  const venue = await cat("Venue");
  const catering = await cat("Catering");
  const flowers = await cat("Flowers");
  const ceremony = await cat("Ceremony");
  const venueFee = await item(venue, "Venue fee", { p_amount_minor: 900_000 });
  await item(catering, "Dinner", { p_cost_mode: "per_guest", p_amount_minor: 9_500 });
  const florals = await item(flowers, "Florals", { p_amount_minor: 300_000 });
  await item(ceremony, "Officiant", {});
  const garden = await book(owner, w, {
    name: "Garden House",
    kind: "venue",
    category: "venue",
    amountMinor: 1_000_000,
    item: venueFee,
    installments: [
      { dueOn: day(-10), amountMinor: 200_000, label: "Deposit" },
      { dueOn: day(60), amountMinor: 800_000, label: "Balance" },
    ],
    paidMinor: 100_000,
  });
  const bloom = await book(owner, w, {
    name: "Bloom Studio",
    kind: "vendor",
    category: "florist",
    amountMinor: 300_000,
    item: florals,
    installments: [{ dueOn: day(30), amountMinor: 300_000, label: "In full" }],
  });
  return { owner, w, garden, bloom, ceremony };
}

/** A booking command: an anchored menu on wide screens, a bottom sheet of buttons on phones. */
async function command(page: Page, name: string) {
  await page.getByRole("button", { name: /^More actions for / }).click();
  await page
    .getByRole("menuitem", { name, exact: true })
    .or(page.getByRole("dialog").getByRole("button", { name, exact: true }))
    .click();
}

const fig = (page: Page, scope: string, key: string) =>
  page.getByTestId(scope).locator(`[data-figure="${key}"] dd`).first();

type Figures = { forecast?: string; paid: string; outstanding: string };

/** "$1,000" as the Budget page writes it: the Budget page keeps cents (ADR-065 amendment). */
const withCents = (text: string) => text.replace(/\$(\d{1,3}(?:,\d{3})*)(?![\d.,])/g, "$$$1.00");

/**
 * The same figures on Money, Budget and Bookings (Bookings shows paid and outstanding only).
 * `want` is in the whole-amount form Money and the Bookings cards use; Budget adds ".00".
 */
async function reconcile(page: Page, w: string, want: Figures) {
  await page.goto(`/app/${w}/money`);
  if (want.forecast)
    await expect(fig(page, "money-standing", "forecast")).toHaveText(want.forecast);
  await expect(fig(page, "money-standing", "paid")).toHaveText(want.paid);
  await expect(fig(page, "money-standing", "outstanding")).toHaveText(want.outstanding);
  await page.goto(`/app/${w}/plan/budget`);
  if (want.forecast)
    await expect(fig(page, "money-standing", "forecast")).toHaveText(withCents(want.forecast));
  await expect(fig(page, "money-standing", "paid")).toHaveText(withCents(want.paid));
  await expect(fig(page, "money-standing", "outstanding")).toHaveText(withCents(want.outstanding));
  await page.goto(`/app/${w}/plan/budget/bookings`);
  await expect(fig(page, "bookings-standing", "paid")).toHaveText(want.paid);
  await expect(fig(page, "bookings-standing", "outstanding")).toHaveText(want.outstanding);
  await expect(page.getByTestId("bookings-standing").locator("[data-figure]")).toHaveCount(2);
}

async function noOverflow(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(0);
}

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(r.violations).toEqual([]);
}

test("Money leads with the next confirmed payment; Money, Budget and Bookings agree", async ({
  page,
}) => {
  const f = await fixture("money-lead");
  await signInViaUi(page, f.owner);

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${f.w}/money`);
    const next = page.getByTestId("next-payment");
    await expect(next.getByRole("heading", { name: "Past due" })).toBeVisible();
    await expect(page.getByTestId("next-payment-amount")).toHaveText("$1,000");
    await expect(next).toContainText("Garden House · Deposit");
    await expect(next).toContainText(/Was due/);
    // The next payment comes before the figures, and both before the tools list.
    const order = await page.evaluate(() =>
      ["next-payment", "money-standing"].map(
        (id) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect().top,
      ),
    );
    expect(order[0]).toBeLessThan(order[1]!);
    await expect(next.getByRole("link", { name: "Open the booking Garden House" })).toHaveAttribute(
      "href",
      `/app/${f.w}/plan/budget/bookings/${f.garden}`,
    );
    // Then the next two, by date.
    await expect(next.getByRole("listitem")).toHaveText([
      /Bloom Studio · In full\s*\$3,000 · Due/,
      /Garden House · Balance\s*\$8,000 · Due/,
    ]);
    await noOverflow(page);
    await axe(page);
    await page.screenshot({
      path: `test-results/screenshots/money-overview-${width}.png`,
      fullPage: true,
    });
  }

  // Forecast: booked $13,000 + dinner $9,500 (officiant unknown) + 10% reserve = at least $24,750.
  await expect(fig(page, "money-standing", "forecast")).toHaveText("At least $24,750");
  await expect(
    page.getByTestId("money-standing").locator('[data-figure="forecast"]'),
  ).toContainText("At most $25,250 below your $50,000 target.");
  await expect(fig(page, "money-standing", "reserve")).toHaveText("$2,250");
  await expect(page.getByTestId("money-unknowns")).toContainText(
    "1 cost has no amount yet, so the forecast is a lower bound.",
  );

  // The same figures as pictures (ADR-080 amendment): $13,000 signed, at least $9,500 not booked
  // yet and the $2,250 reserve add up to the forecast, and a line marks the target. Paid and still
  // to pay match the figures; the categories run largest first, the officiant's never $0.
  const bar = page.getByTestId("forecast-bar");
  await expect(
    bar.getByRole("list", { name: "Parts of the forecast" }).getByRole("listitem"),
  ).toHaveText([
    /Signed bookings\s*:?\s*\$13,000/,
    /Not booked yet\s*:?\s*At least \$9,500/,
    /Reserve\s*:?\s*\$2,250/,
  ]);
  await expect(bar.locator("[data-part]")).toHaveCount(3);
  await expect(bar.getByTestId("forecast-bar-target")).toBeAttached();
  await expect(bar).toContainText("The line marks your $50,000 target.");
  const paying = page.getByTestId("payment-bar");
  await expect(paying).toContainText(/Paid\s*:?\s*\$1,000/);
  await expect(paying).toContainText(/Still to pay\s*:?\s*\$12,000/);
  await expect(page.getByTestId("money-category")).toHaveText([
    /^Venue\s*:?\s*\$10,000/,
    /^Catering\s*:?\s*\$9,500/,
    /^Flowers\s*:?\s*\$3,000/,
    /^Ceremony\s*:?\s*Not known yet/,
  ]);

  await page.getByRole("link", { name: "See the costs" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${f.w}/plan/budget#cats$`));

  await reconcile(page, f.w, {
    forecast: "At least $24,750",
    paid: "$1,000",
    outstanding: "$12,000",
  });
  // The bookings list leads with the same payment and has no in-page back link.
  await expect(page.getByTestId("next-payment-amount")).toHaveText("$1,000");
  await expect(page.getByRole("link", { name: "Back to your budget" })).toHaveCount(0);
});

test("count change, amendment, refund and cancellation: the three pages stay reconciled", async ({
  page,
}) => {
  const f = await fixture("money-trace");
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 390, height: 900 });

  // 1. Count change: 100 → 120 guests re-prices the unbooked dinner only ($9,500 → $11,400).
  await withSuperuser((db) =>
    db.query("update public.weddings set target_guest_count = 120 where id = $1", [f.w]),
  );
  // $13,000 booked + $11,400 = $24,400, + $2,440 reserve.
  await reconcile(page, f.w, {
    forecast: "At least $26,840",
    paid: "$1,000",
    outstanding: "$12,000",
  });

  // 2. Amendment: the review compares the current version with the new one before saving.
  await page.goto(`/app/${f.w}/plan/budget/bookings/${f.garden}/amend`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Amend Garden House");
  await page.getByLabel(/^Total you're committing to/).fill("11000");
  await page
    .getByLabel(/^Amount \(USD\)/)
    .first()
    .fill("11000");
  const review = page.getByTestId("booking-review");
  await expect(review.getByTestId("review-current")).toHaveText("$10,000.00");
  await expect(review.getByTestId("review-total")).toHaveText("$11,000.00");
  await expect(review.getByTestId("review-paid")).toHaveText("$1,000.00");
  await expect(review.getByTestId("review-still")).toHaveText("$10,000.00");
  const checks = page.getByTestId("booking-checks");
  await expect(checks).toContainText(
    "The total changes from $10,000.00 to $11,000.00, $1,000.00 more.",
  );
  await expect(checks).toContainText(
    "The $1,000.00 you've recorded as paid moves to the new version.",
  );
  await expect(checks).toContainText("Still to pay: $9,000.00 → $10,000.00.");
  await expect(checks).toContainText("stays in the history");
  // The due dates add up to $10,000, $1,000 short of the new total: said, not blocked.
  await expect(checks).toContainText("$1,000.00 of the total has no due date yet.");
  await expect(page.getByRole("heading", { name: "Review and save" })).toBeVisible();
  await axe(page);
  await noOverflow(page);
  await page.getByLabel(/signed or explicitly agreed/).check();
  await page.getByRole("button", { name: "Save the amended booking" }).click();
  await expect(page).toHaveURL(/\/plan\/budget\/bookings\/[0-9a-f-]+$/);
  const amended = page.url().split("/").pop()!;
  expect(amended).not.toBe(f.garden);
  await reconcile(page, f.w, {
    forecast: "At least $27,940", // +$1,000 booked, +$100 reserve
    paid: "$1,000",
    outstanding: "$13,000",
  });

  // 3. Refund: the tray reviews what it records; one above what's paid is flagged first.
  await page.goto(`/app/${f.w}/plan/budget/bookings/${amended}`);
  await command(page, "Record a refund");
  const tray = page.getByRole("dialog", { name: "Record a refund" });
  const impact = tray.getByTestId(`refund-${amended}-impact`);
  await expect(impact).toContainText("Enter the amount to see what it changes.");
  await tray.getByLabel(/^Amount \(USD\)/).fill("2000");
  await expect(impact).toContainText("That's more than the $1,000.00 recorded as paid");
  await tray.getByLabel(/^Amount \(USD\)/).fill("500");
  await expect(impact).toContainText("Paid so far: $1,000.00 → $500.00.");
  await expect(impact).toContainText("Still to pay: $10,000.00 → $10,500.00.");
  await expect(impact).toContainText(
    "This only records money that already moved. Nothing is sent.",
  );
  await axe(page);
  await tray.getByRole("button", { name: "Record this" }).click();
  await expect(tray).toBeHidden();
  await reconcile(page, f.w, {
    forecast: "At least $27,940",
    paid: "$500",
    outstanding: "$13,500",
  });
  // The past-due deposit grew back to $1,500 after the refund.
  await expect(page.getByTestId("next-payment-amount")).toHaveText("$1,500");

  // 4. Cancellation with the amount unknown: held in the forecast, never owed or due.
  await page.goto(`/app/${f.w}/plan/budget/bookings/${f.bloom}`);
  await command(page, "Cancel this booking");
  const cancel = page.getByRole("dialog", { name: /Cancel the booking with Bloom Studio/ });
  await cancel.getByRole("radio", { name: /Not known yet/ }).check();
  await cancel.getByRole("button", { name: "Cancel the booking" }).click();
  await expect(page.getByText("Booking cancelled. Nothing was sent to them.")).toBeVisible();
  // Bloom's $3,000 is held (its cost is free again, so its $3,000 estimate counts too, as before).
  await reconcile(page, f.w, {
    forecast: "At least $31,240",
    paid: "$500",
    outstanding: "$10,500",
  });
  await page.goto(`/app/${f.w}/money`);
  await expect(page.getByTestId("money-unknowns")).toContainText(
    "Cancellation amount not confirmed: $3,000 is held in the forecast, not owed.",
  );
  // Bloom's installment is no longer due anywhere.
  await expect(page.getByTestId("next-payment")).not.toContainText("Bloom Studio");
  await page.getByRole("link", { name: "Review the cancellation" }).click();
  await expect(page).toHaveURL(new RegExp(`/plan/budget/bookings/${f.bloom}$`));

  // Confirmed at $500 with nothing paid: $500 becomes confirmed outstanding; the unknown goes.
  await page.getByRole("button", { name: "Review cancellation" }).click();
  const owed = page.getByRole("dialog", { name: "Review cancellation" });
  await owed.getByLabel(/^Still owed or kept/).fill("500");
  await owed.getByRole("button", { name: "Save", exact: true }).click();
  await expect(owed).toBeHidden();
  await reconcile(page, f.w, {
    forecast: "At least $28,490",
    paid: "$500",
    outstanding: "$11,000",
  });
  await expect(page.getByTestId("money-unknowns")).toHaveCount(1); // the officiant only
  await expect(page.getByTestId("money-unknowns")).not.toContainText("Cancellation");
});

test("budget rows: compact categories and costs with contextual actions; a viewer gets none", async ({
  page,
  browser,
}) => {
  const f = await fixture("money-rows");
  await signInViaUi(page, f.owner);

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${f.w}/plan/budget`);
    await expect(page.getByRole("button", { name: "Add a cost" })).toBeVisible();
    await noOverflow(page);
    await axe(page);
  }

  // Page actions: Add a category and the target, not on the page's face.
  await page.getByRole("button", { name: "Budget actions" }).click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Add a category",
    "Change your budget target",
  ]);
  await page.keyboard.press("Escape");

  // A booked cost shows its booked amount and goes to its booking; it can't be removed here.
  const venueFee = page.getByTestId("budget-cost").filter({ hasText: "Venue fee" });
  await expect(venueFee.getByTestId("budget-cost-amount")).toHaveText("$10,000.00");
  await expect(venueFee).toContainText("Booked");
  // A booked cost takes its amount from the booking, so it has no in-place edit (RF-07C).
  await expect(venueFee.getByRole("button", { name: /^Change the amount/ })).toHaveCount(0);
  await venueFee.getByRole("button", { name: "More actions for Venue fee" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Open the booking", "Edit cost"]);
  await page.keyboard.press("Escape");
  await expect(venueFee.getByRole("button", { name: "More actions for Venue fee" })).toBeFocused();

  // An unbooked cost: Edit, then Remove set apart, with its consequence before confirming.
  const dinner = page.getByTestId("budget-cost").filter({ hasText: "Dinner" });
  await expect(dinner.getByTestId("budget-cost-amount")).toHaveText("$9,500.00");
  await dinner.getByRole("button", { name: "More actions for Dinner" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Edit cost", "Remove cost"]);
  await page.getByRole("menuitem", { name: "Remove cost" }).click();
  const remove = page.getByRole("dialog", { name: "Remove “Dinner”?" });
  await expect(remove).toContainText("its estimate stops counting in the forecast");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("budget-cost").filter({ hasText: "Dinner" })).toHaveCount(1);

  // A category with costs explains why it can't go yet.
  await page.getByRole("button", { name: "More actions for Ceremony" }).click();
  await page.getByRole("menuitem", { name: "Remove category" }).click();
  const removeCat = page.getByRole("dialog", { name: "Remove “Ceremony”?" });
  await expect(removeCat).toContainText("Move or remove its costs first");
  await expect(removeCat.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Breakdown: booked + not booked = planned costs; + reserve = forecast.
  await page.getByText("How the forecast is built").click();
  const breakdown = page.locator("details", { hasText: "How the forecast is built" });
  const row = (label: string) =>
    breakdown
      .locator("dt", { hasText: new RegExp(`^${label}$`) })
      .locator("xpath=following-sibling::dd[1]");
  await expect(row("Signed bookings")).toHaveText("$13,000.00");
  await expect(row("Not booked yet")).toHaveText("At least $9,500.00");
  await expect(row("Planned costs")).toHaveText("At least $22,500.00");
  await expect(row("Reserve")).toHaveText("$2,250.00");

  // A viewer: no page actions, no edits; only the way to a booked cost's booking.
  const viewer = await appUser("money-viewer");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      f.w,
      viewer.id,
    ]),
  );
  const ctx = await browser.newContext({ viewport: { width: 320, height: 800 } });
  const vp = await ctx.newPage();
  await signInViaUi(vp, viewer);
  await vp.goto(`/app/${f.w}/plan/budget`);
  await expect(vp.getByRole("button", { name: /Add a cost|Budget actions/ })).toHaveCount(0);
  await expect(
    vp.getByRole("button", { name: /^More actions for (Dinner|Ceremony|Venue)$/ }),
  ).toHaveCount(0);
  await vp.getByRole("button", { name: "More actions for Venue fee" }).click();
  // The phone sheet: an ordinary link to the booking, nothing else.
  await expect(vp.getByRole("link", { name: "Open the booking", exact: true })).toBeVisible();
  await expect(vp.getByRole("button", { name: /Edit cost|Remove cost/ })).toHaveCount(0);
  await ctx.close();
});
