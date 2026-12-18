import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// RD-06A: the booking detail reference screen (docs/20-UX-IMPLEMENTATION-PLAN.md, docs/04-UX-FLOWS.md
// "Four reference screens" §4, first-screen targets in docs/12-TESTING.md). Real app, real local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for booking detail specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const LONG = "The Conservatory at Willowmere Gardens and Glasshouse";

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

const figure = (page: Page, label: string) =>
  page
    .locator("dt", { hasText: new RegExp(`^${label}$`) })
    .locator("xpath=following-sibling::dd[1]");

/** A wedding with a planned $9,000 venue cost and the given saved records (synthetic names). */
async function wedding(label: string) {
  const owner = await appUser(label);
  const id = await createWedding(owner, { name: "Booking", guests: 100, budgetMinor: 5_000_000 });
  const category = await rpc<string>(owner, "create_budget_category", {
    p_wedding: id,
    p_name: "Venue",
  });
  const item = await rpc<string>(owner, "create_budget_item", {
    p_wedding: id,
    p_category: category,
    p_name: "Venue fee",
    p_amount_minor: 900_000,
  });
  return { owner, wedding: id, item };
}

async function book(
  owner: TestUser,
  wid: string,
  opts: {
    name: string;
    amountMinor: number;
    item?: string;
    installments?: { dueOn: string; amountMinor: number; label?: string }[];
    paidMinor?: number;
  },
) {
  const candidate = await rpc<string>(owner, "create_candidate", {
    p_wedding: wid,
    p_kind: "venue",
    p_category: "venue",
    p_name: opts.name,
  });
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wid,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: opts.name,
    p_amount_minor: opts.amountMinor,
    p_allocations: opts.item ? [{ itemId: opts.item, amountMinor: opts.amountMinor }] : [],
    ...(opts.item ? {} : { p_new_cost: { categoryName: "Venue", name: opts.name } }),
    p_installments: opts.installments ?? [],
    p_confirmed: true,
  });
  if (opts.paidMinor) {
    await rpc(owner, "record_payment", {
      p_wedding: wid,
      p_kind: "charge",
      p_amount_minor: opts.paidMinor,
      p_paid_on: "2026-11-20",
      p_commitment: commitment,
    });
  }
  return { candidate, commitment };
}

