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
import { daysFromToday } from "./zone-dates";

// RD-03A: Home as a reference screen. Drives the real app against the local Supabase stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for home specs");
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

/** A date-only string `days` from today in the wedding's time zone (the app's own "today"). */
const isoDays = (days: number) => daysFromToday(days);

/**
 * A populated synthetic wedding: date, targets, a booked venue with an overdue $2,500 deposit, a
 * checklist with one task whose suggested date slipped after the couple began (it was added 400
 * days ago) and one far-off task, and a dated event.
 */
async function populated(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, {
    name: "Rowan & Sky",
    date: isoDays(200),
    budgetMinor: 5_000_000,
    guests: 120,
    location: "Synthetic Gardens",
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
  const venue = await rpc<string>(owner, "create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Garden House",
  });
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: venue,
    p_expected_candidate_version: 1,
    p_title: "Garden House",
    p_amount_minor: 1_000_000,
    p_allocations: [{ itemId: item, amountMinor: 1_000_000 }],
    p_installments: [
      { dueOn: isoDays(-10), amountMinor: 250_000, label: "Deposit" },
      { dueOn: isoDays(150), amountMinor: 750_000, label: "Balance" },
    ],
    p_confirmed: true,
  });
  await rpc(owner, "generate_checklist", {
    p_wedding: wedding,
    p_items: [
      {
        key: "shortlist-photographer",
        title: "Shortlist photographers",
        phase: "nine-to-twelve",
        offsetDays: -230,
      },
      {
        key: "share-day-of-timeline",
        title: "Share the day-of timeline",
        phase: "final-month",
        offsetDays: -7,
      },
    ],
  });
  // Added long ago, so its date (30 days back) is one that slipped, not one that was already past
  // when the checklist was added (that would be Catch up, RF-01D).
  await withSuperuser(async (db) => {
    await db.query(
      `update public.tasks set created_at = now() - interval '400 days'
       where wedding_id = $1 and template_key = 'shortlist-photographer'`,
      [wedding],
    );
  });
  await rpc(owner, "create_event", {
    p_wedding: wedding,
    p_event: { name: "Reception", kind: "reception", localDate: isoDays(200) },
  });
  return { owner, wedding, commitment, venue };
}

const nextUp = (page: Page) => page.getByRole("region", { name: "Next up" });

/** The centre of `locator` is inside the viewport and a tap there reaches it (not covered). */
async function reachable(page: Page, locator: ReturnType<Page["locator"]>) {
  await expect(locator).toBeInViewport({ ratio: 1 });
  const hit = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (top === el || el.contains(top));
  });
  expect(hit).toBe(true);
}

