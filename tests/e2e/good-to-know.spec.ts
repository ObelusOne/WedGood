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

// Good to know on a record's What's included tab (ADR-082 amendment). Real app, real local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for the Good to know spec");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const SHOTS = process.env.E2E_SHOTS_DIR;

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

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function venue(owner: TestUser, wedding: string) {
  const { data, error } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Harbour Hall",
  });
  if (error) throw new Error(error.message);
  return data as string;
}

test("at 390 by keyboard: add, change and remove what's good to know", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const owner = await appUser("gtk-e2e");
  const wedding = await createWedding(owner);
  const hall = await venue(owner, wedding);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/${hall}?tab=included`);

  const section = page.getByTestId("good-to-know");
  await expect(section.getByRole("heading", { name: "Good to know" })).toBeVisible();
  await expect(section).toContainText("such as a curfew or no confetti. Nothing noted yet.");
  const add = section.getByRole("button", {
    name: "Add something good to know about Harbour Hall",
  });
  await add.focus();
  await page.keyboard.press("Enter");
  const tray = page.getByRole("dialog", { name: "Good to know about Harbour Hall" });
  const field = tray.getByLabel("Good to know");
  await expect(field).toBeFocused();
  // A blank line is refused with its reason, and nothing is added.
  await page.keyboard.press("Enter");
  await expect(tray.getByText("Write what's good to know, such as a curfew.")).toBeVisible();
  await field.fill("Music ends by   11:00 pm");
  await page.keyboard.press("Enter");
  await expect(tray).toBeHidden();
  const items = section.getByTestId("good-to-know-item");
  await expect(items).toHaveText(["Music ends by 11:00 pmEdit"]);
  await noSidewaysScroll(page);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/good-to-know-390.png`, fullPage: true });

  await section.getByRole("button", { name: "Edit “Music ends by 11:00 pm”" }).click();
  await tray.getByLabel("Good to know").fill("Music ends by midnight");
  await tray.getByRole("button", { name: "Save" }).click();
  await expect(tray).toBeHidden();
  await expect(items).toHaveText(["Music ends by midnightEdit"]);

  await section.getByRole("button", { name: "Edit “Music ends by midnight”" }).click();
  await tray.getByRole("button", { name: "Remove" }).click();
  await tray.getByRole("button", { name: "Yes, remove" }).click();
  await expect(tray).toBeHidden();
  await expect(items).toHaveCount(0);
  const rows = await withSuperuser((db) =>
    db.query(
      "select count(*)::int as n from public.candidate_good_to_know where candidate_id = $1",
      [hall],
    ),
  );
  expect(rows.rows[0].n).toBe(0);
});

test("a viewer reads the list without a way to change it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const owner = await appUser("gtk-e2e-owner");
  const wedding = await createWedding(owner);
  const hall = await venue(owner, wedding);
  await owner.client.rpc("add_good_to_know", {
    p_wedding: wedding,
    p_candidate: hall,
    p_body: "No confetti or open flames",
  });
  const viewer = await appUser("gtk-e2e-viewer");
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role, permissions) values ($1,$2,'viewer','{}')",
      [wedding, viewer.id],
    ),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/discover/${hall}?tab=included`);
  const section = page.getByTestId("good-to-know");
  await expect(section.getByTestId("good-to-know-item")).toHaveText(["No confetti or open flames"]);
  await expect(section.getByRole("button")).toHaveCount(0);
  await axe(page);
});

test("side by side, each venue's Good to know sits with What's included", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const owner = await appUser("gtk-e2e-compare");
  const wedding = await createWedding(owner);
  const hall = await venue(owner, wedding);
  const { data: barn } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Willow Barn",
  });
  await owner.client.rpc("add_good_to_know", {
    p_wedding: wedding,
    p_candidate: hall,
    p_body: "Music ends by 11:00 pm",
  });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/venues/compare?ids=${hall}&ids=${barn as string}`);
  const row = page.getByTestId("side-by-side-table").getByRole("row", { name: /^Good to know/ });
  await expect(row).toContainText("Music ends by 11:00 pm");
  await expect(row).toContainText("Nothing noted");
  await axe(page);
});
