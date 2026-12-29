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

// ADR-040, ADR-071: the list's tick boxes also drive bulk changes, through the shared Change menu. Real app, real local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for bulk edit specs");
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

async function mk(owner: TestUser, wedding: string, name: string, kind = "venue", category = kind) {
  const { data, error } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: kind,
    p_category: category,
    p_name: name,
  });
  if (error) throw error;
  return data as string;
}

async function stages_(wedding: string) {
  return withSuperuser(async (db) => {
    const r = await db.query<{
      name: string;
      stage: string;
      category: string;
      venue_category: string | null;
      archived: boolean;
    }>(
      `select name, stage, category, venue_category, archived_at is not null as archived
         from public.candidates where wedding_id = $1 order by name`,
      [wedding],
    );
    return r.rows;
  });
}

/** Whole page, or just `within` (an open menu floats over list controls, which axe then reads as crowded). */
async function axe(page: Page, within?: string) {
  const builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]);
  const results = await (within ? builder.include(within) : builder).analyze();
  expect(results.violations).toEqual([]);
}

const box = (page: Page, name: string) =>
  page.getByRole("checkbox", { name: `Select ${name}` }).first();

const change = async (page: Page, bar: Locator, count: string, item: string | RegExp) => {
  await bar.getByRole("button", { name: `Change ${count}` }).click();
  await page.getByRole("menuitem", { name: item }).click();
};

