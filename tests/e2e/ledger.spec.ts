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
  throw new Error("CI must provide the local Supabase stack for ledger specs");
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

/** Opens "More actions for [booking]" and chooses a command (RD-06A moved these into the menu). */
async function bookingCommand(page: Page, command: string) {
  await page.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: command, exact: true }).click();
}

const figure = (page: Page, label: string) =>
  page
    .locator("dt", { hasText: new RegExp(`^${label}$`) })
    .locator("xpath=following-sibling::dd[1]");

/** A wedding with one venue and a planned $9,000 venue cost (an estimate, not yet booked). */
async function seed(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, {
    name: "Ledger",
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
  const candidate = await rpc<string>(owner, "create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Garden House",
  });
  return { owner, wedding, item, candidate };
}

async function fillBooking(page: Page, fields: { amount?: string; confirm?: boolean } = {}) {
  await page.getByLabel(/^Total you're committing to/).fill(fields.amount ?? "10000");
  // The matching planned cost is preselected (FLOW-1).
  await expect(page.getByLabel("Which planned cost?")).toHaveValue(/.+/);
  await page.getByLabel("Which planned cost?").selectOption({ label: "Venue · Venue fee" });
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
    .fill("7500");
  if (fields.confirm !== false) await page.getByLabel(/signed or explicitly agreed/).check();
}

test("book, pay, refund: T03/T04 figures, forecast counts the booking once", async ({ page }) => {
  const { owner, wedding, candidate } = await seed("led-flow");
  await signInViaUi(page, owner);
  const base = `/app/${wedding}`;

  // T03: nothing committed before booking.
  await page.goto(`${base}/plan/budget`);
  await expect(figure(page, "Forecast")).toHaveText("$9,000.00");
  await expect(figure(page, "Paid so far")).toHaveText("$0.00");
  await expect(figure(page, "Confirmed outstanding")).toHaveText("$0.00");

  await page.goto(`${base}/discover/${candidate}`);
  await page.getByRole("link", { name: "Record a booking" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Record your booking with Garden House",
  );
  await fillBooking(page);
  await page.getByRole("button", { name: "Record booking", exact: true }).click();

  // Lands on the booking.
  await expect(
    page.getByRole("heading", { level: 1, name: "Garden House", exact: true }),
  ).toBeVisible();
  await expect(figure(page, "Contract")).toHaveText("$10,000.00");
  await expect(figure(page, "Paid so far")).toHaveText("$0.00");
  await expect(figure(page, "Still to pay")).toHaveText("$10,000.00");
  await expect(page.getByText("Deposit · January 15, 2027")).toBeVisible();

  // Pay $2,500, then a $500 refund.
  // What's next leads with the deposit and the next kind to choose (FLOW-2).
  const next = page.getByTestId("whats-next");
  await expect(next).toContainText("Record your deposit");
  await expect(next).toContainText("Add your events");
  await expect(page.getByTestId("next-payment")).toContainText("$2,500.00 due January 15, 2027");
  await page.getByRole("button", { name: "Record a payment", exact: true }).click();
  let form = page.getByRole("dialog", { name: "Record a payment or refund" });
  await form.getByLabel(/^Amount/).fill("2500");
  await form.getByLabel("How you paid").fill("Check");
  await form.getByRole("button", { name: "Record this" }).click();
  await expect(page.getByText("Payment recorded.")).toBeVisible();
  await expect(form).toBeHidden();
  await expect(figure(page, "Paid so far")).toHaveText("$2,500.00");
  await expect(next).not.toContainText("Record your deposit");
  await page.getByRole("button", { name: "Record a payment", exact: true }).click();
  form = page.getByRole("dialog", { name: "Record a payment or refund" });
  await form.getByLabel("What happened?").selectOption("refund");
  await form.getByLabel(/^Amount/).fill("500");
  await form.getByRole("button", { name: "Record this" }).click();
  await expect(page.getByText("Refund recorded.")).toBeVisible();
  await expect(figure(page, "Paid so far")).toHaveText("$2,000.00");
  await expect(figure(page, "Still to pay")).toHaveText("$8,000.00");

  // The vendor shows as booked, and the budget counts the booking once.
  await page.goto(`${base}/discover/${candidate}`);
  await expect(page.getByText("Booked", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "See the booking and payments" })).toBeVisible();
  await page.goto(`${base}/plan/budget`);
  await expect(figure(page, "Forecast")).toHaveText("$10,000.00");
  await expect(figure(page, "Paid so far")).toHaveText("$2,000.00");
  await expect(figure(page, "Confirmed outstanding")).toHaveText("$8,000.00");
  await expect(page.getByText("Booked", { exact: true })).toBeVisible();
  await page.goto(`${base}/plan/budget/bookings`);
  const booking = page.getByTestId("bookings-collection").getByRole("listitem").first();
  await expect(booking.getByRole("definition")).toContainText(["$2,000", "$8,000"]);
  await page.goto(`${base}/money`);
  // Money shows the same figures as the budget (RD-06C).
  await expect(figure(page, "Forecast")).toHaveText("$10,000");
  await expect(figure(page, "Paid so far")).toHaveText("$2,000");
  await expect(figure(page, "Confirmed outstanding")).toHaveText("$8,000");
});

test("an unconfirmed or unbalanced booking is refused with the input kept, and records nothing", async ({
  page,
}) => {
  const { owner, wedding, candidate } = await seed("led-invalid");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/${candidate}/book`);
  await fillBooking(page, { confirm: false });
  await page.getByRole("button", { name: "Record booking", exact: true }).click();
  await expect(page.getByText(/Confirm that this is signed or agreed/)).toBeVisible();
  await expect(page.getByLabel(/^Total you're committing to/)).toHaveValue("10000");

  await page.getByLabel(/signed or explicitly agreed/).check();
  await page
    .getByLabel(/^Amount \(USD\)/)
    .first()
    .fill("9000"); // first cost's amount
  await page.getByRole("button", { name: "Record booking", exact: true }).click();
  await expect(page.getByText(/must add up to the total amount/)).toBeVisible();
  expect(
    await scalar("select count(*)::int as v from public.commitments where wedding_id=$1", [
      wedding,
    ]),
  ).toBe(0);
  expect(await scalar("select stage as v from public.candidates where id=$1", [candidate])).toBe(
    "saved",
  );
});

test("amending keeps the old version and the payments; voiding a mistake stops it counting", async ({
  page,
}) => {
  const { owner, wedding, item, candidate } = await seed("led-amend");
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "Venue contract",
    p_amount_minor: 1_000_000,
    p_allocations: [{ itemId: item, amountMinor: 1_000_000 }],
    p_installments: [{ dueOn: "2027-01-15", amountMinor: 1_000_000 }],
    p_confirmed: true,
  });
  await rpc(owner, "record_payment", {
    p_wedding: wedding,
    p_kind: "charge",
    p_amount_minor: 250_000,
    p_paid_on: "2026-01-02",
    p_commitment: commitment,
  });
  await rpc(owner, "record_payment", {
    p_wedding: wedding,
    p_kind: "charge",
    p_amount_minor: 100,
    p_paid_on: "2026-01-03",
    p_commitment: commitment,
  });
  await signInViaUi(page, owner);
  const detail = `/app/${wedding}/plan/budget/bookings/${commitment}`;
  await page.goto(detail);

  // Void the $1.00 entry typed by mistake.
  const mistake = page.getByRole("listitem").filter({ hasText: "$1.00" });
  await mistake.getByText("Entered by mistake?").click();
  await mistake.getByLabel("Why was this a mistake?").fill("Typo");
  await mistake.getByRole("button", { name: "Mark as entered by mistake" }).click();
  await expect(figure(page, "Paid so far")).toHaveText("$2,500.00");
  await expect(page.getByText("Entered by mistake", { exact: true })).toBeVisible();

  // Amend to $11,000.
  await bookingCommand(page, "Amend this booking");
  await expect(page.getByLabel(/^Total you're committing to/)).toHaveValue("10000");
  await page.getByLabel(/^Total you're committing to/).fill("11000");
  await page.getByLabel("Which planned cost?").selectOption({ label: "Venue · Venue fee" });
  await page
    .getByLabel(/^Amount \(USD\)/)
    .first()
    .fill("11000");
  await page
    .getByLabel(/^Amount due/)
    .first()
    .fill("11000");
  await page.getByLabel(/signed or explicitly agreed/).check();
  await page.getByRole("button", { name: "Save the amended booking" }).click();
  await expect(figure(page, "Contract")).toHaveText("$11,000.00");
  await expect(figure(page, "Paid so far")).toHaveText("$2,500.00");
  const history = page.getByRole("region", { name: "History" });
  await expect(history.getByRole("heading", { name: "Earlier versions" })).toBeVisible();
  // The earlier version keeps its history and leads back to the current one.
  await history.getByRole("link", { name: "Venue contract" }).click();
  await expect(page.getByTestId("booking-status")).toContainText("Replaced");
  await expect(page.getByTestId("booking-closed")).toContainText("no longer counts");
  await expect(page.getByRole("button", { name: /^More actions for / })).toHaveCount(0);
  await page.getByRole("link", { name: "See the current booking" }).first().click();
  await expect(figure(page, "Contract")).toHaveText("$11,000.00");
  expect(
    await scalar(
      "select count(*)::int as v from public.commitments where wedding_id=$1 and status='active'",
      [wedding],
    ),
  ).toBe(1);
  await page.goto(`/app/${wedding}/plan/budget`);
  await expect(figure(page, "Forecast")).toHaveText("$11,000.00");
});

test("a viewer sees bookings read-only and a non-member gets a 404", async ({ page, browser }) => {
  const { owner, wedding, item, candidate } = await seed("led-roles");
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "Venue contract",
    p_amount_minor: 1_000_000,
    p_allocations: [{ itemId: item, amountMinor: 1_000_000 }],
    p_installments: [],
    p_confirmed: true,
  });
  const viewer = await appUser("led-viewer");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/plan/budget/bookings/${commitment}`);
  await expect(page.getByRole("heading", { level: 1, name: "Venue contract" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record a payment" })).toHaveCount(0);
  await expect(page.getByTestId("whats-next")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Amend this booking" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^More actions for / })).toHaveCount(0);
  await page.goto(`/app/${wedding}/discover/${candidate}/book`);
  await expect(
    page.getByText(/only the workspace owner or partner can record a booking/),
  ).toBeVisible();

  const outsider = await appUser("led-outsider");
  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await signInViaUi(p2, outsider);
  const res = await p2.goto(`/app/${wedding}/plan/budget/bookings/${commitment}`);
  expect(res?.status()).toBe(404);
  await ctx.close();
});

test("ledger pages pass axe and reflow at 320px and 1280px", async ({ page }) => {
  const { owner, wedding, item, candidate } = await seed("led-a11y");
  const other = await rpc<string>(owner, "create_candidate", {
    p_wedding: wedding,
    p_kind: "vendor",
    p_category: "photographer",
    p_name: "A photographer whose name is long enough to need wrapping on a phone screen",
  });
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "A venue contract with a rather long title to test wrapping on a narrow phone",
    p_amount_minor: 1_000_000,
    p_allocations: [{ itemId: item, amountMinor: 1_000_000 }],
    p_installments: [
      { dueOn: "2026-01-15", amountMinor: 250_000, label: "Deposit" },
      { dueOn: "2027-05-08", amountMinor: 500_000 },
    ],
    p_confirmed: true,
  });
  await rpc(owner, "record_payment", {
    p_wedding: wedding,
    p_kind: "charge",
    p_amount_minor: 100_000,
    p_paid_on: "2026-01-02",
    p_commitment: commitment,
    p_method: "Check",
  });
  await signInViaUi(page, owner);
  const pages = [
    ["book", `/app/${wedding}/discover/${other}/book`],
    ["bookings", `/app/${wedding}/plan/budget/bookings`],
    ["booking", `/app/${wedding}/plan/budget/bookings/${commitment}`],
    ["booking-amend", `/app/${wedding}/plan/budget/bookings/${commitment}/amend`],
  ] as const;
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [name, path] of pages) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations.map((x) => `${name}@${width}: ${x.id}`)).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${name}@${width} overflow`).toBeLessThanOrEqual(0);
      await page.screenshot({
        path: `test-results/screenshots/${width}/ledger-${name}.png`,
        fullPage: true,
      });
    }
  }
});

test("FLOW-1: book with no budget yet, record the deposit, and find the labelled cost", async ({
  page,
}) => {
  const owner = await appUser("led-nobudget");
  const wedding = await createWedding(owner, { name: "Ledger", guests: 100 });
  const quote = await rpc<string>(owner, "create_candidate", {
    p_wedding: wedding,
    p_kind: "vendor",
    p_category: "photographer",
    p_name: "Lens & Light",
  });
  await signInViaUi(page, owner);
  const base = `/app/${wedding}`;
  await page.goto(`${base}/discover/${quote}/book`);
  // The breadcrumb names the record.
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).last()).toContainText(
    "Lens & Light",
  );
  // No planned costs: the booking creates its own, named and filed for the couple.
  await expect(page.getByLabel("Cost name")).toHaveValue("Lens & Light");
  await expect(page.getByLabel("Budget category")).toHaveValue("Photography and video");
  await page.getByLabel(/^Total you're committing to/).fill("4000");
  await page.getByLabel("Due date 1").fill("2027-03-01");
  await page
    .getByLabel(/^Amount due/)
    .first()
    .fill("1000");
  await expect(page.getByTestId("schedule-total")).toHaveText(
    "Scheduled $1,000.00 of $4,000.00. $3,000.00 has no due date yet.",
  );
  await page
    .getByLabel(/^Amount due/)
    .nth(1)
    .fill("3000");
  await page.getByLabel("Due date 2").fill("2027-06-01");
  await expect(page.getByTestId("schedule-total")).toContainText("That's the whole total.");
  await page.getByLabel(/^Amount paid/).fill("500");
  await page.getByLabel("How you paid").fill("Check");
  await page.getByLabel(/signed or explicitly agreed/).check();
  await page.getByRole("button", { name: "Record booking", exact: true }).click();

  await expect(
    page.getByRole("heading", { level: 1, name: "Lens & Light", exact: true }),
  ).toBeVisible();
  await expect(figure(page, "Paid so far")).toHaveText("$500.00");
  await expect(figure(page, "Still to pay")).toHaveText("$3,500.00");

  await page.goto(`${base}/plan/budget`);
  await expect(page.getByText("Added when you booked")).toBeVisible();
  await expect(figure(page, "Forecast")).toHaveText("$4,000.00");
  expect(
    await scalar(
      "select count(*)::int as v from public.budget_items where wedding_id=$1 and origin='booking'",
      [wedding],
    ),
  ).toBe(1);

  // A booked vendor can't be removed while its booking is active.
  const { error } = await owner.client.rpc("archive_candidate", {
    p_wedding: wedding,
    p_candidate: quote,
    p_expected_version: 2,
  });
  expect(error?.message).toMatch(/booked/);

  // With an unrelated planned cost, both choices show; nothing matches a florist.
  const attire = await rpc<string>(owner, "create_budget_category", {
    p_wedding: wedding,
    p_name: "Attire and beauty",
  });
  await rpc(owner, "create_budget_item", {
    p_wedding: wedding,
    p_category: attire,
    p_name: "Dress",
    p_amount_minor: 200_000,
  });
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const other = await rpc<string>(owner, "create_candidate", {
      p_wedding: wedding,
      p_kind: "vendor",
      p_category: "florist",
      p_name: `Bloom ${width}`,
    });
    await page.goto(`${base}/discover/${other}/book`);
    await expect(page.getByRole("radio", { name: /It replaces a cost I planned/ })).toBeVisible();
    // The florist has no matching planned cost, so a new cost is the default.
    await expect(page.getByRole("radio", { name: /Add it as a new cost/ })).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `test-results/screenshots/flow1-book-${width}.png`,
      fullPage: true,
    });
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
  }
});

test("FLOW-2: what's next after booking a venue, and the contract kept with the booking", async ({
  page,
}) => {
  const { owner, wedding, item, candidate } = await seed("led-next");
  const reception = await rpc<string>(owner, "create_event", {
    p_wedding: wedding,
    p_event: { name: "Reception", kind: "reception" },
  });
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "Garden House",
    p_amount_minor: 1_000_000,
    p_allocations: [{ itemId: item, amountMinor: 1_000_000 }],
    p_installments: [{ dueOn: "2027-01-15", amountMinor: 1_000_000 }],
    p_confirmed: true,
  });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/plan/budget/bookings/${commitment}`);
  const next = page.getByTestId("whats-next");
  await expect(next).toContainText("Record your deposit");
  await expect(next).toContainText("Keep the contract here");
  await expect(next).toContainText("Make it the place for Reception");
  await expect(next).toContainText("Next to choose: Photographer");
  await expect(next.getByRole("link", { name: "Open the event" })).toHaveAttribute(
    "href",
    `/app/${wedding}/plan/events/${reception}`,
  );

  await next.getByRole("button", { name: "Upload the contract" }).click();
  const tray = page.getByRole("dialog", { name: "Upload the contract" });
  await expect(tray.getByLabel("What kind of document?")).toHaveValue("contract");
  await tray.getByLabel(/^File/).setInputFiles({
    name: "garden-house-contract.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF"),
  });
  await tray.getByRole("button", { name: "Upload document" }).click();
  await expect(tray).toBeHidden();
  await expect(next).not.toContainText("Keep the contract here");
  await expect(page.getByRole("region", { name: "Documents" })).toContainText(
    "garden-house-contract",
  );

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `test-results/screenshots/flow2-booking-${width}.png`,
      fullPage: true,
    });
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
  }
});

