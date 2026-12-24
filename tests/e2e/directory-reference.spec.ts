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
import { openFilters, openView, pick, recordCommand } from "./pick";

// RD-04B: the Venues, Vendors and All saved directories with the RD-01D toolbar (count, Add,
// search, Filters, View) and the RD-02B selection, and rows whose favorite, tick box and name
// each work on their own in every layout, including two records with the same name.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for directory specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const LONG = "The Grand Conservatory and Botanical Gardens at Willowmere Estate";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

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

async function signIn(page: Page, user: { email: string }) {
  await page.goto("/sign-in");
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

/** Two venues called Rose Hall (Napa and Sonoma), a long-named one and a sourced barn. */
async function fixture(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Directory Wedding", guests: 140 });
  const venue = async (name: string, extra: Record<string, unknown> = {}) => {
    const { data, error } = await owner.client.rpc("create_candidate_with_profile", {
      p_wedding: w,
      p_kind: "venue",
      p_category: "venue",
      p_name: name,
      ...extra,
    });
    if (error) throw error;
    return data as string;
  };
  const napa = await venue("Rose Hall", {
    p_location: "Napa",
    p_locality_name: "Napa",
    p_price_minor: 1_200_000,
    p_price_basis: "total",
    p_seated_capacity: 150,
  });
  const sonoma = await venue("Rose Hall", {
    p_location: "Sonoma",
    p_locality_name: "Sonoma",
    p_price_minor: 900_000,
    p_price_basis: "total",
    p_seated_capacity: 120,
  });
  const long = await venue(LONG);
  const barn = await venue("Old Barn", {
    p_location: "Napa",
    p_locality_name: "Napa",
    p_seated_capacity: 160,
    p_source_url: "https://old-barn.example.test/weddings",
    p_pricing_display: "Weekend rates on request",
  });
  return { owner, w, napa, sonoma, long, barn };
}

const favorites = (w: string) =>
  withSuperuser(async (db) => {
    const r = await db.query(
      "select id from public.candidates where wedding_id=$1 and is_favorite order by id",
      [w],
    );
    return r.rows.map((row: { id: string }) => row.id);
  });

/** The control's center resolves to it (not Quick add, the bottom bar or the row's link). */
async function hitTest(control: Locator, what: string, size = true) {
  await control.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = await control.boundingBox();
  expect(box, what).not.toBeNull();
  if (size) {
    expect(box!.width, `${what} width`).toBeGreaterThanOrEqual(44);
    expect(box!.height, `${what} height`).toBeGreaterThanOrEqual(44);
  }
  const hit = await control.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return at !== null && (at === el || el.contains(at));
  });
  expect(hit, `${what} is not covered`).toBe(true);
}

async function noOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function axe(page: Page, what: string) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(results.violations, what).toEqual([]);
}

