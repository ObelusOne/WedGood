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

// RF-06D: search everything. Drives the real app against the real local Supabase stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for search specs");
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

/** A wedding with one venue, one vendor, one task and one guest, all named "Zinnia ...". */
async function seeded(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: `Search ${label}` });
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await owner.client.rpc(name, { p_wedding: wedding, ...args });
    if (error) throw new Error(error.message);
    return data as string;
  };
  const venue = await rpc("create_candidate", {
    p_kind: "venue",
    p_category: "venue",
    p_name: "Zinnia Barn",
  });
  await rpc("create_candidate", {
    p_kind: "vendor",
    p_category: "florist",
    p_name: "Zinnia Florals",
  });
  await rpc("create_task", { p_title: "Zinnia tasting" });
  const guest = await rpc("create_guest", {
    p_guest: { name: "Zinnia Guest", dietary: "Shellfish allergy" },
  });
  return { owner, wedding, venue, guest };
}

async function openSearch(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Search" });
  // The shortcut listens once the page has hydrated; a press before that is not an error.
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  const box = dialog.getByRole("combobox", { name: "Search" });
  await expect(box).toBeFocused();
  return { dialog, box };
}

test("Ctrl+K opens search, results are grouped, and Enter opens the highlighted one", async ({
  page,
}) => {
  const { owner, wedding, venue } = await seeded("search-keys");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}`);
  const { dialog, box } = await openSearch(page);

  // One letter is not a search.
  await box.fill("z");
  await expect(dialog.getByText("Type at least 2 letters to search.")).toBeVisible();
  await box.fill("zinn");
  await expect(dialog.getByRole("group", { name: "Venues" })).toBeVisible();
  for (const name of ["Venues", "Vendors", "Tasks", "Guests"]) {
    await expect(dialog.getByRole("group", { name })).toBeVisible();
  }
  await expect(dialog.getByRole("option")).toHaveCount(4);
  await expect(dialog.getByRole("status")).toHaveText("4 results");
  // The first result is highlighted at once and named by the box.
  const first = dialog.getByRole("option", { name: "Zinnia Barn" });
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(box).toHaveAttribute("aria-activedescendant", (await first.getAttribute("id"))!);

  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("option", { name: "Zinnia Florals" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/app/${wedding}/discover/${venue}$`));
  await expect(dialog).toBeHidden();
});

test("no matches says what search reads; Escape closes and returns focus to the button", async ({
  page,
}) => {
  const { owner, wedding } = await seeded("search-none");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}`);
  const button = page.getByRole("button", { name: "Search everything" });
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Search" });
  const box = dialog.getByRole("combobox", { name: "Search" });
  await expect(box).toBeFocused();
  await expect(dialog.getByText(/by name or title/)).toBeVisible();

  await box.fill("qqqzzz");
  await expect(
    dialog.getByText("No matches for “qqqzzz”. Search reads names and titles only."),
  ).toBeVisible();
  await expect(dialog.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
});

test("recent items come back on the next open; guests are never remembered", async ({ page }) => {
  const { owner, wedding, venue } = await seeded("search-recent");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}`);

  let { dialog, box } = await openSearch(page);
  await box.fill("zinnia guest");
  await dialog.getByRole("option", { name: "Zinnia Guest" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${wedding}/guests/`));
  await expect(dialog).toBeHidden();

  ({ dialog, box } = await openSearch(page));
  await box.fill("zinnia barn");
  await dialog.getByRole("option", { name: "Zinnia Barn" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${wedding}/discover/${venue}$`));
  await expect(dialog).toBeHidden();

  ({ dialog } = await openSearch(page));
  const recent = dialog.getByRole("listbox", { name: "Recent items" });
  await expect(recent.getByRole("option")).toHaveCount(1);
  await expect(recent.getByRole("option", { name: /Zinnia Barn/ })).toBeVisible();
  const stored = await page.evaluate(() =>
    Object.entries(localStorage)
      .filter(([k]) => k.startsWith("wedding-search-recents:"))
      .map(([, v]) => v)
      .join(""),
  );
  expect(stored).toContain("Zinnia Barn");
  expect(stored).not.toContain("Guest");
  expect(stored).not.toContain("Shellfish");
});

