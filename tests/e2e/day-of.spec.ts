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
  throw new Error("CI must provide the local Supabase stack for day-of specs");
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

async function setup(label: string, localDate?: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: "Day Of", tz: "America/New_York" });
  const { data, error } = await owner.client.rpc("create_event", {
    p_wedding: wedding,
    p_event: { name: "Reception", kind: "reception", ...(localDate && { localDate }) },
  });
  if (error) throw new Error(error.message);
  return { owner, wedding, event: data as string };
}

async function addItem(
  page: Page,
  f: { title: string; date: string; start: string; end?: string; endDate?: string; who?: string },
) {
  // The full form is in a tray (RF-07D); it stays open after an error, so open it only if needed.
  const dialog = page.getByRole("dialog", { name: "Add to the agenda" });
  if ((await page.locator('dialog[data-state="open"]').count()) === 0) {
    // Let a tray that is sliding out after the last save finish first.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Add with details" }).click();
  }
  const form = dialog
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Add to agenda" }) });
  await expect(async () => {
    await form.getByLabel(/^What happens/).fill(f.title);
    await form.getByLabel(/^Date/).first().fill(f.date);
    await form.getByLabel(/^Starts/).fill(f.start);
    if (f.end) await form.getByLabel(/^Ends/).fill(f.end);
    if (f.endDate) await form.getByLabel(/^End date/).fill(f.endDate);
    if (f.who) await form.getByLabel(/^Someone else in charge/).fill(f.who);
    await page.waitForTimeout(300);
    await expect(form.getByLabel(/^What happens/)).toHaveValue(f.title);
  }).toPass();
  await form.getByRole("button", { name: "Add to agenda" }).click();
}

