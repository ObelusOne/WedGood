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

// EVT-3: the Events page's "Add several events", with the same suggestions as onboarding. Drives
// the real app against the real local Supabase stack. Every name is synthetic.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for event specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";

/** An event chip, by its visible label: the checkbox under it is visually hidden (EVT-3). */
const chip = (scope: Page | Locator, name: string) =>
  scope.getByTestId("event-chips").getByText(name, { exact: true });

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

async function addEvents(user: TestUser, wedding: string, names: string[]) {
  const { error } = await user.client.rpc("create_events", {
    p_wedding: wedding,
    p_events: names.map((name) => ({ name, kind: "other" })),
  });
  if (error) throw new Error(error.message);
}

async function eventRows(wedding: string) {
  return withSuperuser(
    async (db) =>
      (
        await db.query(
          "select name, kind, to_char(local_date, 'YYYY-MM-DD') d from public.events where wedding_id=$1 order by name",
          [wedding],
        )
      ).rows,
  );
}

test("Add several events offers what isn't there yet and adds them together", async ({ page }) => {
  const owner = await appUser("several-owner");
  const w = await createWedding(owner, { name: "Several (example)" });
  const { error } = await owner.client.rpc("create_event", {
    p_wedding: w,
    p_event: { name: "Ceremony", kind: "ceremony" },
  });
  if (error) throw new Error(error.message);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, owner);

  await page.goto(`/app/${w}/plan/events`);
  await page.getByRole("button", { name: "Add several events" }).click();
  const tray = page.getByRole("dialog", { name: "Add several events" });
  await expect(tray.getByText("Already added: Ceremony.")).toBeVisible();
  await expect(tray.getByTestId("event-chips").locator("label")).toHaveText([
    "Reception",
    "Rehearsal dinner",
    "Welcome party",
    "Brunch",
  ]);

  // Nothing chosen: the tray says so and stays.
  await tray.getByRole("button", { name: "Add events" }).click();
  await expect(tray.getByText("Choose at least one event.")).toBeVisible();

  // A name the wedding already uses is refused as it is typed.
  await tray.getByLabel("Something else?").fill("ceremony");
  await tray.getByRole("button", { name: "Add this event" }).click();
  await expect(tray.getByText("You already have an event called Ceremony.")).toBeVisible();

  await chip(tray, "Reception").click();
  await tray.getByLabel("Something else?").fill("Golf outing");
  await tray.getByLabel("Something else?").press("Enter");
  // Enter added the name; it did not send the form.
  await expect(tray).toBeVisible();
  await tray.getByLabel("Golf outing date").fill("2099-06-11");
  const results = await new AxeBuilder({ page })
    .include("dialog[open]")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  await tray.getByRole("button", { name: "Add 2 events" }).click();

  await expect(page.getByText("Added 2 events.")).toBeVisible();
  await expect(tray).toHaveCount(0);
  const index = page.getByTestId("events-index");
  await expect(index).toContainText("Reception");
  await expect(index).toContainText("Golf outing");
  expect(await eventRows(w)).toEqual([
    { name: "Ceremony", kind: "ceremony", d: null },
    { name: "Golf outing", kind: "other", d: "2099-06-11" },
    { name: "Reception", kind: "reception", d: null },
  ]);

  // Home's link opens the same tray, now without the events just added.
  await page.goto(`/app/${w}/plan/events?several=1`);
  await expect(tray.getByText("Already added:")).toContainText("Golf outing");
  await expect(tray.getByTestId("event-chips").locator("label")).toHaveText([
    "Rehearsal dinner",
    "Welcome party",
    "Brunch",
  ]);
});