/** The control is drawn where it is, not covered by the bottom bar or anything else, and big enough. */
async function rendersAtPoint(page: Page, target: Locator) {
  await expect(target).toBeInViewport();
  const box = await target.boundingBox();
  expect(box, "target has a box").not.toBeNull();
  const hit = await target.evaluate(
    (el, [x, y]) => {
      const at = document.elementFromPoint(x!, y!);
      return !!at && (at === el || el.contains(at));
    },
    [box!.x + box!.width / 2, box!.y + box!.height / 2],
  );
  expect(hit, "nothing covers the control").toBe(true);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

/** Fully above the fold and above the phone's bottom bar. */
async function onFirstScreen(page: Page, target: Locator) {
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  const { width, height } = page.viewportSize()!;
  const bar = width < 1024 ? 64 : 0;
  expect(box!.y + box!.height, "above the fold").toBeLessThanOrEqual(height - bar);
}

async function noOverflowAndAxe(page: Page, label: string) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `${label}: no sideways scroll`,
  ).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${label}: ${v.id}`)).toEqual([]);
}

const menuButton = (page: Page) => page.getByRole("button", { name: /^More actions for / });

test("first screen: status, past due, next installment and Record a payment at 320, 390 and 1280", async ({
  page,
}) => {
  const { owner, wedding: wid, item } = await wedding("bd-first");
  const { commitment } = await book(owner, wid, {
    name: LONG,
    amountMinor: 1_200_000,
    item,
    installments: [
      { dueOn: "2026-12-01", amountMinor: 300_000, label: "Deposit" },
      { dueOn: "2099-05-01", amountMinor: 900_000, label: "Balance" },
    ],
    paidMinor: 100_000,
  });
  await signInViaUi(page, owner);
  const detail = `/app/${wid}/plan/budget/bookings/${commitment}`;

  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(detail);
    const header = page.getByTestId("booking-header");
    await onFirstScreen(page, header.getByRole("heading", { level: 1, name: LONG }));
    const status = page.getByTestId("booking-status");
    await expect(status).toContainText("Booked");
    await expect(page.getByTestId("alert-overdue")).toHaveText("Past due: $2,000.00");
    await onFirstScreen(page, status);
    const pay = header.getByRole("button", { name: "Record a payment" });
    await rendersAtPoint(page, pay);
    await onFirstScreen(page, pay);
    await rendersAtPoint(page, header.getByRole("button", { name: `More actions for ${LONG}` }));
    // The next installment leads the figures; the agreement, net paid and balance sit together.
    const next = page.getByTestId("next-payment");
    await expect(next).toContainText("Next payment: $2,000.00 due December 1, 2026 · Deposit");
    if (width >= 390) await onFirstScreen(page, next);
    await expect(figure(page, "Contract")).toHaveText("$12,000.00");
    await expect(figure(page, "Paid so far")).toHaveText("$1,000.00");
    await expect(figure(page, "Still to pay")).toHaveText("$11,000.00");
    // One way back: the shell's parent link (phones) or trail (desktop), not a second in-page link.
    await expect(page.getByRole("link", { name: "All bookings and payments" })).toHaveCount(0);
    if (width < 1024) {
      await rendersAtPoint(page, page.getByRole("link", { name: "Back to Bookings & payments" }));
    } else {
      await expect(
        page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", {
          name: "Bookings & payments",
        }),
      ).toBeVisible();
    }
    // Labeled sections, with commands no longer spread down the page.
    for (const name of ["Payment schedule", "Payments and refunds", "Invoices", "Documents"]) {
      await expect(page.getByRole("region", { name: new RegExp(`^${name}`) })).toHaveCount(1);
    }
    await expect(page.getByRole("heading", { name: "Called off, or a mistake?" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Changed the contract?" })).toHaveCount(0);
    await noOverflowAndAxe(page, `active ${width}`);
    await page.screenshot({ path: `test-results/screenshots/rd06a-active-${width}.png` });
  }
});

test("the booking menu: order, keyboard, phone sheet, and each command's tray", async ({
  page,
}) => {
  const { owner, wedding: wid, item } = await wedding("bd-menu");
  const { commitment } = await book(owner, wid, {
    name: "Garden House",
    amountMinor: 1_000_000,
    item,
    paidMinor: 100_000,
  });
  await signInViaUi(page, owner);
  const detail = `/app/${wid}/plan/budget/bookings/${commitment}`;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(detail);

  // Keyboard: Enter opens, arrows move, Escape returns to the button.
  const more = menuButton(page);
  await more.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Add an invoice",
    "Record a refund",
    "Amend this booking",
    "Cancel this booking",
    "Entered by mistake",
  ]);
  // The hard-to-reverse commands are set apart.
  await expect(menu.getByRole("separator")).toHaveCount(1);
  await expect(menu.getByRole("menuitem", { name: "Add an invoice" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Record a refund" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  await expect(menu.getByRole("menuitem", { name: "Amend this booking" })).toHaveCount(0);

  // Record a refund opens the payment form with a refund chosen; a save updates the figures.
  await more.click();
  await page.getByRole("menuitem", { name: "Record a refund" }).click();
  const refund = page.getByRole("dialog", { name: "Record a refund" });
  await expect(refund.getByLabel("What happened?")).toHaveValue("refund");
  await refund.getByLabel(/^Amount/).fill("200");
  await refund.getByRole("button", { name: "Record this" }).click();
  await expect(page.getByText("Refund recorded.")).toBeVisible();
  await expect(figure(page, "Paid so far")).toHaveText("$800.00");
  await expect(page.getByRole("region", { name: /^Payments and refunds/ })).toContainText(
    "$800.00 net paid",
  );

  // Cancel and Entered by mistake explain their consequence before anything changes.
  await more.click();
  await page.getByRole("menuitem", { name: "Cancel this booking" }).click();
  const cancel = page.getByRole("dialog", { name: "Cancel the booking with Garden House" });
  await expect(cancel).toContainText("Your payments and what you still owe stay in your budget.");
  await expect(cancel.getByTestId("cancel-preview")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cancel).toBeHidden();
  await expect(more).toBeFocused();
  await more.click();
  await page.getByRole("menuitem", { name: "Entered by mistake" }).click();
  const mistake = page.getByRole("dialog", { name: "Entered by mistake" });
  await expect(mistake).toContainText("Only for a booking that was never real.");
  await expect(mistake).toContainText("It has payments recorded.");
  await page.keyboard.press("Escape");
  // Nothing was changed by looking.
  await expect(page.getByTestId("booking-status")).toContainText("Booked");

  // Amend goes to its own review page.
  await more.click();
  await page.getByRole("menuitem", { name: "Amend this booking" }).click();
  await expect(page).toHaveURL(new RegExp(`/bookings/${commitment}/amend$`));

  // Phones: a bottom sheet titled with the booking, the same commands in the same order.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(detail);
  await menuButton(page).click();
  const sheet = page.getByRole("dialog", { name: "Garden House" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Close" })).toBeVisible();
  await expect(sheet.locator(":is(button, a):not([aria-label='Close'])")).toHaveText([
    "Add an invoice",
    "Record a refund",
    "Amend this booking",
    "Cancel this booking",
    "Entered by mistake",
  ]);
  await noOverflowAndAxe(page, "phone sheet");
  await sheet.getByRole("button", { name: "Add an invoice" }).click();
  const invoice = page.getByRole("dialog", { name: "Add an invoice" });
  await expect(invoice.getByLabel(/^Amount on the invoice/)).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/rd06a-invoice-tray-390.png" });
});

test("an unconfirmed cancellation: review first, the allowance qualified, nothing due or expected back", async ({
  page,
}) => {
  const { owner, wedding: wid, item } = await wedding("bd-cancel");
  const { commitment } = await book(owner, wid, {
    name: "Garden House",
    amountMinor: 1_000_000,
    item,
    installments: [{ dueOn: "2026-12-01", amountMinor: 1_000_000, label: "Deposit" }],
    paidMinor: 400_000,
  });
  await rpc(owner, "cancel_commitment", {
    p_wedding: wid,
    p_commitment: commitment,
    p_expected_version: 1,
    p_owed_unknown: true,
    p_reason: "Venue closed for renovation",
  });
  await signInViaUi(page, owner);
  const detail = `/app/${wid}/plan/budget/bookings/${commitment}`;

  for (const [width, height] of [
    [320, 640],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(detail);
    await expect(page.getByTestId("booking-status")).toContainText("Cancelled");
    await expect(page.getByTestId("alert-unconfirmed")).toHaveText(
      "Cancellation amount not confirmed",
    );
    const review = page.getByTestId("booking-header").getByRole("button", {
      name: "Review cancellation",
    });
    await rendersAtPoint(page, review);
    await onFirstScreen(page, review);
    // The retained allowance is qualified where it is stated.
    const closed = page.getByTestId("booking-closed");
    const held = closed.getByText(
      "We're keeping $10,000.00 in your forecast until you know the final amount.",
    );
    await expect(held).toBeVisible();
    await onFirstScreen(page, held);
    await expect(figure(page, "Held in your forecast")).toHaveText("$10,000.00");
    await expect(figure(page, "Still to pay")).toHaveText("Not confirmed");
    // A past due date on a cancelled booking is not a bill.
    const main = page.getByRole("main");
    await expect(main).not.toContainText(/past due|overdue|paid in full/i);
    await expect(page.locator("dt", { hasText: /^Expected back$/ })).toHaveCount(0);
    await expect(page.getByTestId("alert-back")).toHaveCount(0);
    await expect(main).not.toContainText("$6,000.00");
    const schedule = page.getByRole("region", { name: /^Payment schedule/ });
    await expect(schedule).toContainText("As recorded before cancelling. None of it is due now.");
    await expect(schedule).not.toContainText(/upcoming|covered/i);
    await noOverflowAndAxe(page, `cancelled ${width}`);
    await page.screenshot({ path: `test-results/screenshots/rd06a-cancelled-${width}.png` });
  }

  // The menu keeps the payment commands; Review cancellation is not repeated there.
  await menuButton(page).click();
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText([
    "Record a payment",
    "Record a refund",
  ]);
  await page.keyboard.press("Escape");

  // Review: the recorded terms beside the one place to confirm the amount.
  await page.getByRole("button", { name: "Review cancellation" }).click();
  const tray = page.getByRole("dialog", { name: "Review cancellation" });
  await expect(tray).toContainText("Venue closed for renovation");
  await expect(tray).toContainText("Deposit · December 1, 2026");
  await expect(tray).not.toContainText(/past due/i);
  await noOverflowAndAxe(page, "review tray");
  // Confirmed zero with $4,000 paid: the refund becomes the next action.
  await tray.getByLabel(/^Still owed or kept/).fill("0");
  await tray.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("alert-back")).toHaveText("Expected back: $4,000.00");
  await expect(page.getByTestId("alert-unconfirmed")).toHaveCount(0);
  await expect(
    page.getByTestId("booking-header").getByRole("button", { name: "Record a refund" }),
  ).toBeVisible();
  await expect(figure(page, "Still owed or kept")).toHaveText("$0.00");
});

test("paid in full, overpaid, entered by mistake and replaced each explain themselves", async ({
  page,
}) => {
  const { owner, wedding: wid } = await wedding("bd-states");
  const paid = await book(owner, wid, {
    name: "Paid Hall",
    amountMinor: 500_000,
    installments: [{ dueOn: "2026-12-01", amountMinor: 500_000 }],
    paidMinor: 500_000,
  });
  const over = await book(owner, wid, {
    name: "Over Hall",
    amountMinor: 500_000,
    paidMinor: 550_000,
  });
  const mistake = await book(owner, wid, { name: "Mistake Hall", amountMinor: 300_000 });
  await rpc(owner, "void_commitment", {
    p_wedding: wid,
    p_commitment: mistake.commitment,
    p_expected_version: 1,
    p_reason: "Typed into the wrong wedding",
  });
  const old = await book(owner, wid, { name: "Amended Hall", amountMinor: 300_000 });
  const oldItem = await withSuperuser(
    async (db) =>
      (
        await db.query(
          "select budget_item_id as v from public.commitment_allocations where commitment_id=$1",
          [old.commitment],
        )
      ).rows[0]?.v as string,
  );
  const current = await rpc<string>(owner, "amend_commitment", {
    p_wedding: wid,
    p_commitment: old.commitment,
    p_expected_version: 1,
    p_title: "Amended Hall",
    p_amount_minor: 350_000,
    p_allocations: [{ itemId: oldItem, amountMinor: 350_000 }],
    p_installments: [],
    p_confirmed: true,
  });
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 320, height: 640 });
  const at = (id: string) => `/app/${wid}/plan/budget/bookings/${id}`;

  await page.goto(at(paid.commitment));
  await expect(page.getByTestId("alert-paid")).toHaveText("Paid in full");
  await expect(page.getByTestId("alert-overdue")).toHaveCount(0);
  await expect(page.getByTestId("next-payment")).toHaveText("Every due date is covered.");
  await expect(figure(page, "Still to pay")).toHaveText("$0.00");

  await page.goto(at(over.commitment));
  await expect(page.getByTestId("alert-overpaid")).toHaveText("Overpaid by $500.00");
  await expect(page.getByTestId("alert-paid")).toHaveCount(0);
  await expect(page.getByText("Check for a credit or a refund due.")).toBeVisible();

  // Entered by mistake: an explanation instead of commands, on the first screen.
  await page.goto(at(mistake.commitment));
  await expect(page.getByTestId("booking-status")).toHaveText("Entered by mistake");
  const why = page.getByTestId("booking-closed");
  await expect(why).toContainText("It doesn't count anywhere; its history is kept.");
  await expect(why).toContainText("Typed into the wrong wedding");
  await onFirstScreen(page, why.getByText(/Marked as entered by mistake/));
  await expect(page.getByTestId("booking-actions")).toHaveCount(0);
  await expect(page.getByTestId("next-payment")).toHaveCount(0);
  await noOverflowAndAxe(page, "voided 320");

  // Replaced: no bill for the old version, a way to the current one, and the history kept.
  await page.goto(at(old.commitment));
  await expect(page.getByTestId("booking-status")).toHaveText("Replaced by an amendment");
  await expect(figure(page, "This version's total")).toHaveText("$3,000.00");
  await expect(page.locator("dt", { hasText: /^Still to pay$/ })).toHaveCount(0);
  const see = page.getByTestId("booking-header").getByRole("link", {
    name: "See the current booking",
  });
  await rendersAtPoint(page, see);
  await expect(page.getByRole("region", { name: "History" })).toContainText(
    "Replaced by an amendment: Amended Hall, $3,500.00",
  );
  await noOverflowAndAxe(page, "superseded 320");
  await see.click();
  await expect(page).toHaveURL(new RegExp(`/bookings/${current}$`));
  await expect(
    page.getByRole("region", { name: "History" }).getByRole("link", { name: "Amended Hall" }),
  ).toHaveAttribute("href", new RegExp(`/bookings/${old.commitment}$`));
});

test("a viewer sees status, warnings and figures, and no commands", async ({ page }) => {
  const { owner, wedding: wid, item } = await wedding("bd-viewer");
  const { commitment } = await book(owner, wid, {
    name: "Garden House",
    amountMinor: 1_000_000,
    item,
    installments: [{ dueOn: "2026-12-01", amountMinor: 300_000 }],
  });
  const viewer = await appUser("bd-viewer-user");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wid,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/app/${wid}/plan/budget/bookings/${commitment}`);
  await expect(page.getByTestId("alert-overdue")).toHaveText("Past due: $3,000.00");
  await onFirstScreen(page, page.getByTestId("booking-status"));
  await expect(page.getByTestId("booking-actions")).toHaveCount(0);
  await expect(menuButton(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Record a payment" })).toHaveCount(0);
  await expect(page.getByTestId("whats-next")).toHaveCount(0);
  await expect(page.getByRole("region", { name: /^Documents/ })).toHaveCount(0);
  await expect(figure(page, "Still to pay")).toHaveText("$10,000.00");
  await noOverflowAndAxe(page, "viewer 320");
});