test("FLOW-3: a payment due on the schedule reaches Needs attention, Home and the calendar", async ({
  page,
}) => {
  const { owner, wedding, item, candidate } = await seed("led-due");
  await rpc<string>(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "Garden House",
    p_amount_minor: 1_000_000,
    p_allocations: [{ itemId: item, amountMinor: 1_000_000 }],
    p_installments: [
      { dueOn: "2026-01-15", amountMinor: 250_000, label: "Deposit" },
      { dueOn: "2099-05-08", amountMinor: 750_000, label: "Balance" },
    ],
    p_confirmed: true,
  });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}`);
  // The overdue deposit leads Next up (RD-03A) and is counted, not repeated, in Needs attention.
  const lead = page.getByRole("region", { name: "Next up" }).getByTestId("next-up-lead");
  await expect(lead).toContainText(/Deposit for Garden House is \d+ days overdue/);
  await expect(page.getByRole("region", { name: "Needs attention" })).toContainText(
    "1 thing needs you. It's in Next up.",
  );
  await expect(page.getByRole("main")).not.toContainText("Balance for Garden House");

  const ics = await (await page.request.get(`/app/${wedding}/plan/calendar.ics`)).text();
  expect(ics).toContain("SUMMARY:Payment due: Deposit · Garden House");
  expect(ics).toContain("DTSTART;VALUE=DATE:20260115");
  expect(ics).toContain("$2\\,500.00 still to pay");
});

test("FLOW-4: Home shows the planning journey above Next up and follows real progress", async ({
  page,
}) => {
  const { owner, wedding, item, candidate } = await seed("led-journey");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}`);
  const strip = page.getByTestId("home-journey");
  // The steps open on demand (RD-03A); the summary shows the count and the current step.
  await strip.getByText("All steps").click();
  const step = (name: string) => strip.getByRole("listitem").filter({ hasText: name });
  // Budget and guest count set, so the events come next (ADR-074), not the date; the saved venue
  // is counted, nothing invented.
  await expect(step("The basics")).toContainText("Budget and guest count are set.");
  await expect(step("Your events")).toHaveAttribute("aria-current", "step");
  await expect(step("Your venue and date")).toContainText("1 venue saved.");
  await expect(step("Paying")).toContainText("Payments start once you book.");

  await rpc(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "Garden House",
    p_amount_minor: 1_000_000,
    p_allocations: [{ itemId: item, amountMinor: 1_000_000 }],
    p_installments: [{ dueOn: "2026-01-15", amountMinor: 250_000, label: "Deposit" }],
    p_confirmed: true,
  });
  await page.reload();
  await expect(strip).toContainText("Now: Paying");
  await strip.getByText("All steps").click();
  await expect(step("Your venue")).toContainText("Booked: Garden House.");
  // An overdue payment is the thing to do now.
  await expect(step("Paying")).toHaveAttribute("aria-current", "step");
  await expect(step("Paying")).toContainText("$0.00 paid of $10,000.00 booked.");
  await step("Paying")
    .getByRole("link", { name: /Past due: \$2,500\.00/ })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Garden House" })).toBeVisible();

  await page.goto(`/app/${wedding}/vendors`);
  await expect(page.getByTestId("open-progress").first()).toContainText("Next:");

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${wedding}`);
    // The strip comes before the Next up card.
    const order = await page.evaluate(() => {
      const strip = document.querySelector('[data-testid="home-journey"]');
      const next = document.getElementById("next-up");
      return !!strip && !!next && !!(strip.compareDocumentPosition(next) & 4);
    });
    expect(order).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `test-results/screenshots/flow4-home-${width}.png`,
      fullPage: true,
    });
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
  }
});

test("FLOW-5: the checklist links tasks to their tools and suggests, never ticks, what looks done", async ({
  page,
}) => {
  const { owner, wedding, item, candidate } = await seed("led-checklist");
  await rpc(owner, "generate_checklist", {
    p_wedding: wedding,
    p_items: [
      {
        key: "decide-budget",
        title: "Talk through your budget and priorities",
        phase: "twelve-plus",
        offsetDays: -400,
      },
      { key: "book-venue", title: "Decide on a venue", phase: "nine-to-twelve", offsetDays: -330 },
      {
        key: "choose-officiant",
        title: "Choose an officiant",
        phase: "nine-to-twelve",
        offsetDays: -280,
      },
    ],
  });
  await rpc(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "Garden House",
    p_amount_minor: 1_000_000,
    p_allocations: [{ itemId: item, amountMinor: 1_000_000 }],
    p_installments: [],
    p_confirmed: true,
  });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/plan`);
  const task = (title: string) => page.locator(`[id^="task-"]`).filter({ hasText: title });

  // Booked venue: a suggestion, not a tick.
  const venue = task("Decide on a venue");
  await expect(venue.getByTestId("task-looks-done")).toContainText(
    "Looks done. Your venue is booked. Mark it complete?",
  );
  expect(
    await scalar(
      "select count(*)::int as v from public.tasks where wedding_id=$1 and status='done'",
      [wedding],
    ),
  ).toBe(0);
  // The budget target is set in the seed, so that one looks done too; nothing for the officiant.
  await expect(task("Talk through your budget").getByTestId("task-looks-done")).toBeVisible();
  const officiant = task("Choose an officiant");
  await expect(officiant.getByTestId("task-looks-done")).toHaveCount(0);
  // The task's tool is in its actions menu (RD-03C), and carries the way back to the checklist.
  await officiant.getByRole("button", { name: "More actions for Choose an officiant" }).click();
  const officiantTool = page
    .getByRole("menu", { name: "Actions for Choose an officiant" })
    .getByRole("menuitem", { name: "See officiants" });
  const toolHref = new URL((await officiantTool.getAttribute("href")) ?? "", "http://x.test");
  expect(toolHref.pathname).toBe(`/app/${wedding}/discover/vendors`);
  expect(toolHref.searchParams.get("category")).toBe("officiant");
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 390, height: 900 });
  await venue.screenshot({ path: "test-results/screenshots/flow5-suggestion-390.png" });
  const withHints = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
    .analyze();
  expect(withHints.violations).toEqual([]);
  await venue.getByRole("button", { name: /Mark "Decide on a venue" complete/ }).click();
  await expect(page.getByText("Marked done.")).toBeVisible();
  expect(
    await scalar(
      "select status as v from public.tasks where wedding_id=$1 and template_key='book-venue'",
      [wedding],
    ),
  ).toBe("done");

  // "Not yet" keeps the task open and stops suggesting it, for everyone.
  await task("Talk through your budget")
    .getByRole("button", { name: /Not yet/ })
    .click();
  await expect(page.getByText("Okay, we won't suggest it again.")).toBeVisible();
  await page.reload();
  await expect(task("Talk through your budget").getByTestId("task-looks-done")).toHaveCount(0);
  expect(
    await scalar(
      "select status as v from public.tasks where wedding_id=$1 and template_key='decide-budget'",
      [wedding],
    ),
  ).toBe("open");

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `test-results/screenshots/flow5-checklist-${width}.png`,
      fullPage: true,
    });
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
  }
});