test("a refused batch keeps every chip, date and the count as they were", async ({ page }) => {
  const owner = await appUser("several-refused");
  const w = await createWedding(owner, { name: "Refused (example)" });
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, owner);
  await page.goto(`/app/${w}/plan/events?several=1`);
  const tray = page.getByRole("dialog", { name: "Add several events" });
  await chip(tray, "Reception").click();
  await chip(tray, "Brunch").click();
  await tray.getByLabel("Brunch date").fill("2099-06-13");
  // Someone else adds a Reception meanwhile, so the server refuses the whole batch.
  await addEvents(owner, w, ["Reception"]);
  await tray.getByRole("button", { name: "Add 2 events" }).click();
  await expect(tray.getByText("You already have an event called Reception.")).toBeVisible();
  // React resets a form after its action; the chips must still show what is chosen.
  await expect(tray.getByRole("checkbox", { name: "Reception" })).toBeChecked();
  await expect(tray.getByRole("checkbox", { name: "Brunch" })).toBeChecked();
  await expect(tray.getByLabel("Brunch date")).toHaveValue("2099-06-13");
  expect(await eventRows(w)).toEqual([{ name: "Reception", kind: "other", d: null }]);

  // Turning the clash off clears the message, and the rest is added.
  await chip(tray, "Reception").click();
  await expect(tray.getByText("You already have an event called Reception.")).toHaveCount(0);
  await tray.getByRole("button", { name: "Add 1 event" }).click();
  await expect(page.getByText("Added Brunch.")).toBeVisible();
  expect(await eventRows(w)).toEqual([
    { name: "Brunch", kind: "brunch", d: "2099-06-13" },
    { name: "Reception", kind: "other", d: null },
  ]);
});

test("the tray counts the events already there against the 12-event limit", async ({ page }) => {
  const owner = await appUser("several-limit");
  const w = await createWedding(owner, { name: "Limit (example)" });
  await addEvents(
    owner,
    w,
    Array.from({ length: 10 }, (_, i) => `Party ${i + 1}`),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, owner);

  await page.goto(`/app/${w}/plan/events?several=1`);
  const tray = page.getByRole("dialog", { name: "Add several events" });
  await chip(tray, "Reception").click();
  await chip(tray, "Brunch").click();
  await chip(tray, "Ceremony").click();
  await expect(tray.getByText("You have 10 events, so you can add 2 more.")).toBeVisible();
  await expect(tray.getByRole("checkbox", { name: "Ceremony" })).not.toBeChecked();
  await tray.getByRole("button", { name: "Add 2 events" }).click();
  await expect(page.getByText("Added 2 events.")).toBeVisible();

  // Twelve: the button is gone; adding one at a time still explains the limit there.
  await expect(page.getByRole("button", { name: "Add several events" })).toHaveCount(0);
  expect(await eventRows(w)).toHaveLength(12);
});

test("only people who manage guests can add several; it reflows at 320px", async ({ page }) => {
  const owner = await appUser("several-roles");
  const viewer = await appUser("several-viewer");
  const w = await createWedding(owner, { name: "Roles (example)" });
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role, permissions) values ($1, $2, 'editor', '{}')",
      [w, viewer.id],
    ),
  );

  await page.setViewportSize({ width: 320, height: 700 });
  await signInViaUi(page, owner);
  await page.goto(`/app/${w}/plan/events?several=1`);
  const tray = page.getByRole("dialog", { name: "Add several events" });
  await chip(tray, "Ceremony").click();
  await chip(tray, "Rehearsal dinner").click();
  await expect(tray.getByLabel("Rehearsal dinner date")).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  await page.screenshot({
    path: "test-results/screenshots/320/events-add-several.png",
    fullPage: true,
  });
  await tray.getByRole("button", { name: "Add 2 events" }).click();
  await expect(page.getByText("Added 2 events.")).toBeVisible();
  await page.screenshot({
    path: "test-results/screenshots/320/events-after-several.png",
    fullPage: true,
  });

  await page.context().clearCookies();
  await signInViaUi(page, viewer);
  await page.goto(`/app/${w}/plan/events`);
  await expect(page.getByRole("heading", { name: "Events", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add several events" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add an event" })).toHaveCount(0);
});
