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

// RD-01B: Quick add lives in the masthead, so nothing it does can cover a control.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for covered-control specs");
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

const sql = <T extends Record<string, unknown>>(q: string, args: unknown[] = []) =>
  withSuperuser(async (db) => (await db.query<T>(q, args)).rows);

async function setup(label: string, role: "owner" | "viewer" = "owner") {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: "Covered", date: "2031-06-15" });
  await sql(
    "insert into public.candidates (wedding_id, kind, category, name) values ($1,'venue','venue','Garden Hall')",
    [wedding],
  );
  for (const n of ["Ada", "Bea", "Cy"]) {
    await sql("insert into public.guests (wedding_id, full_name) values ($1,$2)", [wedding, n]);
  }
  if (role === "owner") return { user: owner, wedding };
  const viewer = await appUser(`${label}-viewer`);
  await sql("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
    wedding,
    viewer.id,
  ]);
  return { user: viewer, wedding };
}

/** What a finger would hit at the centre of an element, and whether that is the element itself. */
async function centerHits(page: Page, locator: ReturnType<Page["getByRole"]>) {
  await locator.scrollIntoViewIfNeeded();
  const handle = await locator.elementHandle();
  return page.evaluate((el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!hit && (el === hit || el.contains(hit));
  }, handle);
}

test("Quick add sits in the masthead and no center tap on Filters, the last row or the nav is intercepted at 320px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { user, wedding } = await setup("covered-owner");
  await signInViaUi(page, user);

  for (const path of [`/app/${wedding}/guests`, `/app/${wedding}/discover/venues`]) {
    await page.goto(path);
    const fab = page.getByRole("button", { name: "Quick add", exact: true });
    const header = page.locator("header").first();
    const [f, h] = [(await fab.boundingBox())!, (await header.boundingBox())!];
    expect(f.width).toBeGreaterThanOrEqual(44);
    expect(f.height).toBeGreaterThanOrEqual(44);
    expect(f.y).toBeGreaterThanOrEqual(h.y);
    expect(f.y + f.height).toBeLessThanOrEqual(h.y + h.height);
    expect(f.x + f.width).toBeLessThanOrEqual(320);
    // Everything in the masthead stays reachable: Home, Settings, theme and Quick add.
    for (const name of ["Home", "Settings", "Quick add"]) {
      const target = page.getByRole(name === "Quick add" ? "button" : "link", {
        name,
        exact: true,
      });
      expect(await centerHits(page, target.first())).toBe(true);
    }
    const filters = page.getByRole("button", { name: /^Filters/ }).first();
    if (await filters.count()) expect(await centerHits(page, filters)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
  }

  // The last row scrolls clear of the bottom bar, and nothing floats over it.
  await page.goto(`/app/${wedding}/guests`);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const lastLink = page.getByRole("link", { name: "Cy" }).first();
  expect(await centerHits(page, lastLink)).toBe(true);
  const nav = (await page.getByRole("navigation", { name: "Workspace" }).boundingBox())!;
  const row = (await lastLink.boundingBox())!;
  expect(row.y + row.height).toBeLessThanOrEqual(nav.y);

  await page.screenshot({ path: "test-results/screenshots/rd01b-guests-320.png" });
});

test("Quick add opens beneath the button, stays on screen and closes by Escape, outside tap and choice", async ({
  page,
}) => {
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    const { user, wedding } = await setup(`covered-menu-${width}`);
    await signInViaUi(page, user);
    await page.goto(`/app/${wedding}/guests`);
    const fab = page.getByRole("button", { name: "Quick add", exact: true });
    const menu = page.getByRole("list", { name: "Quick add options" });

    await fab.click();
    await expect(menu).toBeVisible();
    await expect(menu).toHaveCSS("opacity", "1");
    const [m, f] = [
      (await menu.boundingBox())!,
      (await page.getByRole("button", { name: "Close quick add" }).boundingBox())!,
    ];
    expect(m.y).toBeGreaterThanOrEqual(f.y + f.height);
    expect(m.x).toBeGreaterThanOrEqual(0);
    expect(m.x + m.width).toBeLessThanOrEqual(width);
    // Every option is tappable: the dim layer is below the masthead.
    for (const option of await menu.getByRole("listitem").all()) {
      expect(await centerHits(page, option.getByRole("link").or(option.getByRole("button")))).toBe(
        true,
      );
    }
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({ path: `test-results/screenshots/rd01b-menu-${width}.png` });

    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(fab).toBeFocused();

    await fab.click();
    await expect(menu).toBeVisible();
    await page.mouse.click(10, 600);
    await expect(menu).toBeHidden();
    await expect(fab).toHaveAttribute("aria-expanded", "false");

    await fab.click();
    await menu.getByRole("link", { name: "Add guest" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(menu).toBeHidden();
  }
});

test("a viewer gets no Quick add and the masthead still reads", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { user, wedding } = await setup("covered-viewer", "viewer");
  await signInViaUi(page, user);
  await page.goto(`/app/${wedding}/guests`);
  await expect(page.getByTestId("quick-add")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Home", exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("the landing header keeps Sign in tappable at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  const signIn = page.getByRole("link", { name: "Sign in" });
  const create = page.getByRole("link", { name: "Create account" });
  for (const link of [signIn, create]) {
    expect(await centerHits(page, link)).toBe(true);
    const box = (await link.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  }
  const [a, b] = [(await signIn.boundingBox())!, (await create.boundingBox())!];
  expect(a.x + a.width).toBeLessThanOrEqual(b.x);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.screenshot({ path: "test-results/screenshots/rd01b-landing-320.png" });
});
