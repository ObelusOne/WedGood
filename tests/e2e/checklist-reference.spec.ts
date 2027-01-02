import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { CHECKLIST_TEMPLATE } from "../../src/domain/tasks/templates";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";
import { daysFromToday } from "./zone-dates";

// RD-03C: Checklist, reminders and reviewed dates, against the real local stack. Synthetic data.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for checklist specs");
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

async function rpc<T>(
  p: PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T> {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

/** A date-only string `days` from today in the wedding's time zone (the app's own "today"). */
const fromToday = (days: number) => daysFromToday(days);

const LONG =
  "Ask Old Barn about the rain plan, the late-night noise limit and where the band loads in";

/**
 * A wedding with two suggested tasks (one the data says looks done), a long task about a venue and
 * owned by the owner, a task about an event, an overdue task, a deadline the couple chose and an
 * undated task.
 */
async function setup(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Checklist Reference", date: "2027-06-12" });
  await rpc(
    owner.client.rpc("generate_checklist", {
      p_wedding: w,
      p_items: CHECKLIST_TEMPLATE.filter((t) =>
        ["choose-season-and-dates", "book-venue"].includes(t.key),
      ).map((t) => ({
        key: t.key,
        title: t.title,
        notes: t.notes ?? null,
        phase: t.phase,
        offsetDays: t.offsetDays,
      })),
    }),
  );
  const venue = await rpc<string>(
    owner.client.rpc("create_candidate", {
      p_wedding: w,
      p_kind: "venue",
      p_category: "venue",
      p_name: "Old Barn",
    }),
  );
  const event = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12" },
    }),
  );
  const task = (title: string, extra: Record<string, unknown> = {}) =>
    rpc<string>(owner.client.rpc("create_task", { p_wedding: w, p_title: title, ...extra }));
  const ids = {
    long: await task(LONG, {
      p_due_date: fromToday(20),
      p_assignee: owner.id,
      p_link_kind: "candidate",
      p_link_id: venue,
    }),
    shuttle: await task("Confirm the shuttle times", {
      p_due_date: fromToday(30),
      p_link_kind: "event",
      p_link_id: event,
    }),
    overdue: await task("Send the deposit form", { p_due_date: fromToday(-5) }),
    deadline: await task("Venue deposit due", { p_due_date: "2027-02-01" }),
    hashtag: await task("Choose a hashtag"),
  };
  return { owner, w, venue, event, ids };
}

async function axe(page: Page, label: string) {
  // From the top, as a person arrives: scrolled rows pass under the sticky masthead.
  await page.evaluate(() => window.scrollTo(0, 0));
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(r.violations, label).toEqual([]);
}

async function noOverflow(page: Page, label: string) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over, label).toBeLessThanOrEqual(0);
}

