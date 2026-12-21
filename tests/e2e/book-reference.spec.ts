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

// RD-06B: Record a booking in sections, with a summary and a review before the one Record action.
// Synthetic fixture: Garden House (venue) with a complete $10,000 "Saturday package" quote, and a
// planned $9,000 "Venue fee" cost that already has $1,000 recorded against it.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) throw new Error("CI must provide the local Supabase stack");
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

const count = (sql: string, params: unknown[]) =>
  withSuperuser(async (db) => Number((await db.query(sql, params)).rows[0]?.v));
const bookings = (wedding: string) =>
  count("select count(*)::int as v from public.commitments where wedding_id=$1", [wedding]);

const figure = (page: Page, label: string) =>
  page
    .locator("dt", { hasText: new RegExp(`^${label}$`) })
    .locator("xpath=following-sibling::dd[1]");

async function fixture(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, {
    name: "Booking",
    guests: 100,
    budgetMinor: 5_000_000,
  });
  const category = await rpc<string>(owner, "create_budget_category", {
    p_wedding: wedding,
    p_name: "Venue",
  });
  const item = await rpc<string>(owner, "create_budget_item", {
    p_wedding: wedding,
    p_category: category,
    p_name: "Venue fee",
    p_amount_minor: 900_000,
  });
  await rpc(owner, "record_payment", {
    p_wedding: wedding,
    p_kind: "charge",
    p_amount_minor: 100_000,
    p_paid_on: "2026-11-01",
    p_item: item,
  });
  const candidate = await rpc<string>(owner, "create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Garden House",
  });
  const proposal = await rpc<string>(owner, "create_proposal", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_title: "Saturday package",
  });
  await rpc(owner, "add_proposal_line", {
    p_wedding: wedding,
    p_proposal: proposal,
    p_expected_version: 1,
    p_description: "Venue hire",
    p_cost_mode: "fixed",
    p_required: true,
    p_amount_minor: 1_000_000,
  });
  return { owner, wedding, category, item, candidate, proposal };
}

const review = (page: Page) => page.getByTestId("booking-review");
const checks = (page: Page) => page.getByTestId("booking-checks");
const total = (page: Page) => page.getByLabel(/^Total you're committing to/);

async function noOverflowAndAxe(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);
}

