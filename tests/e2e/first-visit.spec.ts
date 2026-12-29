import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";
import { daysFromToday } from "./zone-dates";

// RF-01C, RF-01D, RF-05B, RF-05D and RF-07B: a new couple's first visit, the checklist's quick add,
// months and swipe, the Home hero, and celebrations. Drives the real app against the local stack
// with synthetic data only.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for first-visit specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const sha = (v: string) => createHash("sha256").update(v).digest("hex");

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

async function rpc<T = unknown>(
  call: PromiseLike<{ data: T | null; error: { message: string } | null }>,
): Promise<T> {
  const r = await call;
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

/** A wedding nine months out: the whole suggested checklist starts before today. */
async function newCouple(label: string, extra: { date?: string | null; name?: string } = {}) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, {
    name: extra.name ?? "Quinn & Rae",
    date: extra.date === undefined ? daysFromToday(270) : extra.date,
  });
  return { owner, wedding };
}

async function startChecklist(page: Page, wedding: string) {
  await page.goto(`/app/${wedding}/plan`);
  await page.getByRole("button", { name: "Add the suggested checklist" }).click();
  await expect(page.getByRole("heading", { name: "Catch up", level: 2 })).toBeVisible();
}

/** Backdates when a suggested task was added, as if the couple had started planning earlier. */
async function addedDaysAgo(wedding: string, templateKey: string, days: number) {
  await withSuperuser(async (db) => {
    await db.query(
      `update public.tasks set created_at = now() - make_interval(days => $3)
       where wedding_id = $1 and template_key = $2`,
      [wedding, templateKey, days],
    );
  });
}

test("a couple nine months out starts with Catch up and nothing red (RF-01D)", async ({ page }) => {
  const { owner, wedding } = await newCouple("fv-catchup");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await startChecklist(page, wedding);

  const main = page.getByRole("main");
  // The early suggestions are Catch up; later ones are grouped by month. Nothing is overdue.
  await expect(main.getByRole("heading", { name: /^Catch up/, level: 2 })).toBeVisible();
  await expect(main.getByText(/Nothing here is late/)).toBeVisible();
  await expect(main.getByRole("heading", { name: /^Overdue/ })).toHaveCount(0);
  await expect(main.getByRole("heading", { name: /^Past suggested date/ })).toHaveCount(0);
  await expect(main.getByText(/Overdue since/)).toHaveCount(0);
  await expect(main.locator(".text-danger")).toHaveCount(0);
  await expect(page.getByTestId("checklist-progress")).toContainText("to catch up");
  await expect(page.getByTestId("checklist-progress")).not.toContainText("past their date");
  // Upcoming tasks sit under their month, earliest first.
  const monthHeadings = await main
    .getByRole("heading", { level: 2 })
    .filter({
      hasText:
        /^(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}/,
    })
    .allTextContents();
  expect(monthHeadings.length).toBeGreaterThan(2);
  await page.screenshot({
    path: "test-results/screenshots/rf01d-checklist-390.png",
    fullPage: true,
  });

  // Home agrees: nothing needs you, and no overdue wording anywhere.
  await page.goto(`/app/${wedding}`);
  await expect(page.getByTestId("home-attention")).toContainText("Nothing needs you right now.");
  await expect(page.getByRole("main").getByText(/Overdue/)).toHaveCount(0);
  await expect(page.getByRole("main").locator(".text-danger")).toHaveCount(0);

  // The checklist isn't hiding anything: the folded Catch up rows can be opened.
  await page.goto(`/app/${wedding}/plan`);
  await page
    .getByText(/^Show \d+ more$/)
    .first()
    .click();
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
});