test("first screen: progress and one lead action; the overdue deposit leads once, not three times", async ({
  page,
}) => {
  const f = await populated("rd03a-first");
  await signInViaUi(page, f.owner);
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${f.wedding}`);
    const journey = page.getByTestId("home-journey");
    await expect(journey.getByRole("heading", { name: "Your planning" })).toBeInViewport();
    // Basics, events, the guest list (the venue is booked) and the venue and date (ADR-074).
    await expect(journey.getByTestId("journey-count")).toHaveText("4 of 8 steps done");
    const lead = nextUp(page).getByTestId("next-up-lead");
    await expect(lead).toContainText("Deposit for Garden House is 10 days overdue");
    await expect(lead).toContainText("$2,500.00 still to pay");
    await reachable(page, lead.getByRole("link", { name: "Open the booking" }));

    // Progress comes before Next up in reading order.
    const order = await page.evaluate(() => {
      const strip = document.querySelector('[data-testid="home-journey"]');
      const next = document.getElementById("next-up");
      return !!strip && !!next && !!(strip.compareDocumentPosition(next) & 4);
    });
    expect(order).toBe(true);

    // Two follow-ups at most, neither repeating the lead.
    const follow = nextUp(page).getByTestId("next-up-follow-up");
    await expect(follow).toHaveCount(2);
    await expect(follow.nth(0)).toContainText("Shortlist photographers");
    await expect(follow.nth(0)).toContainText("Past its suggested date");
    await expect(follow.nth(1)).toContainText("Garden House is booked but no event uses it");
    await expect(nextUp(page)).not.toContainText("Past due");
    await expect(page.getByText("Deposit for Garden House is 10 days overdue")).toHaveCount(1);

    // Needs attention keeps the count and the full list one link away, without repeating them.
    const attention = page.getByTestId("home-attention");
    await expect(attention).toContainText("2 things need you. They're in Next up.");
    await expect(attention.getByTestId("attention-item")).toHaveCount(0);
    await expect(attention.getByRole("link", { name: "See all 2" })).toBeVisible();

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
    await page.screenshot({ path: `test-results/screenshots/rd03a-${width}.png` });
  }

  // The steps open on demand, the current one marked, every action a real link.
  await page.setViewportSize({ width: 390, height: 844 });
  const journey = page.getByTestId("home-journey");
  await journey.getByText("All steps").click();
  const step = (name: string) => journey.getByRole("listitem").filter({ hasText: name });
  await expect(step("Paying")).toHaveAttribute("aria-current", "step");
  await expect(
    step("Your vendors").getByRole("link", { name: "Next: Photographer" }),
  ).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);
  await journey.getByText("Hide steps").click();
  await expect(step("Paying")).toHaveCount(0);

  await nextUp(page).getByRole("link", { name: "Open the booking" }).click();
  await expect(page).toHaveURL(new RegExp(`/plan/budget/bookings/${f.commitment}$`));

  // The checklist follow-up opens the task in place; nothing was marked done.
  await page.goto(`/app/${f.wedding}`);
  await nextUp(page)
    .getByRole("link", { name: /Shortlist photographers/ })
    .click();
  await expect(page).toHaveURL(/\/plan#task-/);
  const open = await withSuperuser(
    async (db) =>
      (
        await db.query(
          "select count(*)::int as n from public.tasks where wedding_id=$1 and status='open'",
          [f.wedding],
        )
      ).rows[0].n as number,
  );
  expect(open).toBe(2);
});

test("a dismissed reminder leaves Next up and the next suggestion moves up", async ({ page }) => {
  const f = await populated("rd03a-dismiss");
  await rpc(f.owner, "dismiss_attention", {
    p_wedding: f.wedding,
    p_kind: "venue_unused",
    p_subject: f.venue,
    p_fingerprint: "open",
  });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.wedding}`);
  await expect(nextUp(page)).not.toContainText("booked but no event uses it");
  const follow = nextUp(page).getByTestId("next-up-follow-up");
  await expect(follow).toHaveCount(2);
  // Missing setup outranks a task that is months away.
  await expect(follow.nth(1)).toContainText("Start your guest list");
  await expect(nextUp(page)).not.toContainText("Share the day-of timeline");
  const attention = page.getByTestId("home-attention");
  await expect(attention).toContainText("1 thing needs you. It's in Next up.");
  await expect(attention.getByRole("link", { name: "1 hidden" })).toBeVisible();
});

