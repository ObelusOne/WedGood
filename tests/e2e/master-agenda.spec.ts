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

// Agenda batch 2: one print-friendly agenda view, used for each event (the coordinator handoff)
// and for every event merged in time order (the master agenda). Real app, real local Supabase
// stack, synthetic data only.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for master agenda specs");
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

/**
 * A New York wedding: Ceremony (Vows 4:00 PM), Reception (Guests arrive 5:30 PM, a cancelled
 * Fireworks at 6:00 PM, Toasts 7:00 PM) and Brunch with no agenda. Items are added out of order.
 */
async function fixture(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: "Master Check", tz: "America/New_York" });
  const event = (name: string, kind: string) =>
    rpc<string>(owner, "create_event", {
      p_wedding: wedding,
      p_event: { name, kind, localDate: "2027-06-12" },
    });
  const ceremony = await event("Ceremony", "ceremony");
  const reception = await event("Reception", "reception");
  await event("Brunch", "other");
  const add = (ev: string, title: string, at: string, extra: Record<string, unknown> = {}) =>
    rpc(owner, "create_timeline_item", {
      p_wedding: wedding,
      p_event: ev,
      p_title: title,
      p_starts_at: at,
      ...extra,
    });
  await add(reception, "Toasts", "2027-06-12T23:00:00Z", { p_contact: "Best friend 555-0101" });
  await add(ceremony, "Vows", "2027-06-12T20:00:00Z", {
    p_ends_at: "2027-06-12T20:30:00Z",
    p_location: "Garden",
    p_responsible_label: "Officiant Lee",
  });
  await add(reception, "Fireworks", "2027-06-12T22:00:00Z", { p_status: "cancelled" });
  await add(reception, "Guests arrive", "2027-06-12T21:30:00Z");
  return { owner, wedding, ceremony, reception };
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("the master agenda merges every event in time order and says what it leaves out", async ({
  page,
}) => {
  const f = await fixture("master");
  await signInViaUi(page, f.owner);

  await page.goto(`/app/${f.wedding}/plan/day-of`);
  // Each event's agenda at a glance (ADR-080 amendment): when it runs, the first items in the
  // event's zone, cancelled items counted apart, and items with nobody in charge flagged.
  const agendaRow = (name: string) =>
    page
      .getByTestId("agenda-collection")
      .locator("li")
      .filter({ has: page.getByRole("heading", { name, exact: true }) });
  await expect(agendaRow("Ceremony")).toContainText("1 item · 4:00 PM – 4:30 PM");
  await expect(agendaRow("Ceremony").getByTestId("agenda-preview")).toHaveText(/4:00 PM\s*Vows/);
  await expect(agendaRow("Ceremony")).not.toContainText("nobody in charge");
  await expect(agendaRow("Reception")).toContainText("2 items · 5:30 PM – 7:00 PM · 1 cancelled");
  await expect(agendaRow("Reception").getByTestId("agenda-preview").locator("ol li")).toHaveText([
    /5:30 PM\s*Guests arrive/,
    /7:00 PM\s*Toasts/,
  ]);
  await expect(agendaRow("Reception")).not.toContainText("Fireworks");
  await expect(agendaRow("Reception")).toContainText("2 items have nobody in charge");
  await expect(agendaRow("Brunch")).toContainText("No agenda yet");
  await expect(agendaRow("Brunch").getByTestId("agenda-preview")).toHaveCount(0);
  await page.getByRole("link", { name: "Master agenda: every event on one page" }).click();
  await expect(page).toHaveURL(new RegExp(`/plan/day-of/agenda$`));
  await expect(
    page.getByRole("heading", { level: 1, name: "Master Check: every event" }),
  ).toBeVisible();
  await expect(page.getByText(/3 scheduled items across 2 events, in time order/)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Master agenda");
  await expect(page.getByText(/All times local to America\/New York \(EDT\)/)).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Saturday, June 12, 2027" }),
  ).toBeVisible();

  const rows = page.getByTestId("master-agenda").getByTestId("print-agenda-item");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("4:00 PM");
  await expect(rows.nth(0)).toContainText("to 4:30 PM");
  await expect(rows.nth(0)).toContainText("Ceremony");
  await expect(rows.nth(0)).toContainText("Vows");
  await expect(rows.nth(0)).toContainText("Where: Garden");
  await expect(rows.nth(0)).toContainText("In charge: Officiant Lee");
  await expect(rows.nth(1)).toContainText("Reception");
  await expect(rows.nth(1)).toContainText("Guests arrive");
  await expect(rows.nth(1)).toContainText("In charge: Unassigned");
  await expect(rows.nth(2)).toContainText("Toasts");
  await expect(rows.nth(2)).toContainText("Contact: Best friend 555-0101");
  await expect(page.getByTestId("master-agenda")).not.toContainText("Fireworks");

  const leftOut = page.getByTestId("master-agenda-left-out");
  await expect(leftOut).toContainText("No agenda yet: Brunch.");
  await expect(leftOut).toContainText("1 cancelled item is left out.");

  // Printed: the agenda stays, the controls and the shell go, nothing runs off the page.
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ media: "print" });
    await expect(rows.nth(2)).toBeVisible();
    await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeHidden();
    await expect(page.getByRole("link", { name: "Back to Wedding day" })).toBeHidden();
    await expect(page.getByRole("navigation", { name: "Workspace" })).toHaveCount(0);
    expect(await overflow(page), `print overflow at ${width}`).toBeLessThanOrEqual(0);
    await page.emulateMedia({ media: "screen" });
  }

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${f.wedding}/plan/day-of/agenda`);
    await expect(rows).toHaveCount(3);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((v) => `master@${width}: ${v.id}`)).toEqual([]);
    expect(await overflow(page), `overflow at ${width}`).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: `test-results/screenshots/${width}/master-agenda.png`,
      fullPage: true,
    });
  }
});

test("each event's handoff uses the same layout, schedule first, and links to every event", async ({
  page,
}) => {
  const f = await fixture("master-handoff");
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.wedding}/plan/day-of/${f.reception}/handoff`);
  const rows = page.getByTestId("handoff-agenda").getByTestId("print-agenda-item");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Guests arrive");
  await expect(rows.nth(1)).toContainText("Toasts");
  // One event: no event label on each item, and other events' items stay off the page.
  await expect(page.getByTestId("handoff-agenda")).not.toContainText("Vows");
  await expect(page.getByTestId("handoff-agenda")).not.toContainText("Fireworks");
  await page.getByRole("link", { name: "All events on one page" }).click();
  await expect(page.getByTestId("master-agenda").getByTestId("print-agenda-item")).toHaveCount(3);
});