test("a date that slips later is 'past suggested', a deadline is overdue, and Home counts both (RF-01C, RF-01D)", async ({
  page,
}) => {
  const { owner, wedding } = await newCouple("fv-slip");
  await signInViaUi(page, owner);
  await startChecklist(page, wedding);
  // The venue task was added 90 days ago and was due 60 days ago: it slipped after the couple began.
  await addedDaysAgo(wedding, "book-venue", 90);
  // A deadline the couple set themselves, already past.
  await rpc(
    owner.client.rpc("create_task", {
      p_wedding: wedding,
      p_title: "Return the signed contract",
      p_due_date: daysFromToday(-3),
    }),
  );

  await page.goto(`/app/${wedding}/plan`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: /^Overdue/, level: 2 })).toBeVisible();
  await expect(main.getByRole("heading", { name: /^Past suggested date/, level: 2 })).toBeVisible();
  await expect(main.getByRole("heading", { name: /^Catch up/, level: 2 })).toBeVisible();
  // Only the deadline is red.
  const overdue = main.locator('section[aria-labelledby="h-overdue"]');
  await expect(overdue).toContainText("Return the signed contract");
  await expect(overdue.locator(".text-danger")).toHaveCount(1);
  const slipped = main.locator('section[aria-labelledby="h-pastSuggested"]');
  await expect(slipped).toContainText("Decide on a venue");
  await expect(slipped).toContainText("Past suggested date");
  await expect(slipped.locator(".text-danger")).toHaveCount(0);
  await expect(page.getByTestId("checklist-progress")).toContainText("2 past their date");

  // Home and Needs attention use the same count, and never say nothing needs you.
  await page.goto(`/app/${wedding}`);
  const attention = page.getByTestId("home-attention");
  await expect(attention).toContainText("Nothing urgent. 2 tasks are past their date.");
  await expect(attention).not.toContainText("Nothing needs you right now.");
  await expect(page.getByRole("region", { name: "Next up" })).toContainText("Overdue since");
  await page.goto(`/app/${wedding}/plan/attention`);
  await expect(page.getByTestId("attention-page")).toContainText(
    "Nothing urgent. 2 tasks are past their date.",
  );
});

test("a task the data says looks done is not called late, and is never completed for you (RF-01C)", async ({
  page,
}) => {
  const { owner, wedding } = await newCouple("fv-looks");
  await signInViaUi(page, owner);
  await startChecklist(page, wedding);
  // The guest list was due after the couple began, so it would read as past its suggested date.
  await addedDaysAgo(wedding, "draft-guest-list", 300);
  await addedDaysAgo(wedding, "tour-venues", 300);
  await rpc(
    owner.client.rpc("create_guest", { p_wedding: wedding, p_guest: { name: "Ada Example" } }),
  );

  await page.goto(`/app/${wedding}/plan`);
  const row = page
    .locator("li[data-collection-row]")
    .filter({ hasText: "Draft a first guest list" });
  await expect(row.getByTestId("task-looks-done")).toContainText("Your guest list has started.");
  await expect(row).toContainText("Date was");
  await expect(row).not.toContainText("Past suggested date");
  // It has its own section, ahead of the slipped dates, and leaves its date group.
  const looks = page.locator('section[aria-labelledby="h-looksDone"]');
  await expect(looks.getByRole("heading", { level: 2 })).toHaveText(/^Looks done \(\d+\)$/);
  await expect(looks).toContainText("Draft a first guest list");
  // The task that has no signal still slipped, and is the only one counted.
  const slipped = page.locator('section[aria-labelledby="h-pastSuggested"]');
  await expect(slipped).toContainText("Visit and compare venues");
  await expect(slipped).not.toContainText("Draft a first guest list");
  const headings = await page
    .getByRole("main")
    .getByRole("heading", { level: 2 })
    .allTextContents();
  expect(headings.findIndex((h) => h.startsWith("Looks done"))).toBeLessThan(
    headings.findIndex((h) => h.startsWith("Past suggested date")),
  );
  await expect(page.getByTestId("checklist-progress")).toContainText(/\d+ looks? done/);
  await expect(page.getByTestId("checklist-progress")).toContainText("1 past their date");
  // Nothing was completed.
  await expect(row.getByRole("button", { name: /Mark ".*" done/ })).toBeVisible();

  await page.goto(`/app/${wedding}`);
  await expect(page.getByTestId("home-attention")).toContainText(
    "Nothing urgent. 1 task is past its date.",
  );
  const next = page.getByRole("region", { name: "Next up" });
  await expect(next).not.toContainText("Draft a first guest list is overdue");
  await expect(page.getByRole("main").getByText(/Overdue since.*guest list/i)).toHaveCount(0);
});

