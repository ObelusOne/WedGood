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
import { openFilters, pinLayout } from "./pick";

// GC-8 (ADR-077): sides on Wedding details, a guest's side and the wedding party on the guest
// form, in bulk, in the filters and from an import. Drives the real app against the local stack.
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

async function axe(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${label}: ${v.id}`)).toEqual([]);
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

type Row = { full_name: string; side: string | null; wedding_party: boolean; tags: string[] };
const rows = (w: string) =>
  withSuperuser(
    async (db) =>
      (
        await db.query<Row>(
          `select g.full_name, s.name as side, g.wedding_party, g.tags
             from public.guests g left join public.guest_sides s on s.id = g.side_id
            where g.wedding_id = $1 order by g.full_name`,
          [w],
        )
      ).rows,
  );

async function fixture(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Sides Wedding" });
  await withSuperuser((db) =>
    db.query(
      "update public.weddings set partner_one_name = 'Ada', partner_two_name = 'Bo' where id = $1",
      [w],
    ),
  );
  for (const name of ["Ana Example", "Ben Example", "Cat Sample"])
    await rpc(owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name } }));
  return { owner, w };
}

const tick = (page: Page, name: string) =>
  page.getByRole("checkbox", { name: `Select ${name}`, exact: true });

test("the couple adds, renames and removes sides on Wedding details", async ({ page }) => {
  const { owner, w } = await fixture("sides-settings");
  await signInViaUi(page, owner);
  await page.goto(`/app/${w}/settings/event`);
  const section = page.getByTestId("guest-sides");
  await expect(section.getByRole("heading", { name: "Sides" })).toBeVisible();
  await expect(section.getByRole("listitem")).toHaveText([/^Ada/, /^Bo/, /^Both/]);

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.reload();
    await axe(page, `sides@${width}`);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  }

  await section.getByRole("button", { name: "Add a side" }).click();
  let tray = page.getByRole("dialog", { name: "Add a side" });
  await tray.getByLabel(/^Name/).fill("both");
  await tray.getByRole("button", { name: "Add side" }).click();
  await expect(tray.getByText("You already have a side with that name.")).toBeVisible();
  await tray.getByLabel(/^Name/).fill("Work friends");
  await tray.getByRole("button", { name: "Add side" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByText("Added Work friends.")).toBeVisible();
  await expect(section.getByRole("listitem")).toHaveCount(4);

  await section.getByRole("button", { name: "More actions for Ada" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  tray = page.getByRole("dialog", { name: "Rename Ada" });
  await tray.getByLabel(/^Name/).fill("Ada’s family");
  await tray.getByRole("button", { name: "Save name" }).click();
  await expect(tray).toBeHidden();
  await expect(section.getByRole("listitem").first()).toHaveText(/^Ada’s family/);

  // Removing a side some guests have says how many, then clears it from them.
  const [work] = await withSuperuser(
    async (db) =>
      (
        await db.query<{ id: string }>(
          "select id from public.guest_sides where wedding_id = $1 and name = 'Work friends'",
          [w],
        )
      ).rows,
  );
  await withSuperuser((db) =>
    db.query(
      "update public.guests set side_id = $2 where wedding_id = $1 and full_name = 'Cat Sample'",
      [w, work!.id],
    ),
  );
  await section.getByRole("button", { name: "More actions for Work friends" }).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  tray = page.getByRole("dialog", { name: "Remove Work friends" });
  await expect(tray.getByTestId("side-removal-preview")).toContainText("1 guest has this side.");
  await tray.getByRole("button", { name: "Remove Work friends" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByText("Removed Work friends and cleared it from 1 guest.")).toBeVisible();
  expect((await rows(w)).find((r) => r.full_name === "Cat Sample")?.side).toBeNull();
});

test("a guest's side and wedding party: the edit form, bulk Change and the filters", async ({
  page,
}) => {
  const { owner, w } = await fixture("sides-guests");
  await signInViaUi(page, owner);
  await pinLayout(page, w, "list");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${w}/guests`);

  // Bulk: two guests to Ada's side, then one into the wedding party.
  await tick(page, "Ana Example").check();
  await tick(page, "Ben Example").check();
  const bar = page.getByTestId("selection-bar");
  await bar.getByRole("button", { name: "Change 2 guests" }).click();
  await page.getByRole("menuitem", { name: "Side…" }).click();
  let tray = page.getByRole("dialog", { name: /^Side: 2 guests/ });
  await tray.getByLabel(/^Set to/).selectOption({ label: "Ada" });
  await expect(tray.getByTestId("bulk-preview")).toContainText("2 will change.");
  await axe(page, "bulk-side@1280");
  await tray.getByRole("button", { name: "Set side to Ada (2)" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByText("Set the side for 2 guests.")).toBeVisible();

  await bar.getByRole("button", { name: "Clear" }).click();
  await tick(page, "Ana Example").check();
  await bar.getByRole("button", { name: "Change 1 guest" }).click();
  await page.getByRole("menuitem", { name: "Wedding party…" }).click();
  tray = page.getByRole("dialog", { name: /^Wedding party: 1 guest/ });
  await tray.getByRole("button", { name: "Add to the wedding party (1)" }).click();
  await expect(tray).toBeHidden();
  expect((await rows(w)).map((r) => [r.full_name, r.side, r.wedding_party])).toEqual([
    ["Ana Example", "Ada", true],
    ["Ben Example", "Ada", false],
    ["Cat Sample", null, false],
  ]);

  // Filters: side and wedding party, each a removable chip.
  await page.goto(`/app/${w}/guests?side=none`);
  await expect(page.getByRole("link", { name: "Cat Sample" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ana Example" })).toHaveCount(0);
  await openFilters(page);
  await page.getByLabel("Wedding party", { exact: true }).selectOption("yes");
  await page.getByLabel("Side", { exact: true }).selectOption({ label: "Ada" });
  await expect(page).toHaveURL(/party=yes/);
  await expect(page.getByRole("link", { name: "Ana Example" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ben Example" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Remove In the wedding party" })).toBeVisible();

  // The guest's page shows both; Edit guest changes them.
  await page.goto(`/app/${w}/guests`);
  await page.getByRole("link", { name: "Ben Example" }).click();
  await expect(page.getByText("Side", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit guest" }).click();
  tray = page.getByRole("dialog", { name: "Edit guest" });
  await expect(tray.getByLabel(/^Side/)).toHaveValue(/.+/);
  await tray.getByLabel(/^Side/).selectOption({ label: "Bo" });
  await tray.getByLabel("In the wedding party").check();
  await tray.getByRole("button", { name: "Save changes" }).click();
  await expect(tray).toBeHidden();
  expect((await rows(w)).find((r) => r.full_name === "Ben Example")).toMatchObject({
    side: "Bo",
    wedding_party: true,
  });
});

test("an imported side column matches a side by name, else stays a tag", async ({ page }) => {
  const { owner, w } = await fixture("sides-import");
  await signInViaUi(page, owner);
  await page.goto(`/app/${w}/guests/import`);
  const csv = ["Name,Side", "Dot Import,ada", "Eli Import,Cousins"].join("\n");
  await page.getByLabel("Choose a CSV file").setInputFiles({
    name: "guests.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await expect(page.getByRole("heading", { name: /Match your columns/ })).toBeVisible();
  await page.getByRole("button", { name: "Check or change" }).click();
  await expect(page.getByLabel("Import “Side” as")).toHaveValue("side");
  await expect(page.getByText("Side: Ada")).toBeVisible();
  await page.getByLabel(/I have these guests/).check();
  await page.getByRole("button", { name: "Import 2 guests" }).click();
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
  const imported = (await rows(w)).filter((r) => r.full_name.endsWith("Import"));
  expect(imported.map((r) => [r.full_name, r.side, r.tags])).toEqual([
    ["Dot Import", "Ada", []],
    ["Eli Import", null, ["Cousins"]],
  ]);
});