test("an unconfirmed cancellation is a review, not a bill: no overdue, refund or payment claims", async ({
  page,
}) => {
  const owner = await appUser("rd03a-cancel");
  const wedding = await createWedding(owner, {
    name: "Cancelled",
    date: isoDays(200),
    budgetMinor: 5_000_000,
    guests: 80,
  });
  const category = await rpc<string>(owner, "create_budget_category", {
    p_wedding: wedding,
    p_name: "Music",
  });
  const item = await rpc<string>(owner, "create_budget_item", {
    p_wedding: wedding,
    p_category: category,
    p_name: "Band",
    p_amount_minor: 1_000_000,
  });
  const band = await rpc<string>(owner, "create_candidate", {
    p_wedding: wedding,
    p_kind: "vendor",
    p_category: "music",
    p_name: "The Synthetic Band",
  });
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: band,
    p_expected_candidate_version: 1,
    p_title: "The Synthetic Band",
    p_amount_minor: 1_000_000,
    p_allocations: [{ itemId: item, amountMinor: 1_000_000 }],
    // Due in the past: once cancelled it must not read as overdue.
    p_installments: [{ dueOn: isoDays(-5), amountMinor: 1_000_000, label: "Full fee" }],
    p_confirmed: true,
  });
  const version = await withSuperuser(
    async (db) =>
      (await db.query("select version from public.commitments where id=$1", [commitment])).rows[0]
        .version as number,
  );
  await rpc(owner, "cancel_commitment", {
    p_wedding: wedding,
    p_commitment: commitment,
    p_expected_version: version,
    p_owed_unknown: true,
    p_reason: "Plans changed",
  });

  await signInViaUi(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 800 });
    await page.goto(`/app/${wedding}`);
    const review = nextUp(page).getByText("The Synthetic Band: cancellation amount not confirmed");
    await expect(review).toBeVisible();
    await expect(nextUp(page)).toContainText(
      "We're keeping $10,000.00 in your forecast until you know the final amount. Nothing is due.",
    );
    await expect(page.getByRole("main")).not.toContainText(
      /overdue|Past due|expected back|refund/i,
    );
    await expect(
      page.getByRole("list", { name: "Planning overview" }).getByRole("link", { name: /Budget/ }),
    ).toContainText("Cancellation amount not confirmed: $10,000.00 held in forecast");
  }
  const link = nextUp(page).getByRole("link", { name: /Review cancellation/ });
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/plan/budget/bookings/${commitment}$`));
});

test("without a wedding date nothing is given one; setup leads", async ({ page }) => {
  const owner = await appUser("rd03a-nodate");
  const wedding = await createWedding(owner, { name: "Someday" });
  await rpc(owner, "generate_checklist", {
    p_wedding: wedding,
    p_items: [{ key: "tour-venues", title: "Tour venues", phase: "twelve-plus", offsetDays: -360 }],
  });
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/app/${wedding}`);
  await expect(page.getByText("Date to be decided")).toBeVisible();
  // The basics lead; the date waits for the venue (ADR-074).
  const lead = nextUp(page).getByTestId("next-up-lead");
  await expect(lead).toContainText("Set a budget target");
  await reachable(page, lead.getByLabel(/^Budget target/));
  await expect(nextUp(page)).not.toContainText("Pick your wedding date");
  await expect(nextUp(page)).not.toContainText(/Overdue|Due /);
  const due = await withSuperuser(
    async (db) =>
      (await db.query("select due_date from public.tasks where wedding_id=$1", [wedding])).rows,
  );
  expect(due).toEqual([{ due_date: null }]);
});

test("a restricted member sees only what they can open", async ({ page }) => {
  const f = await populated("rd03a-viewer");
  const viewer = await appUser("rd03a-v");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      f.wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${f.wedding}`);
  // Reading the booking is open to members; nothing asks them to set up or record anything.
  await expect(nextUp(page).getByTestId("next-up-lead")).toContainText("Deposit for Garden House");
  await expect(page.getByLabel(/^Budget target/)).toHaveCount(0);
  await expect(nextUp(page)).not.toContainText(/Add your date|Start your guest list|Record/);
  await expect(page.getByRole("link", { name: "View event details" })).toBeVisible();
  const journey = page.getByTestId("home-journey");
  await journey.getByText("All steps").click();
  // Neither guest step without guest access.
  await expect(journey.getByRole("listitem")).toHaveCount(6);
  await expect(journey.getByRole("link", { name: /Next: Photographer/ })).toHaveCount(0);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);
});

test("with nothing due, Next up offers the next event", async ({ page }) => {
  const owner = await appUser("rd03a-quiet");
  const wedding = await createWedding(owner, {
    name: "All Set",
    date: isoDays(120),
    budgetMinor: 1_000_000,
    guests: 40,
  });
  await rpc(owner, "create_event", {
    p_wedding: wedding,
    p_event: { name: "Ceremony", kind: "ceremony", localDate: isoDays(120) },
  });
  // A viewer has no setup or journey actions to take, so only the event remains.
  const viewer = await appUser("rd03a-quiet-v");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}`);
  const lead = nextUp(page).getByTestId("next-up-lead");
  await expect(lead).toContainText("Next: Ceremony");
  await expect(lead).toContainText("Nothing else needs you right now.");
  await lead.getByRole("link", { name: "Open the event" }).click();
  await expect(page).toHaveURL(/\/plan\/events\/[0-9a-f-]{36}$/);
});