test("quick add at the top keeps focus, adds a task you can undo, and swipe completes it (RF-07B)", async ({
  page,
}) => {
  const { owner, wedding } = await newCouple("fv-quick");
  await rpc(owner.client.rpc("create_task", { p_wedding: wedding, p_title: "Book the florist" }));
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/plan`);

  const field = page.getByRole("textbox", { name: "Add a task" });
  await expect(field).toBeVisible();
  // First thing after the heading: above the events line and the lists.
  const before = await page.evaluate(() => {
    const input = document.getElementById("inline-task-title");
    const list = document.querySelector("[data-collection-row]");
    return !!input && !!list && !!(input.compareDocumentPosition(list) & 4);
  });
  expect(before).toBe(true);

  await field.fill("Call the caterer");
  await field.press("Enter");
  await expect(page.getByText("Task added.")).toBeVisible();
  await expect(
    page.locator("li[data-collection-row]").filter({ hasText: "Call the caterer" }),
  ).toBeVisible();
  // Ready for the next one without touching the page.
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");

  // An empty name says so and keeps what was typed.
  await field.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "Give the task a name." })).toBeVisible();

  // Undo removes it.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Call the caterer")).toHaveCount(0);

  // Swipe right on a touch screen completes an open task through its own checkbox.
  await page.setViewportSize({ width: 390, height: 844 });
  const florist = page.locator("li[data-collection-row]").filter({ hasText: "Book the florist" });
  await swipe(florist, 140);
  await expect(page.getByText("Marked done.")).toBeVisible();
  await expect(page.getByTestId("checklist-progress")).toContainText("1 of 1 done");
  // Undo reopens it.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId("checklist-progress")).toContainText("0 of 1 done");

  // A short swipe does nothing, and a mouse never swipes.
  await swipe(florist, 40);
  await swipe(florist, 200, "mouse");
  await expect(page.getByTestId("checklist-progress")).toContainText("0 of 1 done");
});

test("swipe does not slide the row when the device asks for reduced motion (RF-07B)", async ({
  page,
}) => {
  const { owner, wedding } = await newCouple("fv-swipe-rm");
  await rpc(owner.client.rpc("create_task", { p_wedding: wedding, p_title: "Pick the cake" }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/plan`);
  const row = page.locator("li[data-collection-row]").filter({ hasText: "Pick the cake" });
  const slid = await row.evaluate((el) => {
    const fire = (type: string, x: number) =>
      el.dispatchEvent(
        new PointerEvent(type, {
          pointerType: "touch",
          isPrimary: true,
          pointerId: 7,
          clientX: x,
          clientY: 100,
          bubbles: true,
        }),
      );
    fire("pointerdown", 20);
    fire("pointermove", 90);
    const during = (el as HTMLElement).style.transform;
    fire("pointercancel", 90);
    return during;
  });
  expect(slid).toBe("");
});

/** A touch drag to the right across a row, as the browser reports it. */
async function swipe(row: ReturnType<Page["locator"]>, distance: number, pointerType = "touch") {
  await row.evaluate(
    (el, args) => {
      const fire = (type: string, x: number) =>
        el.dispatchEvent(
          new PointerEvent(type, {
            pointerType: args.pointerType,
            isPrimary: true,
            pointerId: 9,
            clientX: x,
            clientY: 100,
            bubbles: true,
          }),
        );
      fire("pointerdown", 20);
      for (let x = 30; x <= 20 + args.distance; x += 20) fire("pointermove", x);
      fire("pointermove", 20 + args.distance);
      fire("pointerup", 20 + args.distance);
    },
    { distance, pointerType },
  );
}

