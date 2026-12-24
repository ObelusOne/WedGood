import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// RD-05F: seating and meal counts. Drives the real app against the local stack with synthetic
// guests only.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for seating specs");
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

const NAMES = [
  "Ada Example",
  "Bo Example",
  "Cy Example",
  "Dee Example",
  "Gus Example",
  "Eve Example",
  "Fay Example",
];

/**
 * Reception with Chicken and Vegetarian. Ada, Bo (Chicken), Cy (Vegetarian), Dee and Gus (no meal)
 * attending; Eve waiting; Fay declined. Table 1 seats 2 (Ada, Bo: full);
 * Table 2 seats 4 (Cy, and Eve held tentatively). Dee and Gus still to seat. The caterer count is
 * locked at 6. The plan is finalized.
 */
async function setup(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Seating Wedding", tz: "America/New_York" });
  const rpc = async <T>(fn: string, args: Record<string, unknown>) => {
    const r = await owner.client.rpc(fn, args);
    if (r.error) throw new Error(`${fn}: ${r.error.message}`);
    return r.data as T;
  };
  const event = await rpc<string>("create_event", {
    p_wedding: w,
    p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12" },
  });
  const chicken = await rpc<string>("add_meal_option", {
    p_wedding: w,
    p_event_id: event,
    p_name: "Chicken",
  });
  const veg = await rpc<string>("add_meal_option", {
    p_wedding: w,
    p_event_id: event,
    p_name: "Vegetarian",
  });
  const guests: string[] = [];
  for (const name of NAMES) {
    guests.push(await rpc<string>("create_guest", { p_wedding: w, p_guest: { name } }));
  }
  const created = await rpc<{ o_invitation_id: string }[]>("create_invitations", {
    p_wedding: w,
    p_event_id: event,
    p_groups: [{ guestIds: guests, householdId: null }],
    p_plus_one_quota: 0,
    p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    p_token_hashes: [
      createHash("sha256").update(randomBytes(32).toString("base64url")).digest("hex"),
    ],
    p_idempotency_key: `key-${randomUUID()}`,
  });
  const members = await withSuperuser(
    async (db) =>
      (
        await db.query<{ id: string; guest_id: string }>(
          "select id, guest_id from public.invitation_members where invitation_id = $1",
          [created[0]!.o_invitation_id],
        )
      ).rows,
  );
  const guestId = (name: string) => guests[NAMES.indexOf(name)]!;
  const memberOf = (name: string) => members.find((m) => m.guest_id === guestId(name))!.id;
  const answer = (name: string, status: string, meal?: string) =>
    rpc("override_rsvp_response", {
      p_wedding: w,
      p_member_id: memberOf(name),
      p_status: status,
      p_reason: "e2e",
      ...(meal && { p_meal_option_id: meal }),
    });
  await answer("Ada Example", "accepted", chicken);
  await answer("Bo Example", "accepted", chicken);
  await answer("Cy Example", "accepted", veg);
  await answer("Dee Example", "accepted");
  await answer("Gus Example", "accepted");
  await answer("Fay Example", "declined");

  const layout = await rpc<string>("ensure_seating_layout", { p_wedding: w, p_event_id: event });
  const layoutRow = async () =>
    withSuperuser(
      async (db) =>
        (
          await db.query<{ version: number; revision: number }>(
            "select version, revision from public.seating_layouts where id = $1",
            [layout],
          )
        ).rows[0]!,
    );
  const table = (label: string, capacity: number) =>
    rpc<string>("add_seating_table", {
      p_wedding: w,
      p_layout: layout,
      p_label: label,
      p_capacity: capacity,
    });
  const t1 = await table("Table 1", 2);
  const t2 = await table("Table 2", 4);
  const seat = (name: string, t: string) =>
    rpc("assign_guest_seat", {
      p_wedding: w,
      p_layout: layout,
      p_guest: guestId(name),
      p_table: t,
    });
  await seat("Ada Example", t1);
  await seat("Bo Example", t1);
  await seat("Cy Example", t2);
  await seat("Eve Example", t2);

  const demand = await rpc<
    {
      event_id: string;
      yes: number;
      yes_without_meal: number;
      meals: { id: string; count: number }[];
    }[]
  >("event_demand", { p_wedding: w });
  const d = demand.find((r) => r.event_id === event)!;
  await rpc("lock_guarantee", {
    p_wedding: w,
    p_event: event,
    p_count: 6,
    p_seen: {
      yes: d.yes,
      withoutMeal: d.yes_without_meal,
      meals: d.meals.map((m) => ({ id: m.id, count: m.count })),
    },
    p_idempotency_key: `lock-${randomUUID()}`,
  });
  const finalize = async () =>
    rpc("finalize_seating_layout", {
      p_wedding: w,
      p_layout: layout,
      p_expected_revision: (await layoutRow()).revision,
    });
  await finalize();
  return { owner, w, event, layout, t1, t2, answer, seat, finalize, guestId };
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

const chartTabs = (page: Page) => page.getByRole("navigation", { name: "Chart sections" });
const seatRow = (page: Page, name: string) =>
  page
    .getByTestId("seat-workspace")
    .getByRole("listitem")
    .filter({
      has: page.getByRole("button", { name: `Seat ${name}` }),
    });

async function rendersAtPoint(target: Locator) {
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

test("phones lead with the queue and its table choice; wide screens pair it with the plan", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const f = await setup("sref-first");
  await f.seat("Dee Example", f.t2); // changed after finalizing: out of date
  await signInViaUi(page, f.owner);
  const path = `/app/${f.w}/plan/events/${f.event}/seating`;

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await expect(page.getByTestId("seating-status")).toHaveText("Out of date");
  await expect(page.getByTestId("seating-stale")).toHaveAttribute("href", `${path}?tab=final`);
  expect(await chartTabs(page).getByRole("link").allInnerTexts()).toEqual([
    "Seat guests",
    "Meals",
    "Final plan",
  ]);
  await expect(page.getByRole("heading", { name: "Guests to seat (1)" })).toBeAttached();
  const seat = page.getByRole("button", { name: "Seat Gus Example" });
  const select = page.getByLabel("Table for Gus Example");
  // The assignment control is on the first screen, above the bottom bar.
  await rendersAtPoint(seat);
  await rendersAtPoint(select);
  const bar = await page
    .getByRole("navigation", { name: "Workspace" })
    .filter({ visible: true })
    .last()
    .boundingBox();
  const seatBox = (await seat.boundingBox())!;
  expect(seatBox.y + seatBox.height).toBeLessThanOrEqual(bar!.y);
  // A full table can't be chosen.
  await expect(select.getByRole("option", { name: "Table 1 (full)" })).toBeDisabled();
  await expect(select.getByRole("option", { name: "Table 2 (1 open)" })).toBeEnabled();
  // Queue first, then the tables with the counts.
  const queueY = (await page.getByRole("heading", { name: "Guests to seat (1)" }).boundingBox())!.y;
  const tablesY = (await page.getByRole("heading", { name: "Tables (2)" }).boundingBox())!.y;
  expect(queueY).toBeLessThan(tablesY);
  await expect(page.getByTestId("seating-counts")).toHaveText(
    "4 of 5 attending seated · 1 to seat · 1 open seat · 1 held for a guest who hasn't answered",
  );
  // Fay declined: listed apart, folded, so she is seated only on purpose (ADR-070).
  await expect(page.getByTestId("declined-queue")).toContainText("Declined (1)");
  await noOverflowAndAxe(page, "seat@390");

  // At 320×640 it follows the queue heading; once scrolled to, nothing covers it.
  await page.setViewportSize({ width: 320, height: 640 });
  await seat.scrollIntoViewIfNeeded();
  await rendersAtPoint(seat);
  await noOverflowAndAxe(page, "seat@320");

  // Wide: the queue beside the plan.
  await page.setViewportSize({ width: 1280, height: 800 });
  const queue = (await page.getByRole("heading", { name: "Guests to seat (1)" }).boundingBox())!;
  const tables = (await page.getByRole("heading", { name: "Tables (2)" }).boundingBox())!;
  expect(queue.x).toBeLessThan(tables.x);
  expect(Math.abs(queue.y - tables.y)).toBeLessThan(40);
  await expect(page.getByRole("link", { name: "All seating charts" })).toBeVisible();
  await noOverflowAndAxe(page, "seat@1280");

  // Old section links still open the working view.
  for (const old of ["tables", "queue", "options"]) {
    await page.goto(`${path}?tab=${old}`);
    await expect(chartTabs(page).getByRole("link", { name: "Seat guests" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByTestId("seat-workspace")).toBeVisible();
  }
});

test("seat by keyboard, reassign, a decline keeps the seat until removed, a shortage shows above the queue, and re-finalizing clears the stale state", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const f = await setup("sref-flow");
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 390, height: 844 });
  const path = `/app/${f.w}/plan/events/${f.event}/seating`;
  await page.goto(path);
  await expect(page.getByTestId("seating-status")).toHaveText("Finalized");
  await expect(page.getByTestId("seating-stale")).toHaveCount(0);

  // Keyboard only: focus the table choice, pick by typing, Tab to Seat, press Enter.
  await page.getByLabel("Table for Dee Example").focus();
  await page.keyboard.type("Table 2");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Seat Dee Example" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Guests to seat (1)" })).toBeVisible();
  await expect(page.getByTestId("seating-status")).toHaveText("Out of date");
  await expect(page.getByTestId("seating-counts")).toContainText("4 of 5 attending seated");
  // Table 2 is now full (Cy, Dee and Eve held tentatively, of 4 with one open).
  await expect(
    seatRow(page, "Gus Example").getByRole("option", { name: "Table 2 (1 open)" }),
  ).toBeEnabled();

  // Bo declines and keeps the seat at Table 1, marked; the table stays full until he is removed.
  await f.answer("Bo Example", "declined");
  await page.reload();
  await expect(page.getByTestId("seating-counts")).toContainText("3 of 4 attending seated");
  await expect(page.getByTestId("seating-counts")).toContainText(
    "1 seat still held by a guest who declined",
  );
  await expect(
    seatRow(page, "Gus Example").getByRole("option", { name: "Table 1 (full)" }),
  ).toBeDisabled();
  await page.goto(`${path}?view=list`);
  const boRow = page.getByRole("listitem").filter({
    has: page.getByRole("button", { name: "Remove Bo Example from the table" }),
  });
  await expect(boRow.getByText("Declined", { exact: true })).toBeVisible();
  await boRow.getByRole("button", { name: "Remove Bo Example from the table" }).click();
  await expect(boRow).toHaveCount(0);
  await page.goto(path);
  await seatRow(page, "Gus Example")
    .getByLabel("Table for Gus Example")
    .selectOption({ label: "Table 1 (1 open)" });
  await page.getByRole("button", { name: "Seat Gus Example" }).click();
  await expect(page.getByRole("heading", { name: "Guests to seat (0)" })).toBeVisible();
  await expect(
    page.getByText("Everyone who is attending or hasn't answered has a seat."),
  ).toBeVisible();

  // Reassign: Gus moves from Table 1 to Table 2 through the list view's guest tray.
  await page.goto(`${path}?view=list`);
  await page.getByRole("button", { name: "Gus Example details" }).first().click();
  const tray = page.getByRole("dialog", { name: "Gus Example" });
  await tray.getByLabel("Move for Gus Example").selectOption({ label: "Table 2 (1 open)" });
  await tray.getByRole("button", { name: "Move Gus Example", exact: true }).click();
  await expect
    .poll(async () =>
      withSuperuser(async (db) =>
        (
          await db.query<{ table_id: string }>(
            "select table_id from public.seat_assignments where layout_id = $1 and guest_id = $2",
            [f.layout, f.guestId("Gus Example")],
          )
        ).rows.map((r) => r.table_id),
      ),
    )
    .toEqual([f.t2]);

  // Fay and Bo accept, and Eve's held seat becomes hers: two to seat, one open seat. The shortage
  // shows above the queue.
  await f.answer("Fay Example", "accepted");
  await f.answer("Bo Example", "accepted");
  await f.answer("Eve Example", "accepted");
  await page.reload();
  const warnings = page.getByTestId("seating-warnings");
  await expect(warnings).toContainText("You need 1 more seat for everyone who is attending.");
  const warnY = (await warnings.boundingBox())!.y;
  expect(warnY).toBeLessThan(
    (await page.getByRole("heading", { name: "Guests to seat (2)" }).boundingBox())!.y,
  );
  await noOverflowAndAxe(page, "shortage@390");

  // Finalize again: the status returns to Finalized and the old copy is kept.
  await page.goto(`${path}?view=list`);
  await page.getByTestId("seating-stale").click();
  await expect(page).toHaveURL(`${path}?view=list&tab=final`);
  await page.getByRole("button", { name: "Finalize again" }).click();
  await expect(page.getByText(/The plan hasn.t changed since/)).toBeVisible();
  await expect(page.getByTestId("seating-status")).toHaveText("Finalized");
  await expect(page.getByRole("heading", { name: "Finalized versions (2)" })).toBeVisible();
});