test("venues: one Change menu; every change previews first and saves only on confirm", async ({
  page,
}) => {
  const owner = await appUser("bulk-venues");
  const wedding = await createWedding(owner, { name: "Bulk venues" });
  for (const name of ["Alder Hall", "Birch Barn", "Cedar Court"]) await mk(owner, wedding, name);
  const booked = await mk(owner, wedding, "Dogwood Estate");
  await withSuperuser((db) =>
    db.query("update public.candidates set stage = 'booked' where id = $1", [booked]),
  );
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/venues?layout=list`);

  // No bar (and so no Select all) until something is ticked (ADR-071).
  const bar = page.getByRole("region", { name: "Selected venues" });
  await expect(bar).toHaveCount(0);
  await expect(page.getByTestId("select-all")).toHaveCount(0);
  await box(page, "Alder Hall").check();
  await bar.getByTestId("select-all").check();
  await expect(bar).toContainText("4 venues selected.");

  // Keyboard: the menu opens on the first item, arrows move, Escape returns to the button.
  const menuButton = bar.getByRole("button", { name: "Change 4 venues" });
  await menuButton.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Change 4 venues" });
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Type of venue…" })).toBeFocused();
  await axe(page, '[role="menu"]');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bulk-menu-1280.png` });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(menuButton).toBeFocused();

  // Status: choose in the tray; the booked venue is skipped.
  await change(page, bar, "4 venues", "Change the status…");
  const confirm = page.getByRole("dialog", { name: /^Change the status: 4 venues/ });
  await confirm.getByLabel("Set to").selectOption("considering");
  await expect(confirm.getByTestId("bulk-preview")).toContainText("3 will change.");
  await expect(confirm.getByTestId("bulk-preview")).toContainText("Dogwood Estate skipped.");
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bulk-confirm-1280.png` });
  await confirm.getByRole("button", { name: "Move to Considering (3)" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByText("Moved 3 venues to Considering. 1 skipped.")).toBeVisible();
  expect((await stages_(wedding)).map((r) => r.stage)).toEqual([
    "considering",
    "considering",
    "considering",
    "booked",
  ]);

  // A new type of venue, added from the picker as a household is on the guest list.
  await bar.getByRole("button", { name: "Clear selection" }).click();
  await box(page, "Alder Hall").check();
  await box(page, "Birch Barn").check();
  await change(page, bar, "2 venues", "Type of venue…");
  const typeTray = page.getByRole("dialog", { name: /^Type of venue: 2 venues/ });
  await expect(typeTray.getByRole("button", { name: "Choose a value" })).toBeDisabled();
  await typeTray.getByRole("button", { name: /^Type of venue/ }).click();
  await typeTray.getByRole("combobox", { name: /^Search Type of venue/ }).fill("Barn");
  await typeTray.getByRole("option", { name: "Add new type “Barn”" }).click();
  await expect(typeTray.getByTestId("bulk-preview")).toContainText(
    "Adds a new type of venue, Barn.",
  );
  await typeTray.getByRole("button", { name: "Set type to Barn (2)" }).click();
  await expect(typeTray).toBeHidden();

  // An existing type; closing the preview saves nothing.
  await bar.getByRole("button", { name: "Clear selection" }).click();
  await box(page, "Cedar Court").check();
  const pickBarn = async () => {
    await change(page, bar, "1 venue", "Type of venue…");
    const tray = page.getByRole("dialog", { name: /^Type of venue: 1 venue/ });
    await tray.getByRole("button", { name: /^Type of venue/ }).click();
    await tray.getByRole("option", { name: "Barn", exact: true }).click();
    await expect(tray.getByTestId("bulk-preview")).toContainText("1 will change.");
    return tray;
  };
  let typeConfirm = await pickBarn();
  await typeConfirm.getByRole("button", { name: "Cancel" }).click();
  await expect(typeConfirm).toBeHidden();
  expect((await stages_(wedding))[2]!.venue_category).toBeNull();
  typeConfirm = await pickBarn();
  await typeConfirm.getByRole("button", { name: "Set type to Barn (1)" }).click();
  await expect(page.getByText("Set 1 venue to Barn.")).toBeVisible();
  expect((await stages_(wedding)).map((r) => r.venue_category)).toEqual([
    "Barn",
    "Barn",
    "Barn",
    null,
  ]);

  // Favorites open a preview too; the menu then offers the way back.
  await change(page, bar, "1 venue", "Add to favorites…");
  const fav = page.getByRole("dialog", { name: /^Add to favorites: 1 venue/ });
  await expect(fav.getByTestId("bulk-preview")).toContainText("1 will change.");
  await fav.getByRole("button", { name: "Add to favorites (1)" }).click();
  await expect(page.getByText("Added 1 venue to favorites.")).toBeVisible();
  await bar.getByRole("button", { name: "Change 1 venue" }).click();
  await expect(page.getByRole("menuitem", { name: "Remove from favorites…" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Add to favorites…" })).toHaveCount(0);
  await page.keyboard.press("Escape");
});

test("vendors on a phone: the same Change menu, type change, then Remove (a booked one stays)", async ({
  page,
}) => {
  const owner = await appUser("bulk-vendors");
  const wedding = await createWedding(owner, { name: "Bulk vendors" });
  await mk(owner, wedding, "Lantern Photo", "vendor", "photographer");
  await mk(owner, wedding, "Petal Co", "vendor", "other");
  const booked = await mk(owner, wedding, "Sound Waves", "vendor", "music");
  await withSuperuser((db) =>
    db.query("update public.candidates set stage = 'booked' where id = $1", [booked]),
  );
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto(`/app/${wedding}/discover/vendors`);

  await box(page, "Petal Co").check();
  const bar = page.getByRole("region", { name: "Selected vendors" });
  await bar.getByRole("button", { name: "Change 1 vendor" }).click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bulk-actions-320.png` });
  await page.getByRole("menuitem", { name: "Type of vendor…" }).click();
  const tray = page.getByRole("dialog", { name: /^Type of vendor: 1 vendor/ });
  await tray.getByLabel("Type of vendor").selectOption("florist");
  await axe(page);
  await tray.getByRole("button", { name: "Change to Florist (1)" }).click();
  await expect(tray).toBeHidden();
  expect((await stages_(wedding)).find((r) => r.name === "Petal Co")?.category).toBe("florist");

  await bar.getByTestId("select-all").check();
  await change(page, bar, "3 vendors", "Remove from your list…");
  const remove = page.getByRole("dialog", { name: /^Remove from your list: 3 vendors/ });
  await expect(remove.getByTestId("bulk-preview")).toContainText("Sound Waves skipped.");
  await remove.getByRole("button", { name: "Remove from your list (2)" }).click();
  await expect(remove).toBeHidden();
  await expect(page.getByText("Removed 2 vendors from your list. 1 skipped.")).toBeVisible();
  expect((await stages_(wedding)).map((r) => [r.name, r.archived])).toEqual([
    ["Lantern Photo", true],
    ["Petal Co", true],
    ["Sound Waves", false],
  ]);
  await expect(bar).toContainText("1 vendor selected.");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("Remove always asks first, and removing every pick hands focus to a tick box", async ({
  page,
}) => {
  const owner = await appUser("bulk-remove");
  const wedding = await createWedding(owner, { name: "Bulk remove" });
  await mk(owner, wedding, "Alder Hall");
  await mk(owner, wedding, "Birch Barn");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/venues`);
  await box(page, "Alder Hall").check();
  const bar = page.getByRole("region", { name: "Selected venues" });
  await change(page, bar, "1 venue", "Remove from your list…");
  const dialog = page.getByRole("dialog", { name: /^Remove from your list: 1 venue/ });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect((await stages_(wedding))[0]!.archived).toBe(false);
  // Cancelling keeps the selection and its bar.
  await expect(bar).toContainText("1 venue selected.");
  await expect(box(page, "Alder Hall")).toBeChecked();

  await change(page, bar, "1 venue", "Remove from your list…");
  await dialog.getByRole("button", { name: "Remove from your list (1)" }).click();
  await expect(page.getByText("Removed 1 venue from your list.")).toBeVisible();
  await expect(bar).toHaveCount(0);
  await expect(box(page, "Birch Barn")).toBeFocused();
  expect((await stages_(wedding)).map((r) => [r.name, r.archived])).toEqual([
    ["Alder Hall", true],
    ["Birch Barn", false],
  ]);
});

test("a status preview from a filtered compact list, with two records of the same name (RD-04B)", async ({
  page,
}) => {
  const owner = await appUser("bulk-same-name");
  const wedding = await createWedding(owner, { name: "Bulk same name" });
  await mk(owner, wedding, "Rose Hall");
  await mk(owner, wedding, "Rose Hall");
  const booked = await mk(owner, wedding, "Rose Hall Annex");
  await mk(owner, wedding, "Birch Barn");
  await withSuperuser((db) =>
    db.query("update public.candidates set stage = 'booked' where id = $1", [booked]),
  );
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/discover/venues?q=rose&spacing=compact`);
  await expect(page.locator("li[id^=candidate-]")).toHaveCount(3);
  // Neither place nor category tells the two apart, so their tick boxes carry their position.
  await page.getByRole("checkbox", { name: "Select Rose Hall (1 of 2)" }).check();
  await page.getByRole("checkbox", { name: "Select Rose Hall (2 of 2)" }).check();
  await box(page, "Rose Hall Annex").check();
  const bar = page.getByRole("region", { name: "Selected venues" });
  await expect(bar).toContainText("3 venues selected.");
  await change(page, bar, "3 venues", "Change the status…");
  const tray = page.getByRole("dialog", { name: /^Change the status: 3 venues/ });
  await tray.getByLabel("Set to").selectOption("contacted");
  const preview = tray.getByTestId("bulk-preview");
  await expect(preview).toContainText("2 will change.");
  await expect(preview).toContainText("Rose Hall Annex skipped.");
  await axe(page);
  // Cancelling changes nothing and keeps the picks, the search and the spacing.
  await page.keyboard.press("Escape");
  await expect(tray).toBeHidden();
  expect((await stages_(wedding)).map((r) => r.stage)).toEqual([
    "saved",
    "saved",
    "saved",
    "booked",
  ]);
  await expect(bar).toContainText("3 venues selected.");
  await expect(page).toHaveURL(/q=rose/);
  await expect(page).toHaveURL(/spacing=compact/);
});

test("a viewer can tick and compare but gets no bulk actions", async ({ page }) => {
  const owner = await appUser("bulk-owner");
  const wedding = await createWedding(owner, { name: "Bulk viewer" });
  await mk(owner, wedding, "Alder Hall");
  await mk(owner, wedding, "Birch Barn");
  const viewer = await appUser("bulk-viewer");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/discover/venues`);
  await box(page, "Alder Hall").check();
  const bar = page.getByRole("region", { name: "Selected venues" });
  await bar.getByTestId("select-all").check();
  await expect(bar.getByTestId("compare-button")).toBeEnabled();
  await expect(bar.getByRole("button", { name: /^Change/ })).toHaveCount(0);
});