test("the hero names the couple and the countdown, or invites a date (RF-05B)", async ({
  page,
}) => {
  const { owner, wedding } = await newCouple("fv-hero", { name: "Our wedding" });
  await withSuperuser(async (db) => {
    await db.query(
      "update public.weddings set partner_one_name='Quinn', partner_two_name='Rae' where id=$1",
      [wedding],
    );
  });
  await signInViaUi(page, owner);
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${wedding}`);
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 1, name: "Our wedding" })).toBeVisible();
    await expect(main.getByText("Quinn & Rae", { exact: true })).toBeVisible();
    await expect(main.getByText(/270\s*days to go/)).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
    await page.screenshot({ path: `test-results/screenshots/rf05b-hero-${width}.png` });
  }

  // Names already in the wedding's name aren't repeated.
  await withSuperuser(async (db) => {
    await db.query("update public.weddings set name='Quinn & Rae' where id=$1", [wedding]);
  });
  await page.goto(`/app/${wedding}`);
  await expect(page.getByRole("main").getByText("Quinn & Rae", { exact: true })).toHaveCount(1);
});

test("with no date the hero says so calmly, and Next up carries the one link (RF-05B)", async ({
  page,
}) => {
  const owner = await appUser("fv-nodate-owner");
  const viewer = await appUser("fv-nodate-viewer");
  const wedding = await createWedding(owner, { name: "Undecided", date: null });
  await withSuperuser(async (db) => {
    await db.query(
      "insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')",
      [wedding, viewer.id],
    );
  });
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}`);
  const main = page.getByRole("main");
  await expect(main.getByText("Date to be decided")).toBeVisible();
  await expect(main.getByText("Your countdown starts when you add a date.")).toBeVisible();
  await expect(main.getByText(/days to go/)).toHaveCount(0);
  // The hero only explains. Next up asks for the date later, with the venue (ADR-074).
  await expect(main.getByRole("link", { name: "Add your date" })).toHaveCount(0);
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
  await page.screenshot({ path: "test-results/screenshots/rf05b-hero-nodate-390.png" });

  await page.context().clearCookies();
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}`);
  await expect(page.getByRole("main").getByText("Date to be decided")).toBeVisible();
  await expect(
    page.getByRole("main").getByText("Your countdown starts when you add a date."),
  ).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Add your date" })).toHaveCount(0);
});

async function completeFirstTask(page: Page, wedding: string) {
  await page.goto(`/app/${wedding}/plan`);
  await page
    .getByRole("button", { name: /^Mark ".*" done$/ })
    .first()
    .click();
}

test("completing a task celebrates once, politely, without taking focus (RF-05D)", async ({
  page,
}) => {
  const { owner, wedding } = await newCouple("fv-cele");
  await rpc(owner.client.rpc("create_task", { p_wedding: wedding, p_title: "Choose flowers" }));
  await signInViaUi(page, owner);
  await completeFirstTask(page, wedding);

  const status = page.getByTestId("celebration-status");
  await expect(status).toHaveText("One more thing done.");
  await expect(status).toHaveAttribute("aria-live", "polite");
  const flourish = page.getByTestId("celebration");
  await expect(flourish).toBeVisible();
  // It cannot block a tap, holds no focusable control, and the page keeps its own focus.
  expect(await flourish.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
  await expect(flourish.locator("a, button, input, [tabindex]")).toHaveCount(0);
  expect(await flourish.getAttribute("aria-hidden")).toBe("true");
  // The gold decoration finishes in under a second.
  const spark = flourish.locator(".celebrate-spark");
  expect(await spark.evaluate((el) => getComputedStyle(el).animationDuration)).toBe("0.8s");
  await expect(flourish).toBeHidden({ timeout: 6000 });
});

test("celebrations stay still with reduced motion (RF-05D)", async ({ page }) => {
  const { owner, wedding } = await newCouple("fv-cele-rm");
  await rpc(owner.client.rpc("create_task", { p_wedding: wedding, p_title: "Choose flowers" }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signInViaUi(page, owner);
  await completeFirstTask(page, wedding);
  const flourish = page.getByTestId("celebration");
  await expect(flourish).toBeVisible();
  await expect(page.getByTestId("celebration-status")).toHaveText("One more thing done.");
  for (const cls of [".celebrate-in", ".celebrate-spark"]) {
    expect(await flourish.locator(cls).evaluate((el) => getComputedStyle(el).animationName)).toBe(
      "none",
    );
  }
  expect(await flourish.locator(".celebrate-in").evaluate((el) => el.className)).toContain(
    "celebrate-in",
  );
  await expect(flourish.locator(".celebrate-ring")).toBeHidden();
});

test("the off switch in Display settings turns celebrations off in this browser (RF-05D)", async ({
  page,
}) => {
  const { owner, wedding } = await newCouple("fv-cele-off");
  await rpc(owner.client.rpc("create_task", { p_wedding: wedding, p_title: "Choose flowers" }));
  await rpc(owner.client.rpc("create_task", { p_wedding: wedding, p_title: "Choose music" }));
  await signInViaUi(page, owner);

  await page.goto(`/app/${wedding}/settings/display`);
  const toggle = page.getByRole("checkbox", { name: "Show small celebrations" });
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(page.getByRole("status").filter({ hasText: "Celebrations are off." })).toBeVisible();
  await page.reload();
  await expect(toggle).not.toBeChecked();

  await completeFirstTask(page, wedding);
  await expect(page.getByText("Marked done.")).toBeVisible();
  await expect(page.getByTestId("celebration")).toHaveCount(0);
  await expect(page.getByTestId("celebration-status")).toHaveText("");

  // Back on, the next one celebrates.
  await page.goto(`/app/${wedding}/settings/display`);
  await page.getByRole("checkbox", { name: "Show small celebrations" }).check();
  await completeFirstTask(page, wedding);
  await expect(page.getByTestId("celebration-status")).toHaveText("One more thing done.");
});

/** A wedding with three guests invited to one event, and a way to record a reply for each. */
async function threeInvited(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: "Replies", date: daysFromToday(200) });
  const reception = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: wedding,
      p_event: { name: "Reception", kind: "reception", localDate: daysFromToday(200) },
    }),
  );
  const guests: string[] = [];
  for (const name of ["Ada Example", "Bo Example", "Cy Example"]) {
    guests.push(
      await rpc<string>(
        owner.client.rpc("create_guest", { p_wedding: wedding, p_guest: { name } }),
      ),
    );
  }
  const created = await rpc<{ o_invitation_id: string }[]>(
    owner.client.rpc("create_invitations", {
      p_wedding: wedding,
      p_event_id: reception,
      p_groups: [{ guestIds: guests, householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: new Date(Date.now() + 90 * 86_400_000).toISOString(),
      p_deadline: new Date(Date.now() + 60 * 86_400_000).toISOString(),
      p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
  const members = await rpc<{ id: string; guest_id: string }[]>(
    adminClient()
      .from("invitation_members")
      .select("id, guest_id")
      .eq("invitation_id", created[0]!.o_invitation_id),
  );
  const reply = async (index: number, status: "accepted" | "declined") =>
    rpc(
      owner.client.rpc("override_rsvp_response", {
        p_wedding: wedding,
        p_member_id: members.find((m) => m.guest_id === guests[index])!.id,
        p_status: status,
        p_reason: "test",
      }),
    );
  return { owner, wedding, reply };
}

test("the first reply is celebrated on Home once, and not again on reload (RF-05D)", async ({
  page,
}) => {
  const { owner, wedding, reply } = await threeInvited("fv-first-reply");
  await signInViaUi(page, owner);

  // Nobody has replied yet: nothing to celebrate.
  await page.goto(`/app/${wedding}`);
  await expect(page.getByTestId("celebration-status")).toHaveText("");

  await reply(0, "accepted");
  await page.goto(`/app/${wedding}`);
  await expect(page.getByTestId("celebration-status")).toHaveText("Your first reply is in.");
  await page.reload();
  await expect(page.getByTestId("celebration-status")).toHaveText("");
  await expect(page.getByTestId("celebration")).toHaveCount(0);

  // Everyone replying is its own moment, also shown once.
  await reply(1, "declined");
  await reply(2, "accepted");
  await page.goto(`/app/${wedding}`);
  await expect(page.getByTestId("celebration-status")).toHaveText("Everyone invited has replied.");
  await page.reload();
  await expect(page.getByTestId("celebration-status")).toHaveText("");
});

test("replies that came in before this browser first saw Home are not celebrated; later ones are", async ({
  page,
}) => {
  const { owner, wedding, reply } = await threeInvited("fv-earlier-replies");
  // Two replies arrive before the couple opens Home in this browser (as for a wedding whose
  // replies came in before celebrations shipped).
  await reply(0, "accepted");
  await reply(1, "accepted");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}`);
  await expect(page.getByTestId("celebration-status")).toHaveText("");
  await expect(page.getByTestId("celebration")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("celebration-status")).toHaveText("");

  // The last reply arrives afterwards, so everyone replying is new and celebrated once.
  await reply(2, "declined");
  await page.goto(`/app/${wedding}`);
  await expect(page.getByTestId("celebration-status")).toHaveText("Everyone invited has replied.");
  await page.reload();
  await expect(page.getByTestId("celebration-status")).toHaveText("");
});