test("quote-based entry: sections, summaries, earlier payments and a deposit reviewed, then recorded", async ({
  page,
}) => {
  const f = await fixture("book-quote");
  await signInViaUi(page, f.owner);
  const url = `/app/${f.wedding}/discover/${f.candidate}/book?proposal=${f.proposal}`;

  // Phone: four numbered sections, a compact summary that opens, no desktop aside.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Record your booking with Garden House",
  );
  for (const name of ["The agreement", "Your budget", "Schedule and payments"]) {
    await expect(page.getByRole("group", { name })).toBeVisible();
  }
  await expect(page.getByRole("region", { name: "Review and record" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Booking summary" })).toBeHidden();
  const compact = page.getByTestId("booking-summary-compact");
  await expect(compact).toContainText("Summary · $10,000.00 total · Ready to review");
  // The quote prefilled the total and the matching cost.
  await expect(total(page)).toHaveValue("10000");
  await expect(page.getByLabel("Which planned cost?")).toHaveValue(f.item);
  await compact.locator("summary").click();
  await expect(compact.getByText("Replaces Venue · Venue fee")).toBeVisible();
  await expect(compact.getByText("No due dates · $1,000.00 paid")).toBeVisible();
  await noOverflowAndAxe(page);

  // The $1,000 recorded on the planned cost is shown before anything is recorded.
  await expect(review(page).getByTestId("review-moved")).toHaveText("$1,000.00");
  await expect(review(page).getByTestId("review-paid")).toHaveText("$1,000.00");
  await expect(review(page).getByTestId("review-still")).toHaveText("$9,000.00");
  await expect(checks(page)).toContainText(
    "$1,000.00 already recorded on Venue · Venue fee moves to this booking.",
  );

  // A total that differs from the quote is named; a schedule and a deposit feed the review.
  await total(page).fill("10500");
  await expect(checks(page)).toContainText(
    "That's $500.00 more than the quote's $10,000.00. Use the figure in your contract.",
  );
  await page.getByLabel("Due date 1").fill("2027-01-15");
  await page
    .getByLabel(/^Amount due/)
    .first()
    .fill("2500");
  await page.getByLabel("Label").first().fill("Deposit");
  await page.getByLabel("Due date 2").fill("2027-05-08");
  await page
    .getByLabel(/^Amount due/)
    .nth(1)
    .fill("8000");
  await page.getByLabel(/^Amount paid/).fill("1000");
  await page.getByLabel("How you paid").fill("Check");
  await expect(review(page).getByTestId("review-deposit")).toHaveText("$1,000.00");
  await expect(review(page).getByTestId("review-paid")).toHaveText("$2,000.00");
  await expect(review(page).getByTestId("review-still")).toHaveText("$8,500.00");
  await expect(review(page).getByTestId("review-next")).toHaveText(
    "Next payment: $500.00 (Deposit) due January 15, 2027.",
  );
  // Both the planned cost's payment and a deposit: maybe the same money twice.
  await expect(checks(page)).toContainText(
    "You've also recorded $1,000.00 on the planned cost. If that was this payment, clear Amount paid so it's counted once.",
  );
  await expect(compact).toContainText("1 thing to check");

  // Revisit: Change jumps back to the budget; switching to a new cost and back keeps the input.
  await review(page).getByRole("link", { name: "Change your budget" }).click();
  await expect(page).toHaveURL(/#.+-budget$/);
  await page.getByRole("radio", { name: /Add it as a new cost/ }).check();
  await page.getByLabel("Cost name").fill("Garden House hire");
  await expect(review(page)).toContainText("New cost in Venue");
  await expect(review(page).getByTestId("review-moved")).toHaveCount(0);
  await page.getByRole("radio", { name: /It replaces a cost I planned/ }).check();
  await expect(page.getByLabel("Which planned cost?")).toHaveValue(f.item);
  await expect(total(page)).toHaveValue("10500");
  await expect(page.getByLabel(/^Amount paid/)).toHaveValue("1000");
  await page.getByRole("radio", { name: /Add it as a new cost/ }).check();
  await expect(page.getByLabel("Cost name")).toHaveValue("Garden House hire");
  await page.getByRole("radio", { name: /It replaces a cost I planned/ }).check();

  // Resolve the double entry and record.
  await page.getByLabel(/^Amount paid/).fill("");
  await page.getByLabel("How you paid").fill("");
  await page
    .getByLabel(/^Amount due/)
    .nth(1)
    .fill("8000");
  await expect(checks(page)).not.toContainText("counted once");
  await expect(review(page).getByTestId("review-paid")).toHaveText("$1,000.00");
  await expect(review(page).getByTestId("review-still")).toHaveText("$9,500.00");

  // Desktop: the same summary beside the form.
  await page.setViewportSize({ width: 1280, height: 800 });
  const aside = page.getByRole("complementary", { name: "Booking summary" });
  await expect(aside).toBeVisible();
  await expect(compact).toBeHidden();
  await expect(aside).toContainText("$10,500.00 total");
  await expect(aside.getByTestId("review-still")).toHaveText("$9,500.00");
  const box = await aside.boundingBox();
  const form = await total(page).boundingBox();
  expect(box && form && box.x > form.x + form.width).toBe(true);
  await noOverflowAndAxe(page);

  await page.getByLabel(/signed or explicitly agreed/).check();
  await page.getByRole("button", { name: "Record booking", exact: true }).click();

  // The booking shows what the review promised.
  await page.waitForURL(/\/plan\/budget\/bookings\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Garden House · Saturday package" }),
  ).toBeVisible();
  await expect(figure(page, "Contract")).toHaveText("$10,500.00");
  await expect(figure(page, "Paid so far")).toHaveText("$1,000.00");
  await expect(figure(page, "Still to pay")).toHaveText("$9,500.00");
  expect(await bookings(f.wedding)).toBe(1);
  // The record is celebrated once (RF-05D), the note the server left is cleared, and a reload
  // does not repeat it. "Recorded" says nothing about money having moved.
  await expect(page.getByTestId("celebration-status")).toHaveText(
    "Booking recorded. A real step forward.",
  );
  expect((await page.context().cookies()).filter((c) => c.name === "wg-celebrate")).toEqual([]);
  await page.reload();
  await expect(page.getByTestId("celebration-status")).toHaveText("");
});

test("direct entry: mismatched split refused with input kept; a new cost with a deposit; a double tap records once", async ({
  page,
}) => {
  const f = await fixture("book-direct");
  await rpc<string>(f.owner, "create_budget_item", {
    p_wedding: f.wedding,
    p_category: f.category,
    p_name: "Bar",
    p_amount_minor: 300_000,
  });
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/app/${f.wedding}/discover/${f.candidate}/book`);
  // No quote chosen: nothing prefilled, the review asks for the total.
  await expect(total(page)).toHaveValue("");
  await expect(checks(page)).toContainText("Enter the total from your contract.");
  await noOverflowAndAxe(page);

  await total(page).fill("10000");
  await page.getByLabel("Which planned cost?").selectOption(f.item);
  await page
    .getByLabel(/^Amount \(USD\)/)
    .first()
    .fill("9000");
  await expect(checks(page)).toContainText(
    "The costs you chose add up to $9,000.00, but the total is $10,000.00.",
  );
  // Split across a second cost that still doesn't make the total.
  await page.getByText("Split across more costs").click();
  await page.getByLabel("Cost 2").selectOption({ label: "Venue · Bar" });
  await page
    .getByLabel(/^Amount \(USD\)/)
    .nth(1)
    .fill("500");
  await expect(checks(page)).toContainText("add up to $9,500.00, but the total is $10,000.00");
  await page.getByLabel(/signed or explicitly agreed/).check();
  await page.getByRole("button", { name: "Record booking", exact: true }).click();
  await expect(page.getByText(/must add up to the total amount/).first()).toBeVisible();
  await expect(total(page)).toHaveValue("10000");
  await expect(page.getByLabel("Which planned cost?")).toHaveValue(f.item);
  expect(await bookings(f.wedding)).toBe(0);

  // Switch to a new cost with a deposit; the review shows it before recording.
  await page.getByRole("radio", { name: /Add it as a new cost/ }).check();
  await page.getByLabel(/^Amount paid/).fill("2500");
  await expect(review(page).getByTestId("review-deposit")).toHaveText("$2,500.00");
  await expect(review(page).getByTestId("review-still")).toHaveText("$7,500.00");
  await expect(checks(page)).toContainText("marked Added when you booked");
  await expect(checks(page)).not.toContainText("add up to");

  // Two quick taps: one idempotent write.
  await page.getByRole("button", { name: "Record booking", exact: true }).dblclick();
  await expect(
    page.getByRole("heading", { level: 1, name: "Garden House", exact: true }),
  ).toBeVisible();
  await expect(figure(page, "Paid so far")).toHaveText("$2,500.00");
  expect(await bookings(f.wedding)).toBe(1);
  expect(
    await count(
      "select count(*)::int as v from public.payments where wedding_id=$1 and commitment_id is not null",
      [f.wedding],
    ),
  ).toBe(1);
});

test("stale state: a booking recorded elsewhere is refused with the input kept; leaving asks first", async ({
  page,
}) => {
  const f = await fixture("book-stale");
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${f.wedding}/discover/${f.candidate}/book?proposal=${f.proposal}`);
  await page.getByLabel(/^Amount paid/).fill("750");

  // Leaving with unsaved input asks first; staying keeps everything.
  let asked = "";
  page.once("dialog", async (d) => {
    asked = d.message();
    await d.dismiss();
  });
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  expect(asked).toMatch(/Leave without recording/);
  await expect(page.getByLabel(/^Amount paid/)).toHaveValue("750");

  // Meanwhile a partner records the booking.
  await rpc(f.owner, "book_commitment", {
    p_wedding: f.wedding,
    p_candidate: f.candidate,
    p_expected_candidate_version: 1,
    p_title: "Garden House",
    p_amount_minor: 1_000_000,
    p_allocations: [{ itemId: f.item, amountMinor: 1_000_000 }],
    p_installments: [],
    p_confirmed: true,
    p_move_payments: true,
  });
  await page.getByLabel(/signed or explicitly agreed/).check();
  await page.getByRole("button", { name: "Record booking", exact: true }).click();
  // The planned cost is now covered by that booking, so the server names it on the field.
  await expect(page.getByRole("alert").filter({ hasText: "Please check" })).toBeVisible();
  await expect(page.getByText(/That cost isn't available any more/)).toBeVisible();
  await expect(total(page)).toHaveValue("10000");
  await expect(page.getByLabel(/^Amount paid/)).toHaveValue("750");
  expect(await bookings(f.wedding)).toBe(1);
  // A reload explains it's already booked and links to it.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Already booked" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the booking" })).toBeVisible();
});

test("without a quote, a saved whole-event price starts the total; a per-guest one never does", async ({
  page,
}) => {
  const f = await fixture("book-price");
  const priced = async (name: string, basis: "total" | "per_guest", minor: number) =>
    rpc<string>(f.owner, "create_candidate", {
      p_wedding: f.wedding,
      p_kind: "venue",
      p_category: "venue",
      p_name: name,
      p_price_minor: minor,
      p_price_basis: basis,
    });
  const whole = await priced("Orchard Hall", "total", 1_200_000);
  const perGuest = await priced("Hill House", "per_guest", 9_500);
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto(`/app/${f.wedding}/discover/${whole}/book`);
  await expect(total(page)).toHaveValue("12000");
  await expect(page.getByTestId("saved-price-note")).toHaveText(
    "The total starts at $12,000.00, the whole-event price you saved for Orchard Hall. Check it against your contract.",
  );
  // Still nothing is recorded until the couple confirms they signed.
  await expect(checks(page)).not.toContainText("Enter the total from your contract.");
  await noOverflowAndAxe(page);

  await page.goto(`/app/${f.wedding}/discover/${perGuest}/book`);
  await expect(total(page)).toHaveValue("");
  await expect(page.getByTestId("saved-price-note")).toHaveCount(0);
});