test("build an agenda in the wedding's time zone, in order, with a resource-conflict heads-up", async ({
  page,
}) => {
  const { owner, wedding, event } = await setup("dayof-build");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/plan/day-of`);
  await page.getByRole("link", { name: /Open the agenda/ }).click();
  await expect(page.getByRole("heading", { name: "Reception", level: 1 })).toBeVisible();
  await expect(page.getByText(/Nothing on this agenda yet/)).toBeVisible();

  // Added out of order; the agenda sorts chronologically.
  await addItem(page, {
    title: "Cake cutting",
    date: "2027-06-12",
    start: "19:30",
    who: "Maid of Honor",
  });
  await expect(page.getByRole("heading", { name: "Cake cutting" })).toBeVisible({ timeout: 15000 });
  await addItem(page, {
    title: "Toasts",
    date: "2027-06-12",
    start: "19:00",
    end: "20:00",
    who: "maid of honor",
  });
  await expect(page.getByRole("heading", { name: "Toasts" })).toBeVisible();
  // A vertical timeline: the times run down the left (RF-07D).
  const entries = page.getByTestId("agenda-entry");
  const titles = await page
    .getByRole("listitem")
    .getByRole("heading", { level: 3 })
    .allTextContents();
  expect(titles.slice(0, 2)).toEqual(["Toasts", "Cake cutting"]);
  // Cake cutting's overlap note names Toasts, so pick the entry by its heading.
  const toasts = entries.filter({
    has: page.getByRole("heading", { name: "Toasts", exact: true }),
  });
  await expect(toasts.locator("time")).toHaveText("7:00 PM");
  await expect(toasts).toContainText("to 8:00 PM");
  const [timeBox, titleBox] = await Promise.all([
    toasts.locator("time").boundingBox(),
    toasts.getByRole("heading", { name: "Toasts" }).boundingBox(),
  ]);
  expect(timeBox!.x + timeBox!.width, "the time sits left of the title").toBeLessThan(titleBox!.x);
  // The day's shape (ADR-080 amendment): Toasts as a stretch, Cake cutting a moment inside it, so
  // they sit in two lanes; both have someone in charge, so neither is an outline. Toasts says how
  // long it runs, and no entry says nobody is in charge.
  const strip = page.getByTestId("day-strip");
  await expect(strip.locator("span[style*='top']")).toHaveCount(2);
  await expect(strip.locator("[data-unassigned]")).toHaveCount(0);
  await expect(toasts).toContainText("1 hr");
  await expect(page.getByTestId("agenda-unassigned")).toHaveCount(0);
  await page.screenshot({ path: "test-results/screenshots/agenda-day-strip.png", fullPage: true });
  // Same named person at the same time: a note, not a block.
  await expect(page.getByRole("note").first()).toContainText("overlaps");

  // Stored as the instant for 19:00 Eastern daylight time.
  const stored = await withSuperuser(async (db) => {
    const r = await db.query(
      "select to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as utc, timezone from public.timeline_items where wedding_id=$1 and title='Toasts'",
      [wedding],
    );
    return r.rows[0] as { utc: string; timezone: string };
  });
  expect(stored.timezone).toBe("America/New_York");
  expect(stored.utc).toBe("2027-06-12 23:00");

  // Cross-midnight with an explicit end date.
  await addItem(page, {
    title: "After party",
    date: "2027-06-12",
    start: "22:30",
    end: "01:00",
    endDate: "2027-06-13",
  });
  await expect(page.getByRole("heading", { name: "After party" })).toBeVisible();
  await expect(entries.filter({ hasText: "After party" })).toContainText("to Sun 1:00 AM");
  expect(event).toBeTruthy();
});

test("quick add reads one line in the event's zone, clears for the next, and refuses a clock-change gap", async ({
  page,
}) => {
  const { owner, wedding, event } = await setup("dayof-quick", "2027-06-12");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/plan/events/${event}/agenda`);
  const quick = page.getByTestId("agenda-quick-add");
  const line = quick.getByLabel("Add a moment");
  await expect(quick).toContainText("on Sat, Jun 12");
  // The event has a date, so the line needs no date field.
  await expect(quick.locator('input[type="date"]')).toHaveCount(0);

  await expect(async () => {
    await line.fill("4:30 PM Ceremony");
    await page.waitForTimeout(300);
    await expect(line).toHaveValue("4:30 PM Ceremony");
  }).toPass();
  await line.press("Enter");
  await expect(page.getByRole("heading", { name: "Ceremony", level: 3 })).toBeVisible();
  await expect(page.getByTestId("agenda-entry").first().locator("time")).toHaveText("4:30 PM");
  // Empty and ready for the next one.
  await expect(line).toHaveValue("");
  await expect(line).toBeFocused();
  await expect(quick).toContainText("Added Ceremony.");

  const stored = await withSuperuser(async (db) => {
    const r = await db.query(
      "select to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as utc from public.timeline_items where wedding_id=$1 and title='Ceremony'",
      [wedding],
    );
    return r.rows as { utc: string }[];
  });
  expect(stored).toEqual([{ utc: "2027-06-12 20:30" }]);

  // 4:30 alone could be morning or evening: refused, with what was typed kept.
  await line.fill("4:30 Toasts");
  await line.press("Enter");
  await expect(quick.getByRole("alert")).toHaveText(
    "Add AM or PM (4:30 PM), or use 24-hour time (16:30).",
  );
  await expect(line).toHaveValue("4:30 Toasts");
  await expect(line).toHaveAttribute("aria-invalid", "true");

  await line.fill("19:00 Toasts");
  await line.press("Enter");
  await expect(page.getByRole("heading", { name: "Toasts", level: 3 })).toBeVisible();
  const titles = await page
    .getByTestId("agenda-entry")
    .getByRole("heading", { level: 3 })
    .allTextContents();
  expect(titles).toEqual(["Ceremony", "Toasts"]);

  // The full form is one tap away, with the same day filled in.
  await page.getByRole("button", { name: "Add with details" }).click();
  const dialog = page.getByRole("dialog", { name: "Add to the agenda" });
  await expect(dialog.getByLabel(/^Date/).first()).toHaveValue("2027-06-12");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const count = await withSuperuser(
    async (db) =>
      (
        await db.query("select count(*)::int n from public.timeline_items where wedding_id=$1", [
          wedding,
        ])
      ).rows[0].n,
  );
  expect(count).toBe(2);
});