test("a declined guest can be seated on purpose, and chips mark captains, children and declines", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const f = await setup("sref-marks");
  // Ada is Table 1's captain; Cy is a child.
  await withSuperuser((db) =>
    db.query("update public.guests set age_group = 'child' where id = $1", [
      f.guestId("Cy Example"),
    ]),
  );
  const r = await f.owner.client.rpc("set_table_captain", {
    p_wedding: f.w,
    p_table: f.t1,
    p_guest: f.guestId("Ada Example"),
  });
  expect(r.error).toBeNull();
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  const path = `/app/${f.w}/plan/events/${f.event}/seating`;
  await page.goto(path);

  // Seat Fay, who declined, from the folded Declined list.
  const declined = page.getByTestId("declined-queue");
  await declined.getByText("Declined (1)").click();
  await declined.getByLabel("Table for Fay Example").selectOption({ label: "Table 2 (2 open)" });
  await declined.getByRole("button", { name: "Seat Fay Example" }).click();
  await expect(page.getByTestId("declined-queue")).toHaveCount(0);
  await expect(page.getByTestId("seating-counts")).toContainText(
    "1 seat still held by a guest who declined",
  );
  // She is not counted as seated or attending.
  await expect(page.getByTestId("seating-counts")).toContainText("3 of 5 attending seated");

  // Chips: a captain star, a child mark and a dotted declined chip, named in the key and in words.
  const plan = page.getByTestId("seat-workspace");
  await expect(plan.locator('[data-chip="declined"]')).toHaveCount(1);
  await expect(plan.locator('[data-chip="declined"]')).toHaveAttribute(
    "aria-label",
    /Fay Example, declined$/,
  );
  await expect(plan.locator('[data-mark="captain"]')).toHaveCount(1);
  await expect(plan.locator('[data-mark="child"]')).toHaveCount(1);
  await expect(
    plan.locator("[data-floor-seat]").filter({ has: page.locator('[data-mark="child"]') }),
  ).toHaveAttribute("aria-label", /Cy Example, child$/);
  const key = page.getByTestId("chip-key");
  await expect(key).toContainText("Captain");
  await expect(key).toContainText("Child");
  await expect(key).toContainText("Declined, still holding a seat");
  await noOverflowAndAxe(page, "marks@1280");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflowAndAxe(page, "marks@390");

  // The table tray's seat chips say the same, once the seats have numbers.
  const numbered = await f.owner.client.rpc("number_table_seats", {
    p_wedding: f.w,
    p_table: f.t2,
  });
  expect(numbered.error).toBeNull();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${path}?view=list`);
  await page.getByRole("button", { name: "Details and edit for Table 2" }).click();
  const tray = page.getByRole("dialog", { name: "Table 2" });
  await expect(tray.getByRole("button", { name: /Fay Example, declined/ })).toBeVisible();
  await expect(tray.getByRole("button", { name: /Cy Example, child/ })).toBeVisible();
  await expect(tray.getByText("1 attending, 1 waiting to answer, 1 declined")).toBeVisible();
});

test("live meal counts are told apart from the locked caterer count on every surface", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const f = await setup("sref-meals");
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 390, height: 844 });

  // The chart's meal report.
  await page.goto(`/app/${f.w}/plan/events/${f.event}/seating?tab=meals`);
  await expect(page.getByTestId("live-meal-note")).toContainText(
    "These counts change as guests reply. The caterer count stays locked at 6 until you revise it.",
  );
  await expect(page.getByTestId("seating-drift-note")).toHaveText(
    "Locked 6 · now 5 attending (1 still waiting) · 1 more than are attending.",
  );
  const meals = page.getByRole("table", { name: "Meal choices of guests who are attending" });
  await expect(meals.getByRole("row", { name: /Chicken\s+2/ })).toBeVisible();
  await expect(meals.getByRole("row", { name: /Total attending\s+5/ })).toBeVisible();
  await noOverflowAndAxe(page, "chart meals@390");

  // The event's Meals tool: live counts first, then the caterer count, then the setup.
  await page.goto(`/app/${f.w}/plan/events/${f.event}/meals`);
  const order = await page.getByTestId("meal-plan").locator("section > h2").allInnerTexts();
  expect(order.slice(0, 1)).toEqual(["Who's eating what"]);
  expect(order.indexOf("Meal choices")).toBe(order.length - 1);
  await expect(page.getByTestId("meal-plan").getByTestId("live-meal-note")).toContainText(
    "stays locked at 6",
  );
  await expect(page.getByTestId("catering-locked")).toContainText("6 guests");
  await noOverflowAndAxe(page, "event meals@390");

  // The wedding's Meals page: the caterer count beside each event's live choices.
  await page.goto(`/app/${f.w}/plan/meals`);
  await expect(page.getByTestId("meals-index").getByTestId("caterer-count")).toContainText(
    "Locked 6 · now 5 attending (1 still waiting) · 1 more than are attending.",
  );
  await expect(page.getByText("5 attending now")).toBeVisible();
  await noOverflowAndAxe(page, "meals index@390");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${f.w}/plan/meals?layout=table`);
  await expect(page.getByRole("columnheader", { name: /Caterer count/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Reception/ })).toContainText("Locked 6 · now 5");
  await noOverflowAndAxe(page, "meals table@1280");
});

test("a totals-only collaborator sees the counts and the locked count, but no names or seats", async ({
  page,
}) => {
  const f = await setup("sref-viewer");
  await f.owner.client.rpc("set_share_guest_totals", { p_wedding: f.w, p_enabled: true });
  const viewer = await appUser("sref-viewer-member");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      f.w,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${f.w}/plan/meals`);
  await expect(page.getByTestId("meals-index").getByTestId("caterer-count")).toContainText(
    "Locked 6 · now 5 attending",
  );
  // No link to revise it: the viewer can't.
  await expect(page.getByRole("link", { name: "Review the caterer count" })).toHaveCount(0);
  await page.goto(`/app/${f.w}/plan/events/${f.event}/meals`);
  await expect(page.getByTestId("live-meal-note")).toContainText("stays locked at 6");
  await page.goto(`/app/${f.w}/plan/events/${f.event}/seating`);
  await expect(page.getByText(/limited to the workspace owner/)).toBeVisible();
  await expect(page.getByTestId("seat-workspace")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Ada Example");
  await noOverflowAndAxe(page, "viewer seating@390");
});