/** The control receives a tap at its centre (nothing covers it) and is at least 44px. */
async function hitTest(el: Locator) {
  await el.scrollIntoViewIfNeeded();
  const box = (await el.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);
  const hit = await el.evaluate(
    (node, [x, y]) => {
      const top = document.elementFromPoint(x!, y!);
      return !!top && (node === top || node.contains(top));
    },
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  expect(hit).toBe(true);
}

const row = (page: Page, id: string) => page.locator(`#task-${id}`);

test("compact rows: title, completion, owner and due date; first screen; axe and reflow", async ({
  page,
}) => {
  const { owner, w, ids } = await setup("chkref-rows");
  await signInViaUi(page, owner);
  for (const [width, height, whole] of [
    [320, 640, 0],
    [390, 844, 1],
    [1280, 800, 3],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${w}/plan`);
    await expect(page.getByRole("heading", { level: 1, name: "Checklist" })).toBeVisible();
    // One real deadline is late. The two suggested tasks were already past their dates when the
    // checklist was added, so they are not counted (RF-01D): the one the data says looks done has
    // its own section, the other is Catch up.
    await expect(page.getByTestId("checklist-progress")).toHaveText(
      /^0 of 7 done · 1 past their date · 1 looks done · 1 to catch up$/,
    );
    await expect(page.getByRole("heading", { name: /^Looks done/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Catch up/ })).toBeVisible();
    for (const el of [
      page.getByRole("button", { name: "Add a task" }),
      page.getByRole("button", { name: "Checklist actions" }),
    ])
      await hitTest(el);
    // The overdue group is "Overdue": "Needs attention" is the Home list of issues.
    await expect(page.getByRole("heading", { name: /^Overdue/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Needs attention/ })).toHaveCount(0);

    // A row is completion, title and menu, then one line of facts.
    const long = row(page, ids.long);
    await expect(long.getByRole("button", { name: `Mark "${LONG}" done` })).toBeVisible();
    await expect(long.getByRole("button", { name: `Edit "${LONG}"` })).toBeVisible();
    await expect(long).toContainText(/Due .* · your date/);
    await expect(long).toContainText("Member 1");
    await expect(long.getByRole("link", { name: "Old Barn" })).toBeVisible();
    await hitTest(long.getByRole("button", { name: `More actions for ${LONG}` }));
    await expect(row(page, ids.hashtag)).toContainText("No date yet");

    // Rows wholly above the bottom bar (phones) or the fold (desktop).
    const limit = await page.evaluate(() => {
      // The phone bottom bar is the "Workspace" nav fixed to the bottom; on desktop it is hidden.
      const bars = [...document.querySelectorAll<HTMLElement>("nav[aria-label='Workspace']")]
        .map((n) => n.getBoundingClientRect())
        .filter((r) => r.height > 0 && r.bottom >= window.innerHeight - 1 && r.top > 0);
      return bars.length ? Math.min(...bars.map((r) => r.top)) : window.innerHeight;
    });
    const above = await page
      .locator("[id^=task-]")
      .evaluateAll(
        (els, lim) => els.filter((e) => e.getBoundingClientRect().bottom <= lim).length,
        limit,
      );
    expect(above, `whole rows at ${width}`).toBeGreaterThanOrEqual(whole);
    await noOverflow(page, `checklist@${width}`);
    await axe(page, `checklist@${width}`);
    await page.screenshot({
      path: `test-results/screenshots/checklist-reference-${width}.png`,
      fullPage: true,
    });
  }
});

test("row menu: tool, edit with the linked record kept, and a cancellable removal", async ({
  page,
}) => {
  const { owner, w, venue, ids } = await setup("chkref-menu");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/app/${w}/plan`);

  // A suggested task's tool is in its menu; a task of your own has Edit and Remove only.
  const venueTask = page.locator("[id^=task-]").filter({ hasText: "Decide on a venue" });
  await venueTask.getByRole("button", { name: "More actions for Decide on a venue" }).click();
  const menu = page.getByRole("menu", { name: "Actions for Decide on a venue" });
  await expect(menu.getByRole("menuitem")).toHaveText([
    /Compare venues|See your venues/,
    "Edit task",
    "Remove task",
  ]);
  await expect(menu.getByRole("separator")).toHaveCount(2);
  await expect(menu.getByRole("menuitem").first()).toHaveAttribute("href", /back=checklist/);
  await page.keyboard.press("Escape");
  await expect(
    venueTask.getByRole("button", { name: "More actions for Decide on a venue" }),
  ).toBeFocused();

  // Edit from the menu: name first, the linked venue kept, notes folded with a summary.
  const trigger = row(page, ids.long).getByRole("button", { name: `More actions for ${LONG}` });
  await trigger.focus();
  await page.keyboard.press("Enter");
  // A task of your own has no tool: Edit task is first and focused.
  await expect(page.getByRole("menuitem", { name: "Edit task" })).toBeFocused();
  await page.keyboard.press("Enter");
  const edit = page.getByRole("dialog", { name: "Edit task" });
  await expect(edit.getByLabel(/^Task/)).toHaveValue(LONG);
  await expect(edit.getByLabel("Related to")).toHaveValue(`candidate:${venue}`);
  await expect(edit.getByTestId("task-notes-summary")).toHaveText("None yet. Optional.");
  await edit.getByLabel(/^Due date/).fill("2027-03-03");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await expect(row(page, ids.long)).toContainText("Due Mar 3, 2027");
  await expect(row(page, ids.long).getByRole("link", { name: "Old Barn" })).toBeVisible();
  const link = await withSuperuser(async (db) => {
    const r = await db.query(
      "select candidate_id, event_id, hotel_id from public.tasks where id=$1",
      [ids.long],
    );
    return r.rows[0];
  });
  expect(link).toEqual({ candidate_id: venue, event_id: null, hotel_id: null });

  // Removal is confirmed; Escape changes nothing.
  const hashtagMenu = row(page, ids.hashtag).getByRole("button", {
    name: "More actions for Choose a hashtag",
  });
  await hashtagMenu.click();
  await page.getByRole("menuitem", { name: "Remove task" }).click();
  const confirm = page.getByRole("dialog", { name: 'Remove "Choose a hashtag"?' });
  await expect(confirm).toContainText("It leaves the checklist.");
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(row(page, ids.hashtag)).toBeVisible();
  await hashtagMenu.click();
  await page.getByRole("menuitem", { name: "Remove task" }).click();
  await confirm.getByRole("button", { name: "Remove this task" }).click();
  await expect(row(page, ids.hashtag)).toHaveCount(0);
  const archived = await withSuperuser(async (db) => {
    const r = await db.query("select archived_at is not null a from public.tasks where id=$1", [
      ids.hashtag,
    ]);
    return r.rows[0].a as boolean;
  });
  expect(archived).toBe(true);

  // Phone: the same menu as a sheet titled with the task.
  await page.setViewportSize({ width: 390, height: 844 });
  await row(page, ids.overdue)
    .getByRole("button", { name: "More actions for Send the deposit form" })
    .click();
  const sheet = page.getByRole("dialog", { name: "Send the deposit form" });
  await expect(sheet.getByRole("button", { name: "Close" })).toBeVisible();
  await expect(sheet.getByRole("button").filter({ hasText: /\w/ })).toHaveText([
    "Edit task",
    "Remove task",
  ]);
  await axe(page, "task-sheet@390");
  await sheet.getByRole("button", { name: "Close" }).click();
});

test("looks done stays a suggestion until marked; completing can be undone", async ({ page }) => {
  const { owner, w } = await setup("chkref-done");
  await signInViaUi(page, owner);
  await page.goto(`/app/${w}/plan`);
  const dates = page.locator("[id^=task-]").filter({ hasText: "Shortlist possible dates" });
  await expect(dates).toContainText("Looks done.");
  const status = () =>
    withSuperuser(async (db) => {
      const r = await db.query(
        "select status from public.tasks where wedding_id=$1 and template_key='choose-season-and-dates'",
        [w],
      );
      return r.rows[0].status as string;
    });
  // Reloading and visiting never completes it.
  await page.reload();
  expect(await status()).toBe("open");

  await dates.getByRole("button", { name: /^Mark ".*" complete$/ }).click();
  await expect(page.getByTestId("checklist-progress")).toHaveText(/^1 of 7 done/);
  expect(await status()).toBe("done");

  // The one-tap toggle offers Undo.
  const deposit = page.locator("[id^=task-]").filter({ hasText: "Send the deposit form" });
  await deposit.getByRole("button", { name: 'Mark "Send the deposit form" done' }).click();
  const toast = page.getByRole("region", { name: "Notifications" });
  await expect(toast).toContainText("Marked done.");
  await expect(page.getByTestId("checklist-progress")).toHaveText(/^2 of 7 done/);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId("checklist-progress")).toHaveText(/^1 of 7 done/);
  await expect(
    page.getByRole("button", { name: 'Mark "Send the deposit form" done' }),
  ).toBeVisible();
});

test("a related record and an event return to the same filtered checklist row", async ({
  page,
}) => {
  const { owner, w, venue, ids } = await setup("chkref-return");
  await signInViaUi(page, owner);
  const about = `candidate:${venue}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/plan?about=${encodeURIComponent(about)}&layout=list`);
  await expect(page.locator("[id^=task-]")).toHaveCount(1);
  await row(page, ids.long).getByRole("link", { name: "Old Barn" }).click();
  await page.waitForURL(/\/discover\//);
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  const back = crumbs.getByRole("link", { name: "Back to Checklist" });
  await expect(back).toBeVisible();
  // Switching section keeps the way back.
  await page.goto(`${page.url()}&tab=notes`);
  await back.click();
  await page.waitForURL((u) => u.pathname.endsWith("/plan"));
  const url = new URL(page.url());
  expect(url.searchParams.get("about")).toBe(about);
  expect(url.searchParams.get("layout")).toBe("list");
  expect(url.hash).toBe(`#task-${ids.long}`);
  await expect(page.locator("[id^=task-]")).toHaveCount(1);
  await expect(row(page, ids.long).getByRole("button", { name: `Edit "${LONG}"` })).toBeFocused();

  // An event task: the shell's way up names the Checklist on desktop.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/app/${w}/plan`);
  await row(page, ids.shuttle).getByRole("link", { name: "Reception" }).click();
  await page.waitForURL(/\/plan\/events\//);
  await expect(crumbs.getByRole("listitem")).toHaveText(["Home", "Checklist", "Reception"]);
  await crumbs.getByRole("link", { name: "Checklist" }).click();
  await page.waitForURL((u) => u.pathname.endsWith("/plan") && u.hash === `#task-${ids.shuttle}`);

  // A tampered value falls back to the route's own trail.
  const eventUrl = (await row(page, ids.shuttle)
    .getByRole("link", { name: "Reception" })
    .getAttribute("href"))!;
  await page.goto(eventUrl.replace(/back=[^&#]*/, "back=https%3A%2F%2Fevil.test"));
  await expect(crumbs.getByRole("listitem")).toHaveText(["Home", "Plan", "Events", "Reception"]);
});

test("review dates: moves apart from chosen deadlines; a stale review is refused and refreshed", async ({
  page,
}) => {
  const { owner, w, ids } = await setup("chkref-dates");
  await withSuperuser((db) =>
    db.query("update public.weddings set date = '2027-07-10' where id = $1", [w]),
  );
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/plan`);
  await expect(page.getByTestId("checklist-drift")).toContainText("2 flexible tasks don't match");
  await page.getByRole("button", { name: "Checklist actions" }).click();
  await page
    .getByRole("dialog", { name: "Checklist" })
    .getByRole("link", { name: "Review checklist dates" })
    .click();
  await page.waitForURL(/review-dates/);

  await expect(page.getByTestId("review-summary")).toContainText(
    "2 flexible tasks move. 4 dates you chose stay as they are.",
  );
  const moves = page.getByTestId("review-moves");
  const kept = page.getByTestId("review-kept");
  await expect(moves.getByRole("listitem")).toHaveCount(2);
  await expect(kept.getByRole("listitem")).toHaveCount(4);
  await expect(kept).toContainText("Venue deposit due");
  await expect(kept).toContainText("Feb 1, 2027 · stays");
  await expect(moves).not.toContainText("Venue deposit due");
  // An undated task is neither moved nor listed as a deadline.
  await expect(page.locator("main")).not.toContainText("Choose a hashtag");
  await noOverflow(page, "review@390");
  await axe(page, "review@390");

  // The wedding date changes again while the review is open: nothing moves.
  const snapshot = () =>
    withSuperuser(async (db) => {
      const r = await db.query(
        "select id, due_date::text d, version from public.tasks where wedding_id=$1 order by id",
        [w],
      );
      return r.rows;
    });
  const before = await snapshot();
  await withSuperuser((db) =>
    db.query("update public.weddings set date = '2027-08-07' where id = $1", [w]),
  );
  await page.getByRole("button", { name: "Update 2 dates" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "changed since" })).toContainText(
    "Your wedding date or checklist changed since you opened this review.",
  );
  expect(await snapshot()).toEqual(before);
  await expect(
    page.getByText(/Flexible tasks follow your wedding date, Aug 7, 2027/),
  ).toBeVisible();

  // A listed task edited meanwhile is refused too.
  await withSuperuser((db) =>
    db.query(
      "update public.tasks set version = version + 1 where wedding_id=$1 and template_key='book-venue'",
      [w],
    ),
  );
  await page.getByRole("button", { name: "Update 2 dates" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "changed since" })).toContainText(
    "changed since you opened this review",
  );
  const afterRefusal = await snapshot();
  expect(afterRefusal.map((r) => r.d)).toEqual(before.map((r) => r.d));

  // Confirming the refreshed review applies it; chosen deadlines are untouched.
  await page.getByRole("button", { name: "Update 2 dates" }).click();
  await page.waitForURL((u) => u.pathname.endsWith("/plan"));
  const after = await snapshot();
  const due = (id: string, rows: typeof after) => rows.find((r) => r.id === id)?.d;
  expect(due(ids.deadline, after)).toBe("2027-02-01");
  expect(due(ids.long, after)).toBe(due(ids.long, before));
  const venueDue = await withSuperuser(async (db) => {
    const r = await db.query(
      "select due_date::text d from public.tasks where wedding_id=$1 and template_key='book-venue'",
      [w],
    );
    return r.rows[0].d as string;
  });
  expect(venueDue).toBe("2026-09-11"); // 2027-08-07 − 330 days
  await expect(page.getByTestId("checklist-drift")).toHaveCount(0);
});

test("needs attention: a reminder opens its source and returns to it; a dismissed one comes back when it changes", async ({
  page,
}) => {
  const { owner, w, venue } = await setup("chkref-attn");
  await withSuperuser((db) =>
    db.query("update public.candidates set held_until = $2 where id = $1", [venue, fromToday(3)]),
  );
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/plan/attention`);
  const item = page.getByTestId("attention-list").getByTestId("attention-item").filter({
    hasText: "The hold at Old Barn",
  });
  await expect(item).toHaveAttribute("id", `attention-hold_ending:${venue}`);
  await item.getByRole("link", { name: /^Open the venue/ }).click();
  await page.waitForURL(/\/discover\//);
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Back to Needs attention" })
    .click();
  await page.waitForURL((u) => u.pathname.endsWith("/plan/attention"));
  expect(decodeURIComponent(new URL(page.url()).hash)).toBe(`#attention-hold_ending:${venue}`);
  await expect(item.getByRole("link", { name: /^Open the venue/ })).toBeFocused();

  // Dismiss: hidden while the hold is the same date.
  await item.getByRole("button", { name: /^Dismiss:/ }).click();
  await expect(
    page
      .getByTestId("attention-list")
      .getByTestId("attention-item")
      .filter({ hasText: "Old Barn" }),
  ).toHaveCount(0);
  await expect(page.getByTestId("attention-hidden-list")).toContainText("The hold at Old Barn");
  await page.reload();
  await expect(page.getByTestId("attention-hidden-list")).toContainText("The hold at Old Barn");

  // The real issue recurs with a new date: it shows again.
  await withSuperuser((db) =>
    db.query("update public.candidates set held_until = $2 where id = $1", [venue, fromToday(1)]),
  );
  await page.reload();
  await expect(
    page
      .getByTestId("attention-list")
      .getByTestId("attention-item")
      .filter({ hasText: "The hold at Old Barn ends in 1 day" }),
  ).toHaveCount(1);
});

test("a viewer reads the checklist with tool links only, and no edits", async ({ page }) => {
  const { owner, w, ids } = await setup("chkref-viewer");
  const viewer = await appUser("chkref-v");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      w,
      viewer.id,
    ]),
  );
  void owner;
  await signInViaUi(page, viewer);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/app/${w}/plan`);
  await expect(page.getByRole("button", { name: "Add a task" })).toHaveCount(0);
  await expect(row(page, ids.long).getByRole("button", { name: `Edit "${LONG}"` })).toHaveCount(0);
  await expect(
    row(page, ids.long).getByRole("button", { name: `More actions for ${LONG}` }),
  ).toHaveCount(0);
  const venueTask = page.locator("[id^=task-]").filter({ hasText: "Decide on a venue" });
  await venueTask.getByRole("button", { name: "More actions for Decide on a venue" }).click();
  const sheet = page.getByRole("dialog", { name: "Decide on a venue" });
  await expect(sheet.getByRole("link")).toHaveCount(1);
  await expect(sheet.getByRole("button", { name: /Edit task|Remove task/ })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(
    page
      .locator("[id^=task-]")
      .filter({ hasText: "Shortlist possible dates" })
      .getByRole("button", { name: /^Mark ".*" complete$/ }),
  ).toHaveCount(0);
  await noOverflow(page, "viewer@320");
  await axe(page, "viewer@320");
});