test("the toolbar and the first rows fit the first screen at 320, 390 and 1280", async ({
  page,
}) => {
  const { owner, w } = await fixture("dir-first");
  await signIn(page, owner);
  // Comfortable keeps each row's source and pricing note; Compact leaves those to the record and
  // fits more. At 320×640 the first row's name and controls are in view (checked below).
  for (const [width, height, rows, compactRows] of [
    [320, 640, 0, 0],
    [390, 844, 1, 2],
    [1280, 800, 3, 4],
  ] as const) {
    await page.setViewportSize({ width, height });
    // The rows measured here are the list's: a phone's usual view is the photo grid (RF-07E).
    await page.goto(`/app/${w}/discover/venues?layout=list`);
    await expect(page.getByRole("heading", { level: 1, name: "Venues" })).toBeVisible();
    await expect(page.getByText("4 saved", { exact: true })).toBeVisible();
    // Add, search, Filters and View: each in reach and not covered (by Quick add, for one).
    await hitTest(page.getByRole("button", { name: "Add a venue" }), `Add at ${width}`);
    await hitTest(page.getByRole("searchbox", { name: "Search" }), `search at ${width}`);
    await hitTest(
      page.getByRole("search").getByRole("button", { name: /^Filters/ }),
      `Filters at ${width}`,
    );
    await hitTest(page.getByTestId("view-menu").locator("summary"), `View at ${width}`);
    // No idle selection bar, and the old three-button toggle is gone.
    await expect(page.getByRole("region", { name: "Selected venues" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Venue view" })).toBeHidden();
    // Whole rows above the bottom bar (64px on phones) without scrolling.
    await page.evaluate(() => window.scrollTo(0, 0));
    const limit = width < 1024 ? height - 64 : height;
    const whole = async (count: number, what: string) => {
      const items = page.locator("li[id^=candidate-]");
      for (let i = 0; i < count; i++) {
        const box = await items.nth(i).boundingBox();
        expect(box!.y + box!.height, `${what} row ${i + 1} at ${width}`).toBeLessThanOrEqual(limit);
      }
    };
    await whole(rows, "comfortable");
    const firstRow = page.locator("li[id^=candidate-]").first();
    for (const part of [
      firstRow.locator("h3"),
      firstRow.getByTestId("select-checkbox"),
      firstRow.getByRole("button", { name: /favorites$/ }),
    ]) {
      const box = await part.boundingBox();
      expect(box!.y + box!.height, `first row at ${width}`).toBeLessThanOrEqual(limit);
    }
    await noOverflow(page);
    await axe(page, `venues at ${width}`);
    await page.goto(`/app/${w}/discover/venues?layout=list&spacing=compact`);
    await whole(compactRows, "compact");
    await noOverflow(page);
  }
});

test("favorite, tick box and name work on their own in list, grid and table, with a repeated name", async ({
  page,
}) => {
  const { owner, w, napa, sonoma } = await fixture("dir-controls");
  await signIn(page, owner);
  for (const width of [320, 1280]) {
    for (const layout of ["list", "grid", "table"] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/app/${w}/discover/venues?layout=${layout}`);
      const what = `${layout} at ${width}`;
      // The two Rose Halls are told apart by place, on every control.
      const star = page.getByRole("button", { name: "Add Rose Hall (Napa) to favorites" });
      const tick = page.getByRole("checkbox", { name: "Select Rose Hall (Napa)" });
      const name = page.getByRole("link", { name: "Rose Hall (Napa)" });
      await expect(page.getByRole("checkbox", { name: "Select Rose Hall (Sonoma)" })).toHaveCount(
        1,
      );
      await expect(name).toHaveCount(1);
      await hitTest(star, `star ${what}`);
      await hitTest(page.getByTestId("select-checkbox").filter({ has: tick }), `tick ${what}`);
      // In the list and grid the name's link covers its whole row or card (the overlay), so the
      // target is that row; in the table the link itself is the 44px target.
      await hitTest(name, `name ${what}`, layout === "table");
      if (layout !== "table") {
        const row = page.locator(`#candidate-${napa}`);
        expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        // The place line has no control of its own, so a tap there opens the record.
        const opensRow = await row.locator("p", { hasText: /^Napa$/ }).evaluate((p) => {
          const r = p.getBoundingClientRect();
          const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return at?.closest("a")?.getAttribute("href") ?? null;
        });
        expect(opensRow, `row body opens the record ${what}`).toContain(`/discover/${napa}`);
      }
      expect(await name.getAttribute("href")).toContain(`/discover/${napa}?`);

      // Ticking selects only that record; the star is untouched.
      await tick.check();
      const bar = page.getByRole("region", { name: "Selected venues" });
      await expect(bar).toContainText("1 venue selected.");
      expect(await favorites(w)).toEqual([]);
      await bar.getByRole("button", { name: "Clear selection" }).click();
      await expect(bar).toHaveCount(0);
      await expect(tick).not.toBeChecked();

      // The star favorites only that record and leaves the selection alone.
      await star.click();
      await expect(
        page.getByRole("button", { name: "Remove Rose Hall (Napa) from favorites" }),
      ).toBeVisible();
      expect(await favorites(w)).toEqual([napa]);
      await expect(tick).not.toBeChecked();
      await page.getByRole("button", { name: "Remove Rose Hall (Napa) from favorites" }).click();
      await expect(star).toBeVisible();
      expect(await favorites(w)).toEqual([]);
      await noOverflow(page);
    }
  }
  // The name opens the right one, with the list to come back to.
  await page.getByRole("link", { name: "Rose Hall (Sonoma)" }).click();
  await page.waitForURL(new RegExp(`/discover/${sonoma}\\?back=`));
  await expect(page.getByText("Sonoma").first()).toBeVisible();
});

test("View, Compact spacing, a place filter and no matches keep each other; the record returns to the same list", async ({
  page,
}) => {
  const { owner, w, barn } = await fixture("dir-view");
  await signIn(page, owner);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/app/${w}/discover/venues`);

  // Comfortable shows the source and the pricing note; Compact leaves them to the record.
  const barnRow = page.locator(`#candidate-${barn}`);
  await expect(barnRow).toContainText("old-barn.example.test");
  await expect(barnRow).toContainText("Weekend rates on request");
  await openView(page);
  const view = page.getByRole("navigation", { name: "Venue view" });
  await expect(view.getByRole("link")).toHaveText([
    "Table",
    "List",
    "Grid",
    "Comfortable",
    "Compact",
  ]);
  await view.getByRole("link", { name: "Compact" }).click();
  await expect(page).toHaveURL(/spacing=compact/);
  await expect(barnRow).toHaveAttribute("data-spacing", "compact");
  await expect(barnRow).not.toContainText("old-barn.example.test");
  await expect(barnRow).not.toContainText("Weekend rates on request");
  await expect(barnRow.getByRole("button", { name: "Add Old Barn to favorites" })).toBeVisible();
  const compactBox = await barnRow.boundingBox();
  expect(compactBox!.height).toBeLessThan(110);

  // A place filter: a chip, a visible Matching count, and the spacing kept.
  await openFilters(page);
  await pick(page, "City or town", "Sonoma");
  await expect(page).toHaveURL(/city=/);
  await expect(page).toHaveURL(/spacing=compact/);
  await expect(page.getByRole("heading", { name: /^Matching/ })).toBeVisible();
  await expect(page.getByTestId("result-count")).toHaveText("(1)");
  await expect(page.locator("li[id^=candidate-]")).toHaveCount(1);

  // Search that matches nothing: records exist, so "no matches" with what is applied.
  await page.getByRole("searchbox", { name: "Search" }).fill("zzzz");
  const empty = page.getByTestId("candidate-empty");
  await expect(empty).toHaveAttribute("data-empty", "no-matches");
  await expect(empty).toContainText("No venues match.");
  await expect(empty).toContainText("Applied: “zzzz” · Sonoma");
  await empty.getByRole("link", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/spacing=compact/);
  await expect(page).not.toHaveURL(/city=|q=/);
  await expect(page.locator("li[id^=candidate-]")).toHaveCount(4);
  // With no filter the list heading is spoken only; the heading's count line says how many.
  await expect(page.getByRole("heading", { name: /Saved venues/ })).toHaveClass(/sr-only/);

  // Table, then back to the list: spacing survives the layout change.
  await openView(page);
  await view.getByRole("link", { name: "Table", exact: true }).click();
  await expect(page.getByRole("table", { name: "Venues" })).toBeVisible();
  await openView(page);
  await expect(view.getByRole("link", { name: "Compact" })).toHaveCount(0);
  await view.getByRole("link", { name: "List", exact: true }).click();
  await expect(page).toHaveURL(/layout=list/);
  await expect(page).toHaveURL(/spacing=compact/);

  // The record keeps the list, spacing and all, for its way back.
  await page.getByRole("link", { name: "Old Barn" }).click();
  await page.waitForURL(new RegExp(`/discover/${barn}\\?back=`));
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Venues" })
    .click();
  await expect(page).toHaveURL(/layout=list/);
  await expect(page).toHaveURL(/spacing=compact/);
  await expect(barnRow).toHaveAttribute("data-spacing", "compact");
  await expect(barnRow).toBeInViewport();
  await axe(page, "compact list");
});

test("photo and fallback in every layout", async ({ page }) => {
  const { owner, w, barn, long } = await fixture("dir-photo");
  await signIn(page, owner);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/app/${w}/discover/${barn}`);
  await recordCommand(page, "Edit venue");
  const tray = page.getByRole("dialog", { name: "Edit Old Barn" });
  await tray.getByLabel("Upload a photo").setInputFiles({
    name: "barn.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await tray.getByRole("button", { name: "Save changes" }).click();
  await expect(tray).toBeHidden();

  for (const layout of ["list", "grid", "table"] as const) {
    await page.goto(`/app/${w}/discover/venues?layout=${layout}`);
    const row =
      layout === "table"
        ? page.locator(`tr#candidate-${barn}`)
        : page.locator(`#candidate-${barn}`);
    const plain =
      layout === "table"
        ? page.locator(`tr#candidate-${long}`)
        : page.locator(`#candidate-${long}`);
    // The table is for comparing figures, like the others in the app, so it carries no photo.
    await expect(row.locator(`img[src*="/${barn}/photo/"]`), layout).toHaveCount(
      layout === "table" ? 0 : 1,
    );
    // No photo: the placeholder, never a broken image, and the long name wraps in place.
    await expect(plain.locator("img"), layout).toHaveCount(0);
    await expect(plain.getByRole("link", { name: LONG })).toBeVisible();
    await noOverflow(page);
  }
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/app/${w}/discover/venues?layout=grid`);
  await expect(page.locator(`#candidate-${barn} img[src*="/${barn}/photo/"]`)).toBeVisible();
  await noOverflow(page);
  await axe(page, "grid with photo at 320");
});

test("adding from an empty list: quick entry first, the rest on demand", async ({ page }) => {
  const owner = await appUser("dir-empty");
  const w = await createWedding(owner, { name: "Empty Directory" });
  await signIn(page, owner);
  await page.setViewportSize({ width: 320, height: 640 });
  for (const [path, title] of [
    ["discover/venues", "No venues saved yet"],
    ["discover/vendors", "No vendors saved yet"],
  ] as const) {
    await page.goto(`/app/${w}/${path}`);
    const empty = page.getByTestId("candidate-empty");
    await expect(empty).toHaveAttribute("data-empty", "none");
    await expect(empty).toContainText(title);
    // Nothing to search, filter or view yet, and no count.
    await expect(page.getByRole("search")).toHaveCount(0);
    await expect(page.getByTestId("view-menu")).toHaveCount(0);
    await expect(page.getByText(/\d+ saved/)).toHaveCount(0);
    await noOverflow(page);
    await axe(page, `${path} empty`);
  }

  await page.goto(`/app/${w}/discover/venues`);
  const add = page.getByRole("button", { name: "Add a venue" });
  await hitTest(add, "Add on the empty list");
  await add.click();
  const tray = page.getByRole("dialog", { name: "Add a venue" });
  // Quick entry: the website and the name; the rest waits until asked for.
  await expect(tray.getByLabel(/^Name/)).toBeVisible();
  await expect(tray.getByLabel(/^Seated capacity/)).toBeHidden();
  await tray.getByRole("button", { name: "Add more details now" }).click();
  await expect(tray.getByRole("button", { name: "Add more details now" })).toHaveCount(0);
  await tray.getByLabel(/^Name/).fill("Garden House");
  await tray.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/discover\/[0-9a-f-]{36}/);

  await page.goto(`/app/${w}/discover/venues`);
  await expect(page.getByTestId("candidate-empty")).toHaveCount(0);
  await expect(page.getByText("1 saved", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Garden House" })).toBeVisible();
  await expect(page.getByRole("search")).toBeVisible();
});

test("a viewer sees the list and the toolbar but no Add, and stars are disabled", async ({
  page,
}) => {
  const { w } = await fixture("dir-viewer-owner");
  const viewer = await appUser("dir-viewer");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      w,
      viewer.id,
    ]),
  );
  await signIn(page, viewer);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/app/${w}/discover/venues`);
  await expect(page.getByText("4 saved", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Add a (venue|vendor)/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add Old Barn to favorites" })).toBeDisabled();
  await hitTest(page.getByTestId("view-menu").locator("summary"), "View for a viewer");
  await noOverflow(page);
  await axe(page, "viewer at 320");
});