test("events in different zones show each time with its zone", async ({ page }) => {
  const f = await fixture("master-zones");
  const welcome = await rpc<string>(f.owner, "create_event", {
    p_wedding: f.wedding,
    p_event: { name: "Welcome", kind: "other", localDate: "2027-06-10" },
  });
  await rpc(f.owner, "update_event", {
    p_wedding: f.wedding,
    p_event_id: welcome,
    p_expected_version: 1,
    p_event: { name: "Welcome", kind: "other", localDate: "2027-06-10", timeZone: "Europe/Rome" },
  });
  await rpc(f.owner, "create_timeline_item", {
    p_wedding: f.wedding,
    p_event: welcome,
    p_title: "Welcome drinks",
    p_starts_at: "2027-06-10T17:00:00Z",
  });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.wedding}/plan/day-of/agenda`);
  await expect(page.getByText(/each time shows its zone/)).toBeVisible();
  const rows = page.getByTestId("master-agenda").getByTestId("print-agenda-item");
  await expect(rows).toHaveCount(4);
  await expect(page.getByTestId("master-agenda").getByRole("heading", { level: 2 })).toHaveText([
    "Thursday, June 10, 2027",
    "Saturday, June 12, 2027",
  ]);
  await expect(rows.nth(0)).toContainText("7:00 PM GMT+2");
  await expect(rows.nth(0)).toContainText("Welcome drinks");
  await expect(rows.nth(1)).toContainText("4:00 PM EDT");
});

test("a viewer reads the master agenda; someone outside the wedding cannot", async ({ page }) => {
  const f = await fixture("master-viewer");
  const viewer = await appUser("master-viewer-b");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      f.wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${f.wedding}/plan/day-of/agenda`);
  await expect(page.getByTestId("master-agenda").getByTestId("print-agenda-item")).toHaveCount(3);
  await expect(page.getByRole("button", { name: /^Edit/ })).toHaveCount(0);

  await page.context().clearCookies();
  const stranger = await appUser("master-stranger");
  await signInViaUi(page, stranger);
  const response = await page.goto(`/app/${f.wedding}/plan/day-of/agenda`);
  expect(response?.status()).toBe(404);
  await expect(page.getByText("Vows")).toHaveCount(0);
  await expect(page.getByText("Toasts")).toHaveCount(0);
});

test("with no agenda yet, the master agenda says so and names the events", async ({ page }) => {
  const owner = await appUser("master-empty");
  const wedding = await createWedding(owner, { name: "Empty Check", tz: "America/New_York" });
  await rpc(owner, "create_event", {
    p_wedding: wedding,
    p_event: { name: "Ceremony", kind: "ceremony" },
  });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/plan/day-of/agenda`);
  await expect(page.getByTestId("master-agenda-empty")).toContainText("Nothing is scheduled yet");
  await expect(page.getByTestId("master-agenda-left-out")).toContainText(
    "No agenda yet: Ceremony.",
  );
  await page.getByTestId("master-agenda-left-out").getByRole("link", { name: "Ceremony" }).click();
  await expect(page).toHaveURL(/\/plan\/day-of\/[0-9a-f-]{36}$/);
});