test("a booking that was just recorded celebrates once; another booking's note does not (RF-05D)", async ({
  page,
}) => {
  const { owner, wedding } = await newCouple("fv-booked");
  const venue = await rpc<string>(
    owner.client.rpc("create_candidate", {
      p_wedding: wedding,
      p_kind: "venue",
      p_category: "venue",
      p_name: "Garden House",
    }),
  );
  const category = await rpc<string>(
    owner.client.rpc("create_budget_category", { p_wedding: wedding, p_name: "Venue" }),
  );
  const item = await rpc<string>(
    owner.client.rpc("create_budget_item", {
      p_wedding: wedding,
      p_category: category,
      p_name: "Venue fee",
      p_amount_minor: 900_000,
    }),
  );
  const commitment = await rpc<string>(
    owner.client.rpc("book_commitment", {
      p_wedding: wedding,
      p_candidate: venue,
      p_expected_candidate_version: 1,
      p_title: "Garden House",
      p_amount_minor: 1_000_000,
      p_allocations: [{ itemId: item, amountMinor: 1_000_000 }],
      p_installments: [],
      p_confirmed: true,
    }),
  );
  await signInViaUi(page, owner);
  const url = `/app/${wedding}/plan/budget/bookings/${commitment}`;
  const base = new URL(page.url()).origin;

  // A note for some other booking is ignored and left alone.
  await page
    .context()
    .addCookies([
      { name: "wg-celebrate", value: "booking-recorded:someone-else", url: base, sameSite: "Lax" },
    ]);
  await page.goto(url);
  await expect(page.getByTestId("booking-header")).toBeVisible();
  await expect(page.getByTestId("celebration-status")).toHaveText("");

  // The note for this booking celebrates, is cleared, and does not replay.
  await page
    .context()
    .addCookies([
      { name: "wg-celebrate", value: `booking-recorded:${commitment}`, url: base, sameSite: "Lax" },
    ]);
  await page.goto(url);
  await expect(page.getByTestId("celebration-status")).toHaveText(
    "Booking recorded. A real step forward.",
  );
  const left = (await page.context().cookies()).filter((c) => c.name === "wg-celebrate");
  expect(left).toEqual([]);
  await page.reload();
  await expect(page.getByTestId("celebration-status")).toHaveText("");
});