test("FLOW-6: a booking entered by mistake stops counting and frees everything", async ({
  page,
}) => {
  const { owner, wedding, candidate } = await seed("led-undo");
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "Garden House",
    p_amount_minor: 1_000_000,
    p_allocations: [],
    p_new_cost: { categoryName: "Venue", name: "Garden House" },
    p_installments: [],
    p_confirmed: true,
  });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/plan/budget/bookings/${commitment}`);
  await bookingCommand(page, "Entered by mistake");
  const tray = page.getByRole("dialog", { name: "Entered by mistake" });
  await tray.getByRole("button", { name: "Mark as entered by mistake" }).click();
  await expect(tray.getByText("Say briefly why it was a mistake.")).toBeVisible();
  await tray.getByLabel("Why was this a mistake?").fill("Recorded the wrong venue");
  await tray.getByRole("button", { name: "Mark as entered by mistake" }).click();
  await expect(
    page.getByText("Marked as entered by mistake.", { exact: false }).first(),
  ).toBeVisible();
  await expect(page.getByTestId("booking-closed")).toContainText("Recorded the wrong venue");

  await page.goto(`/app/${wedding}/plan/budget`);
  await expect(page.getByText("Added when you booked")).toHaveCount(0);
  await expect(figure(page, "Forecast")).toHaveText("$9,000.00");
  await page.goto(`/app/${wedding}/discover/${candidate}`);
  await expect(page.getByRole("link", { name: "Record a booking" })).toBeVisible();
  await page.goto(`/app/${wedding}/plan/budget/bookings`);
  await expect(page.getByText("Entered by mistake (1)")).toBeVisible();
});

test("FLOW-6: cancelling keeps what's owed and every payment, and a refund closes it out", async ({
  page,
}) => {
  const { owner, wedding, item, candidate } = await seed("led-cancel");
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "Venue contract",
    p_amount_minor: 1_000_000,
    p_allocations: [{ itemId: item, amountMinor: 1_000_000 }],
    p_installments: [{ dueOn: "2099-01-15", amountMinor: 1_000_000 }],
    p_confirmed: true,
  });
  await rpc(owner, "record_payment", {
    p_wedding: wedding,
    p_kind: "charge",
    p_amount_minor: 400_000,
    p_paid_on: "2026-01-02",
    p_commitment: commitment,
  });
  await signInViaUi(page, owner);
  const detail = `/app/${wedding}/plan/budget/bookings/${commitment}`;
  await page.goto(detail);
  // A booking with payments can't be undone; it can be cancelled.
  await bookingCommand(page, "Entered by mistake");
  await expect(page.getByRole("dialog", { name: "Entered by mistake" })).toContainText(
    "It has payments recorded.",
  );
  await page.keyboard.press("Escape");

  await bookingCommand(page, "Cancel this booking");
  const tray = page.getByRole("dialog", { name: /Cancel the booking with Garden House/ });
  const preview = tray.getByTestId("cancel-preview");
  // Prefilled with what's been paid.
  await expect(tray.getByLabel(/^Still owed or kept/)).toHaveValue("4000");
  await expect(preview).toContainText("Your budget keeps $4,000.00 for Garden House.");
  await expect(preview).toContainText("$6,000.00 of scheduled payments stop counting.");
  await tray.getByLabel(/^Still owed or kept/).fill("1000");
  await expect(preview).toContainText("You expect $3,000.00 back");
  await page.setViewportSize({ width: 390, height: 900 });
  await tray.screenshot({ path: "test-results/screenshots/flow6-cancel-tray-390.png" });
  const trayAxe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
    .analyze();
  expect(trayAxe.violations).toEqual([]);
  await tray.getByRole("button", { name: "Cancel the booking" }).click();
  await expect(page.getByText("Booking cancelled. Nothing was sent to them.")).toBeVisible();

  const closed = page.getByTestId("booking-closed");
  await expect(closed).toContainText("$1,000.00");
  await expect(figure(page, "Expected back")).toHaveText("$3,000.00");
  expect(await scalar("select stage as v from public.candidates where id=$1", [candidate])).toBe(
    "cancelled",
  );

  // The budget keeps $1,000 and all $4,000 paid; the venue fee is free again for a replacement.
  await page.goto(`/app/${wedding}/plan/budget`);
  await expect(figure(page, "Paid so far")).toHaveText("$4,000.00");
  await expect(figure(page, "Confirmed outstanding")).toHaveText("$0.00");
  await expect(figure(page, "Forecast")).toHaveText("$10,000.00");

  // The refund arrives: with money expected back, it is the booking's next action.
  await page.goto(detail);
  await expect(page.getByTestId("alert-back")).toHaveText("Expected back: $3,000.00");
  await page.getByRole("button", { name: "Record a refund" }).click();
  const pay = page.getByRole("dialog", { name: "Record a refund" });
  await expect(pay.getByLabel("What happened?")).toHaveValue("refund");
  await pay.getByLabel(/^Amount/).fill("3000");
  await pay.getByRole("button", { name: "Record this" }).click();
  await expect(page.getByText("Refund recorded.")).toBeVisible();
  await expect(figure(page, "Still to pay")).toHaveText("$0.00");

  await page.goto(`/app/${wedding}/plan/budget/bookings`);
  await expect(page.getByRole("region", { name: "Cancelled bookings" })).toContainText(
    "Keeps $1,000",
  );
  await page.goto(`/app/${wedding}/discover/${candidate}`);
  await expect(page.getByRole("link", { name: "See the cancelled booking" })).toBeVisible();

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(detail);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `test-results/screenshots/flow6-cancelled-${width}.png`,
      fullPage: true,
    });
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
  }
});

test("FLOW-6: cancelling removes the cost the booking added by default, and it can be brought back", async ({
  page,
}) => {
  // $9,000 planned venue cost, plus a booking that added its own $10,000 cost.
  const { owner, wedding, candidate } = await seed("led-cancel-created");
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "Venue contract",
    p_amount_minor: 1_000_000,
    p_allocations: [],
    p_new_cost: { categoryName: "Venue", name: "Garden House" },
    p_installments: [],
    p_confirmed: true,
  });
  await signInViaUi(page, owner);
  const detail = `/app/${wedding}/plan/budget/bookings/${commitment}`;
  await page.goto(detail);
  await bookingCommand(page, "Cancel this booking");
  const tray = page.getByRole("dialog", { name: /Cancel the booking with Garden House/ });
  const preview = tray.getByTestId("cancel-preview");
  const remove = tray.getByRole("checkbox", { name: "Remove “Garden House”" });
  await expect(remove).toBeChecked();
  await expect(preview).toContainText(
    "“Garden House” is removed from your budget. You can bring it back from this booking.",
  );
  // Keeping it says plainly that the forecast counts it as well.
  await remove.uncheck();
  await expect(preview).toContainText(
    "“Garden House” stays in your budget as planned, free for a new booking. Your forecast counts it as well as what it keeps for Garden House.",
  );
  await remove.check();
  await tray.getByLabel(/^Still owed or kept/).fill("1000");
  await tray.getByRole("button", { name: "Cancel the booking" }).click();
  await expect(page.getByText("Booking cancelled. Nothing was sent to them.")).toBeVisible();

  // Counted once: the $9,000 plan and the $1,000 kept, not the removed $10,000.
  await page.goto(`/app/${wedding}/plan/budget`);
  await expect(page.getByText("Added when you booked")).toHaveCount(0);
  await expect(figure(page, "Forecast")).toHaveText("$10,000.00");

  // Undo from the cancelled booking.
  await page.goto(detail);
  const removed = page.getByTestId("removed-costs");
  await expect(removed).toContainText("Costs removed with this booking");
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `test-results/screenshots/flow6-removed-costs-${width}.png`,
      fullPage: true,
    });
  }
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);
  await removed.getByRole("button", { name: "Bring back “Garden House”" }).click();
  await expect(page.getByTestId("removed-costs")).toHaveCount(0);
  expect(
    await scalar(
      "select count(*)::int as v from public.audit_events where wedding_id=$1 and action='budget.item_restored'",
      [wedding],
    ),
  ).toBe(1);

  await page.goto(`/app/${wedding}/plan/budget`);
  await expect(figure(page, "Forecast")).toHaveText("$20,000.00");
});

test("RD-01A: an unconfirmed cancellation is held in the forecast, never shown as a bill", async ({
  page,
  browser,
}) => {
  // The only booking in the wedding, nothing paid.
  const { owner, wedding, item, candidate } = await seed("led-cancel-unknown");
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "Venue contract",
    p_amount_minor: 1_000_000,
    p_allocations: [{ itemId: item, amountMinor: 1_000_000 }],
    p_installments: [{ dueOn: "2099-01-15", amountMinor: 1_000_000 }],
    p_confirmed: true,
  });
  await signInViaUi(page, owner);
  const detail = `/app/${wedding}/plan/budget/bookings/${commitment}`;
  await page.goto(detail);
  await bookingCommand(page, "Cancel this booking");
  const tray = page.getByRole("dialog", { name: /Cancel the booking/ });
  await tray.getByRole("radio", { name: /Not known yet/ }).check();
  const preview = tray.getByTestId("cancel-preview");
  await expect(preview).toContainText(
    "Cancellation amount not confirmed. Your forecast holds $10,000.00 for Garden House, the whole contract, until you add the final amount.",
  );
  await expect(preview).not.toContainText("still to pay");
  // RF-08A: the radio's own line does not say again what the preview says, and a payments
  // reassurance appears once (the tray's lead-in), not also in the list.
  await expect(tray.getByText(/It isn.t counted as owed/)).toHaveCount(0);
  await expect(tray.getByText(/stay in your budget/)).toHaveCount(1);
  await tray.getByRole("button", { name: "Cancel the booking" }).click();
  await expect(page.getByText("Booking cancelled. Nothing was sent to them.")).toBeVisible();

  const closed = page.getByTestId("booking-closed");
  await expect(figure(page, "Held in your forecast")).toHaveText("$10,000.00");
  await expect(figure(page, "Still to pay")).toHaveText("Not confirmed");
  await expect(closed.getByText("Cancellation amount not confirmed").first()).toBeVisible();
  await expect(closed).not.toContainText("Expected back");
  await expect(closed.getByText(/Nothing is due or expected back/)).toHaveCount(0);

  // Budget: held once in the forecast; no "nothing booked" and nothing owed.
  await page.goto(`/app/${wedding}/plan/budget`);
  await expect(figure(page, "Paid so far")).toHaveText("$0.00");
  await expect(figure(page, "Confirmed outstanding")).toHaveText("$0.00");
  await expect(page.getByText(/Nothing booked or paid yet/)).toHaveCount(0);
  await expect(
    page.getByText(/Cancellation amount not confirmed: \$10,000\.00 is held in the forecast/),
  ).toBeVisible();
  await expect(figure(page, "Forecast")).toHaveText("$19,000.00");

  // A payment recorded on the cancelled booking: actual paid shows, still no $6,000 bill.
  await rpc(owner, "record_payment", {
    p_wedding: wedding,
    p_kind: "charge",
    p_amount_minor: 400_000,
    p_paid_on: "2026-01-02",
    p_commitment: commitment,
  });
  await page.goto(`/app/${wedding}/plan/budget/bookings`);
  await expect(figure(page, "Confirmed outstanding")).toHaveText("$0");
  await expect(
    page.getByText(/Cancellation amount not confirmed: \$10,000 is held in the forecast, not owed/),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Review the cancellation" })).toHaveAttribute(
    "href",
    `/app/${wedding}/plan/budget/bookings/${commitment}`,
  );
  await expect(figure(page, "Paid so far")).toContainText("$4,000");
  const cancelledList = page.getByRole("region", { name: "Cancelled bookings" });
  await expect(cancelledList).toContainText("Cancellation amount not confirmed");
  await expect(cancelledList).toContainText("$10,000 held in forecast");
  await expect(cancelledList).not.toContainText("$6,000");
  await expect(page.getByText("No active bookings", { exact: true })).toBeVisible();
  await expect(page.getByText(/Cancelled bookings are listed below\./)).toBeVisible();
  await page.goto(`/app/${wedding}/money`);
  await expect(page.getByText(/Cancellation amount not confirmed: \$10,000 is held/)).toBeVisible();
  await expect(page.getByText("$6,000")).toHaveCount(0);

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of [detail, `/app/${wedding}/plan/budget/bookings`]) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
        .analyze();
      expect(axe.violations).toEqual([]);
    }
    await page.goto(detail);
    await page.screenshot({
      path: `test-results/screenshots/rd01a-unconfirmed-${width}.png`,
      fullPage: true,
    });
    await page.goto(`/app/${wedding}/plan/budget/bookings`);
    await page.screenshot({
      path: `test-results/screenshots/rd01a-bookings-${width}.png`,
      fullPage: true,
    });
  }

  // A viewer sees the same read-only figures and label, and nothing to change.
  const viewer = await appUser("led-cancel-viewer");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  const viewerContext = await browser.newContext();
  const viewerPage = await viewerContext.newPage();
  await signInViaUi(viewerPage, viewer);
  await viewerPage.goto(detail);
  await expect(figure(viewerPage, "Held in your forecast")).toHaveText("$10,000.00");
  await expect(figure(viewerPage, "Still to pay")).toHaveText("Not confirmed");
  await expect(viewerPage.getByTestId("alert-unconfirmed")).toHaveText(
    "Cancellation amount not confirmed",
  );
  await expect(viewerPage.getByRole("button", { name: "Review cancellation" })).toHaveCount(0);
  await expect(viewerPage.getByRole("button", { name: "Record a payment" })).toHaveCount(0);
  await expect(viewerPage.getByRole("button", { name: /^More actions for / })).toHaveCount(0);
  await viewerContext.close();

  // Confirmed at $500 with $4,000 paid: $3,500 expected back, nothing still to pay.
  await page.goto(detail);
  await page.getByRole("button", { name: "Review cancellation" }).click();
  const owed = page.getByRole("dialog", { name: "Review cancellation" });
  // The recorded terms sit beside the one place to confirm the amount; none of it is due.
  await expect(owed).toContainText("What you agreed$10,000.00");
  await expect(owed).toContainText("Paid so far$4,000.00");
  await expect(owed).toContainText("Final amountNot confirmed");
  await expect(owed).toContainText("Payment schedule as recorded");
  await expect(owed).toContainText("None of it is due now.");
  await expect(owed).not.toContainText(/past due|upcoming/i);
  await owed.getByLabel(/^Still owed or kept/).fill("500");
  await owed.getByRole("button", { name: "Save" }).click();
  await expect(figure(page, "Still owed or kept")).toHaveText("$500.00");
  await expect(figure(page, "Expected back")).toHaveText("$3,500.00");
  await expect(page.getByText("Cancellation amount not confirmed")).toHaveCount(0);
});