test("quick add on an agenda without a date asks for one, and refuses a skipped hour", async ({
  page,
}) => {
  const { owner, wedding, event } = await setup("dayof-quick-gap");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/plan/day-of/${event}`);
  const quick = page.getByTestId("agenda-quick-add");
  const line = quick.getByLabel("Add a moment");
  const date = quick.getByLabel("Date");
  await expect(date).toBeVisible();

  await line.fill("4:30 PM Ceremony");
  await line.press("Enter");
  await expect(quick.getByRole("alert")).toHaveText("Choose a date.");
  await expect(date).toHaveAttribute("aria-invalid", "true");

  // 2:30 AM does not happen in New York on 14 March 2027: clocks jump from 2:00 to 3:00.
  await date.fill("2027-03-14");
  await line.fill("2:30 AM Gap");
  await line.press("Enter");
  await expect(quick.getByRole("alert")).toContainText("doesn't exist on this date");
  await expect(line).toHaveValue("2:30 AM Gap");
  const n = await withSuperuser(
    async (db) =>
      (
        await db.query("select count(*)::int n from public.timeline_items where wedding_id=$1", [
          wedding,
        ])
      ).rows[0].n,
  );
  expect(n).toBe(0);
});

test("explains invalid times instead of guessing", async ({ page }) => {
  const { owner, wedding, event } = await setup("dayof-invalid");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/plan/day-of/${event}`);

  await addItem(page, { title: "Gap", date: "2027-03-14", start: "02:30" });
  await expect(page.getByText(/doesn't exist on this date/)).toBeVisible();
  await expect(page.getByLabel(/^What happens/)).toHaveValue("Gap");

  await addItem(page, { title: "Backwards", date: "2027-06-12", start: "22:00", end: "01:00" });
  await expect(page.getByText(/end can't be before the start/)).toBeVisible();
  const n = await withSuperuser(
    async (db) =>
      (
        await db.query("select count(*)::int n from public.timeline_items where wedding_id=$1", [
          wedding,
        ])
      ).rows[0].n,
  );
  expect(n).toBe(0);
});

test("edit and remove an item; a stale edit is refused", async ({ page }) => {
  const { owner, wedding, event } = await setup("dayof-edit");
  await owner.client.rpc("create_timeline_item", {
    p_wedding: wedding,
    p_event: event,
    p_title: "Ceremony",
    p_starts_at: "2027-06-12T20:00:00Z",
  });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/plan/day-of/${event}`);
  await expect(page.getByText("4:00 PM").first()).toBeVisible();

  await page.getByRole("button", { name: "Edit Ceremony" }).click();
  const form = page
    .getByRole("dialog", { name: "Edit Ceremony" })
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Save changes" }) });
  await expect(form.getByLabel(/^Starts/)).toHaveValue("16:00");
  await expect(async () => {
    await form.getByLabel(/^What happens/).fill("Vows");
    await page.waitForTimeout(300);
    await expect(form.getByLabel(/^What happens/)).toHaveValue("Vows");
  }).toPass();

  // Someone else saves first.
  await withSuperuser((db) =>
    db.query("update public.timeline_items set version = version + 1 where wedding_id=$1", [
      wedding,
    ]),
  );
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(/Someone changed this item/)).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Edit Ceremony" }).click();
  const edit = page
    .getByRole("dialog", { name: "Edit Ceremony" })
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Save changes" }) });
  await expect(async () => {
    await edit.getByLabel(/^What happens/).fill("Vows");
    await page.waitForTimeout(300);
    await expect(edit.getByLabel(/^What happens/)).toHaveValue("Vows");
  }).toPass();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Vows", level: 3 })).toBeVisible();
  // A save closes the tray.
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Edit Vows" }).click();
  await page.getByRole("button", { name: "Remove from agenda" }).click();
  await expect(page.getByText(/Nothing on this agenda yet/)).toBeVisible();
});

test("a viewer reads the agenda and handoff but gets no edit controls", async ({ page }) => {
  const { owner, wedding, event } = await setup("dayof-viewer");
  await owner.client.rpc("create_timeline_item", {
    p_wedding: wedding,
    p_event: event,
    p_title: "Ceremony",
    p_starts_at: "2027-06-12T20:00:00Z",
    p_contact: "Coordinator Sam",
  });
  const viewer = await appUser("dayof-viewer-b");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/plan/day-of/${event}`);
  await expect(page.getByRole("heading", { name: "Ceremony" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to agenda" })).toHaveCount(0);
  await expect(page.getByTestId("agenda-quick-add")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add with details" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Edit/ })).toHaveCount(0);

  await page.getByRole("link", { name: "Printable coordinator handoff" }).click();
  await expect(page.getByRole("heading", { name: /Day Of: Reception/ })).toBeVisible();
  await expect(page.getByText(/Contact: Coordinator Sam/)).toBeVisible();
  await expect(page.getByText(/not who has arrived/)).toBeVisible();
});

test("agenda pages pass axe and do not overflow at 320 and 1280px", async ({ page }) => {
  const { owner, wedding, event } = await setup("dayof-a11y");
  await owner.client.rpc("create_timeline_item", {
    p_wedding: wedding,
    p_event: event,
    p_title:
      "A very long agenda item title that needs to wrap on small screens without breaking layout",
    p_starts_at: "2027-06-12T20:00:00Z",
    p_ends_at: "2027-06-12T21:00:00Z",
    p_location: "The Long-Named Garden Pavilion and Terrace",
    p_contact: "Coordinator with a long name 555-0100 coordinator@example.test",
  });
  await signInViaUi(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, name] of [
      [`/app/${wedding}/plan/day-of`, "day-of"],
      [`/app/${wedding}/plan/day-of/${event}`, "day-of-agenda"],
      [`/app/${wedding}/plan/day-of/${event}/handoff`, "day-of-handoff"],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations.map((v) => `${name}@${width}: ${v.id}`)).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${name}@${width} overflow`).toBeLessThanOrEqual(0);
      await page.screenshot({
        path: `test-results/screenshots/${width}/${name}.png`,
        fullPage: true,
      });
    }
  }
});
