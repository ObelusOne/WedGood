import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  type TestUser,
} from "../integration/helpers";
import { openView, pinLayout } from "./pick";

// GC-9 (ADR-077): View › Columns on table views. Ticks save for this browser and page at once,
// Reset returns to the page's defaults, the name column always shows, and List keeps its fields.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) throw new Error("CI must provide the local Supabase stack");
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

async function rpc<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

const headers = (page: Page) =>
  page.getByTestId("guest-collection").getByRole("columnheader").allInnerTexts();
const chooser = (page: Page) => page.getByTestId("column-chooser");

test("the guest table shows Priority and Side by default; Columns adds, removes and resets", async ({
  page,
}) => {
  const owner = await appUser("columns-guests");
  const w = await createWedding(owner, { name: "Columns Wedding" });
  await rpc(
    owner.client.rpc("create_guest", {
      p_wedding: w,
      p_guest: { name: "Ana Example", email: "ana@example.test", wedding_party: true },
    }),
  );
  await signInViaUi(page, owner);
  await pinLayout(page, w, "table");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${w}/guests`);

  const before = (await headers(page)).map((h) => h.trim().toLowerCase());
  expect(before).toEqual(expect.arrayContaining(["guest", "priority", "side"]));
  expect(before).not.toContain("email");
  expect(before).not.toContain("phone");
  expect(before).not.toContain("wedding party");

  await openView(page);
  const form = chooser(page);
  await expect(form.getByRole("group", { name: "Columns" })).toBeVisible();
  await expect(form).toContainText("Guest always shows.");
  await expect(form.getByRole("checkbox", { name: "Email" })).not.toBeChecked();
  await expect(form.getByRole("checkbox", { name: "Priority" })).toBeChecked();
  await new AxeBuilder({ page })
    .include("[data-testid=view-menu]")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze()
    .then((r) => expect(r.violations.map((v) => v.id)).toEqual([]));

  // By keyboard: tick Email and Wedding party, untick Priority; each saves at once.
  await form.getByRole("checkbox", { name: "Email" }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("columnheader", { name: /Email/ })).toBeVisible();
  await form.getByRole("checkbox", { name: "Wedding party" }).check();
  await expect(page.getByRole("columnheader", { name: /Wedding party/ })).toBeVisible();
  await form.getByRole("checkbox", { name: "Priority" }).uncheck();
  await expect(page.getByRole("columnheader", { name: /Priority/ })).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "ana@example.test" })).toBeVisible();

  // Kept for this browser: a reload shows the same columns.
  await page.reload();
  const after = (await headers(page)).map((h) => h.trim().toLowerCase());
  expect(after).toEqual(expect.arrayContaining(["email", "wedding party"]));
  expect(after).not.toContain("priority");

  // The list keeps its own fields whatever the table shows.
  await page.goto(`/app/${w}/guests?layout=list`);
  await openView(page);
  await expect(chooser(page)).toHaveCount(0);

  // Reset goes back to the defaults and the boxes follow.
  await page.goto(`/app/${w}/guests`);
  await openView(page);
  await chooser(page).getByRole("button", { name: "Reset columns" }).click();
  await expect(page.getByRole("columnheader", { name: /Email/ })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: /Priority/ })).toBeVisible();
  await expect(chooser(page).getByRole("checkbox", { name: "Email" })).not.toBeChecked();
  await expect(chooser(page).getByRole("button", { name: "Reset columns" })).toHaveCount(0);
});

test("another table page (Events) has its own column choice", async ({ page }) => {
  const owner = await appUser("columns-events");
  const w = await createWedding(owner, { name: "Columns Events" });
  await rpc(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12" },
    }),
  );
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${w}/plan/events?layout=table`);
  const table = page.getByRole("table");
  await expect(table).toBeVisible();
  await openView(page);
  // The first column on offer (Status and the name are not choices).
  const box = chooser(page).getByRole("checkbox").first();
  const victim = ((await box.locator("xpath=..").innerText()) ?? "").trim();
  expect(victim).not.toBe("");
  await expect(table.getByRole("columnheader", { name: victim, exact: true })).toBeVisible();
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(table.getByRole("columnheader", { name: victim, exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/layout=table/);
  // Kept for this page after leaving and coming back.
  await page.goto(`/app/${w}/guests`);
  await page.goto(`/app/${w}/plan/events?layout=table`);
  await expect(
    page.getByRole("table").getByRole("columnheader", { name: victim, exact: true }),
  ).toHaveCount(0);
});