test("a viewer searches venues, vendors and tasks but never guests", async ({ page }) => {
  const { owner, wedding } = await seeded("search-viewer");
  const viewer = await appUser("search-viewer-member");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  expect(owner.id).not.toBe(viewer.id);
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}`);
  const { dialog, box } = await openSearch(page);
  await expect(
    dialog.getByText(/Search venues, vendors, bookings and tasks by name/),
  ).toBeVisible();
  await box.fill("zinnia");
  await expect(dialog.getByRole("option")).toHaveCount(3);
  await expect(dialog.getByRole("group", { name: "Guests" })).toHaveCount(0);
  await expect(dialog.getByRole("option", { name: "Zinnia Guest" })).toHaveCount(0);
});

test("another wedding's records never appear", async ({ page }) => {
  const mine = await seeded("search-mine");
  const theirs = await seeded("search-theirs");
  expect(theirs.wedding).not.toBe(mine.wedding);
  await signInViaUi(page, mine.owner);
  await page.goto(`/app/${mine.wedding}`);
  const { dialog, box } = await openSearch(page);
  await box.fill("zinnia");
  await expect(dialog.getByRole("option")).toHaveCount(4);
  const hrefs = await dialog
    .getByRole("option")
    .evaluateAll((els) => els.map((e) => e.getAttribute("href")));
  for (const href of hrefs) expect(href).toContain(`/app/${mine.wedding}/`);
  // Direct requests for someone else's workspace are the usual 404, not an empty list.
  const direct = await page.request.get(`/app/${theirs.wedding}/search?q=zinnia`);
  expect(direct.status()).toBe(404);
});

test("the endpoint answers JSON, is never cached, and sends signed-out visitors to sign in", async ({
  page,
  browser,
}) => {
  const { owner, wedding } = await seeded("search-endpoint");
  await signInViaUi(page, owner);
  const res = await page.request.get(`/app/${wedding}/search?q=zinnia`);
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toContain("no-store");
  const body = (await res.json()) as { results: { kind: string }[] };
  expect(body.results.length).toBe(4);
  const short = await page.request.get(`/app/${wedding}/search?q=z`);
  expect(((await short.json()) as { results: unknown[] }).results).toEqual([]);

  const guestless = await browser.newContext();
  const out = await guestless.request.get(`/app/${wedding}/search?q=zinnia`, { maxRedirects: 0 });
  expect(out.status()).toBeGreaterThanOrEqual(300);
  expect(out.status()).toBeLessThan(400);
  await guestless.close();
});

test("a member who searches faster than a person can type is asked to wait", async ({ page }) => {
  const { owner, wedding } = await seeded("search-limit");
  await signInViaUi(page, owner);
  const url = `/app/${wedding}/search?q=zinnia`;
  let limited: Awaited<ReturnType<typeof page.request.get>> | null = null;
  for (let i = 0; i < 125 && !limited; i++) {
    const res = await page.request.get(url);
    if (res.status() === 429) limited = res;
    else expect(res.status()).toBe(200);
  }
  expect(limited).not.toBeNull();
  expect(Number(limited!.headers()["retry-after"])).toBeGreaterThanOrEqual(1);
  expect(await limited!.json()).toMatchObject({ error: "wait" });
  // A query too short to search costs nothing, so the box is not locked out by it.
  expect((await page.request.get(`/app/${wedding}/search?q=z`)).status()).toBe(200);
});

for (const width of [320, 1280]) {
  test(`search passes axe and reflows at ${width}px`, async ({ page }) => {
    const { owner, wedding } = await seeded(`search-a11y-${width}`);
    await page.setViewportSize({ width, height: 800 });
    await signInViaUi(page, owner);
    await page.goto(`/app/${wedding}`);
    const button = page.getByRole("button", { name: "Search everything" });
    const box = await button.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
    await button.click();
    const dialog = page.getByRole("dialog", { name: "Search" });
    await dialog.getByRole("combobox", { name: "Search" }).fill("zinnia");
    await expect(dialog.getByRole("option")).toHaveCount(4);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    for (const option of await dialog.getByRole("option").all()) {
      expect((await option.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
  });
}
