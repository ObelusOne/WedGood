import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { editSection } from "./pick";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// Pick venues or vendors on their list and compare them side by side. Real app, real local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for side-by-side specs");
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

async function seed(owner: TestUser, wedding: string) {
  const mk = async (extra: Record<string, unknown>) => {
    const { data, error } = await owner.client.rpc("create_candidate", {
      p_wedding: wedding,
      ...extra,
    });
    if (error) throw error;
    return data as string;
  };
  const venue = (name: string, extra: Record<string, unknown> = {}) =>
    mk({ p_kind: "venue", p_category: "venue", p_name: name, ...extra });
  return {
    vineyard: await venue("Vineyard Estate", {
      p_location: "Napa",
      p_price_minor: 850000,
      p_price_basis: "total",
      p_seated_capacity: 180,
    }),
    coastal: await venue("Coastal Terrace", {
      p_location: "Napa",
      p_price_minor: 1200000,
      p_price_basis: "total",
      p_seated_capacity: 150,
    }),
    garden: await venue("Garden House", {
      p_location: "Napa",
      p_price_minor: 650000,
      p_price_basis: "total",
      p_seated_capacity: 120,
    }),
    barn: await venue("Mystery Barn"),
    loft: await venue("City Loft", { p_seated_capacity: 90 }),
    photographer: await mk({
      p_kind: "vendor",
      p_category: "photographer",
      p_name: "Lantern Photography",
      p_price_minor: 450000,
      p_price_basis: "total",
    }),
    florist: await mk({ p_kind: "vendor", p_category: "florist", p_name: "Wild Stems" }),
  };
}

async function noPageOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

const box = (page: Page, name: string) =>
  page.getByRole("checkbox", { name: `Select ${name}` }).first();

test("tick venues, the grey Compare button wakes up, and the picks sit side by side", async ({
  page,
}) => {
  const owner = await appUser("sbs-venues");
  const wedding = await createWedding(owner, { name: "Side by side" });
  const ids = await seed(owner, wedding);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/venues?layout=list`);

  // Nothing picked: tick boxes and a short hint, but no empty bar over the list.
  const bar = page.getByRole("region", { name: "Selected venues" });
  const compare = bar.getByTestId("compare-button");
  await expect(box(page, "Garden House")).toBeVisible();
  await expect(bar).toHaveCount(0);
  await expect(page.getByTestId("selection-hint")).toHaveText(
    "Tick 2 to 4 venues to compare them side by side, or several to change at once.",
  );
  await axe(page);

  // One: the count and the minimum.
  await box(page, "Garden House").check();
  await expect(bar).toBeVisible();
  await expect(page.getByTestId("selection-hint")).toHaveCount(0);
  await expect(compare).toBeDisabled();
  await expect(bar).toContainText("1 venue selected.");
  await expect(bar).toContainText("Pick at least 2 to compare.");
  await expect(page.getByTestId("selection-status")).toHaveText(
    "1 venue selected. Pick at least 2 to compare.",
  );
  await box(page, "Vineyard Estate").check();
  await expect(compare).toBeEnabled();
  await expect(compare).toHaveText("Compare 2");
  await expect(bar).not.toContainText("Pick at least");

  // Picks survive a filter, a view switch, and show by name in the bar.
  await page.getByLabel("Search", { exact: true }).fill("Napa");
  await page.waitForURL(/q=Napa/);
  await expect(box(page, "Garden House")).toBeChecked();
  await expect(bar).toContainText("2 venues selected.");
  await expect(bar).toContainText("Garden House · Vineyard Estate");
  // A filter that hides a pick says so, and Clear stays in reach.
  await page.getByLabel("Search", { exact: true }).fill("Garden");
  await page.waitForURL(/q=Garden/);
  await expect(bar).toContainText("2 venues selected, 1 hidden by filters.");
  await expect(compare).toHaveText("Compare 2");
  await expect(bar.getByRole("button", { name: "Clear selection" })).toBeVisible();
  await page.goto(`/app/${wedding}/discover/venues?layout=table`);
  await expect(box(page, "Vineyard Estate")).toBeChecked();
  await page.goto(`/app/${wedding}/discover/venues?layout=grid`);
  await expect(box(page, "Vineyard Estate")).toBeChecked();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/list-grid-1280.png`, fullPage: true });

  // Four is the most Compare takes; a fifth keeps bulk actions and explains the limit.
  await box(page, "Coastal Terrace").check();
  await box(page, "Mystery Barn").check();
  await expect(compare).toHaveText("Compare 4");
  await box(page, "City Loft").check();
  await expect(compare).toBeDisabled();
  await expect(bar).toContainText("Compare works with 2 to 4. Changes apply to all 5.");
  await expect(bar.getByRole("button", { name: "Change status of 5 venues" })).toBeVisible();
  await box(page, "City Loft").uncheck();
  await box(page, "Coastal Terrace").uncheck();
  await expect(compare).toHaveText("Compare 3");

  await compare.click();
  await page.waitForURL(/\/discover\/venues\/compare\?/);
  await expect(page.getByRole("heading", { level: 1, name: "Compare venues" })).toBeVisible();
  const table = page.getByTestId("side-by-side-table");
  await expect(table.locator("thead").getByRole("columnheader")).toHaveText([
    /Garden House/,
    /Vineyard Estate/,
    /Mystery Barn/,
  ]);
  // Best marks rest on known values only; an unknown never wins or reads as zero.
  const priceRow = table
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: "Price" }) });
  await expect(priceRow.getByRole("cell").nth(0)).toContainText("Lowest price");
  await expect(priceRow.getByRole("cell").nth(1)).not.toContainText("Lowest price");
  await expect(priceRow.getByRole("cell").nth(2)).toHaveText("Not entered");
  const seatsRow = table
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: "Seated dinner" }) });
  await expect(seatsRow.getByRole("cell").nth(1)).toContainText("Holds the most");
  await axe(page);
  await noPageOverflow(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/compare-1280.png`, fullPage: true });

  // Only differences: "Location" is Napa / Napa / unknown, so stays; "Ceremony" is unknown for all.
  const ceremony = table.getByRole("rowheader", { name: "Ceremony" });
  await expect(ceremony).toBeVisible();
  await page.getByRole("switch", { name: "Show only differences" }).click();
  await expect(ceremony).toBeHidden();
  await expect(table.getByRole("rowheader", { name: "Price" })).toBeVisible();

  // Phone: stacked, every value named, no sideways page scroll.
  await page.setViewportSize({ width: 320, height: 760 });
  await expect(table).toBeHidden();
  await expect(page.getByTestId("side-by-side-stack")).toContainText("Lowest price");
  // Options stack under each attribute: nothing scrolls sideways, not even inside the comparison.
  await expect(page.getByRole("region", { name: /scrolls sideways/ })).toHaveCount(0);
  const stacked = page
    .getByTestId("side-by-side-stack")
    .locator("div.border-t:visible")
    .first()
    .getByRole("listitem");
  await expect(stacked).toHaveCount(3);
  const lefts = await stacked.evaluateAll((els) =>
    els.map((el) => Math.round(el.getBoundingClientRect().left)),
  );
  expect(new Set(lefts).size, "values share one column").toBe(1);
  await noPageOverflow(page);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/compare-320.png`, fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  // Removing a column keeps the rest; with one left, the page asks for another.
  await page.getByRole("link", { name: "Remove Mystery Barn from comparison" }).first().click();
  await expect(table.locator("thead").getByRole("columnheader")).toHaveCount(2);
  await page.getByRole("link", { name: "Remove Vineyard Estate from comparison" }).first().click();
  await expect(
    page.getByRole("heading", { name: "Pick one more venue to compare with Garden House" }),
  ).toBeVisible();

  // "Back to the selection" returns to the list with the remaining pick ticked.
  await page.getByRole("link", { name: "Back to the selection" }).click();
  await expect(box(page, "Garden House")).toBeChecked();
  await expect(box(page, "Vineyard Estate")).not.toBeChecked();
  expect(ids.garden).toBeTruthy();
});

test("airport travel feeds the fit check and replaces the source row for venues", async ({
  page,
}) => {
  const owner = await appUser("sbs-airport");
  const wedding = await createWedding(owner, { name: "Airport" });
  const venue = async (name: string, minutes?: number) => {
    const { data, error } = await owner.client.rpc("create_candidate_with_profile", {
      p_wedding: wedding,
      p_kind: "venue",
      p_category: "venue",
      p_name: name,
      ...(minutes !== undefined && { p_airport_minutes: minutes }),
    });
    if (error) throw error;
    return data as string;
  };
  await venue("Near Hall", 20);
  await venue("Far Barn", 90);
  const unknown = await venue("Unmeasured Lodge");
  const { data: w } = await owner.client
    .from("weddings")
    .select("version")
    .eq("id", wedding)
    .single();
  const pref = await owner.client.rpc("update_planning_preferences", {
    p_wedding: wedding,
    p_expected_version: w?.version ?? 1,
    p_preferences: { airportMinutes: 60 },
  });
  expect(pref.error).toBeNull();
  await signInViaUi(page, owner);

  await page.goto(`/app/${wedding}/discover/venues?layout=list`);
  for (const name of ["Near Hall", "Far Barn", "Unmeasured Lodge"]) await box(page, name).check();
  await page.getByTestId("compare-button").click();
  await page.waitForURL(/\/discover\/venues\/compare\?/);
  const table = page.getByTestId("side-by-side-table");
  const row = (name: string) =>
    table
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${name}`) }) });
  // The Source row is replaced by Airport travel for venues.
  await expect(table.getByRole("rowheader", { name: "Source", exact: true })).toHaveCount(0);
  const airport = row("Airport travel");
  await expect(airport.getByRole("cell").nth(0)).toContainText("20 minutes");
  await expect(airport.getByRole("cell").nth(0)).toContainText("Within your limit");
  await expect(airport.getByRole("cell").nth(0)).toContainText("Shortest trip");
  await expect(airport.getByRole("cell").nth(1)).toContainText("30 over your limit");
  await expect(airport.getByRole("cell").nth(1)).not.toContainText("Shortest trip");
  // Unknown never reads as zero or wins.
  await expect(airport.getByRole("cell").nth(2)).toHaveText("Not entered");
  // The fit row counts the Airport check: yes, no, unknown.
  const fit = row("Fit with your plans");
  await expect(fit.getByRole("cell").nth(0)).toContainText("Airport: Yes");
  await expect(fit.getByRole("cell").nth(1)).toContainText("Airport: No");
  await expect(fit.getByRole("cell").nth(2)).toContainText("Airport: Unknown");
  await axe(page);
  await noPageOverflow(page);

  // Entered through the venue's own form.
  await page.goto(`/app/${wedding}/discover/${unknown}`);
  const dialog = await editSection(page, "Details", "Edit where it is");
  await dialog.getByLabel(/^Travel time from the nearest major airport/).fill("45");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toBeHidden();
  const detail = page.getByRole("region", { name: "Where it is" });
  await expect(detail).toContainText("Airport travel");
  await expect(detail).toContainText("45 minutes");
  await expect(detail).toContainText("Within your 60-minute limit");
});

test("vendors compare too, and say when they do different jobs", async ({ page }) => {
  const owner = await appUser("sbs-vendors");
  const wedding = await createWedding(owner, { name: "Vendors side by side" });
  await seed(owner, wedding);
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/discover/vendors`);
  const compare = page.getByTestId("compare-button");
  await expect(compare).toHaveCount(0);
  await box(page, "Lantern Photography").check();
  await box(page, "Wild Stems").check();
  await noPageOverflow(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/vendors-list-390.png`, fullPage: false });
  await compare.click();
  await expect(page.getByRole("heading", { level: 1, name: "Compare vendors" })).toBeVisible();
  await expect(
    page.getByText(/These vendors do different jobs \(Photographer, Florist\)/),
  ).toBeVisible();
  // One price is too few to mark a lowest.
  await expect(page.getByTestId("side-by-side-stack")).not.toContainText("Lowest price");
  await noPageOverflow(page);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/vendors-compare-390.png`, fullPage: true });
});

test("with one saved vendor the tick box and grey Compare still show, and say what to do", async ({
  page,
}) => {
  const owner = await appUser("sbs-one");
  const wedding = await createWedding(owner, { name: "One vendor" });
  const { error } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "vendor",
    p_category: "florist",
    p_name: "Only Stems",
  });
  if (error) throw error;
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/vendors`);
  const bar = page.getByRole("region", { name: "Selected vendors" });
  await expect(bar).toHaveCount(0);
  await expect(page.getByTestId("selection-hint")).toHaveText(
    "Save another vendor to compare them side by side.",
  );
  await box(page, "Only Stems").check();
  await expect(bar.getByTestId("compare-button")).toBeDisabled();
  await expect(bar).toContainText("Save another vendor to compare.");
});

test("only this wedding's picks of the page's kind can be compared", async ({ page }) => {
  const owner = await appUser("sbs-scope");
  const wedding = await createWedding(owner, { name: "Mine" });
  const mine = await seed(owner, wedding);
  const stranger = await appUser("sbs-stranger");
  const theirs = await seed(stranger, await createWedding(stranger, { name: "Theirs" }));
  await signInViaUi(page, owner);

  const q = (list: string[]) => list.map((id) => `ids=${id}`).join("&");
  await page.goto(
    `/app/${wedding}/discover/venues/compare?${q([mine.garden, theirs.vineyard, mine.photographer, "junk"])}`,
  );
  // The other wedding's venue and this wedding's vendor are ignored, leaving one pick.
  await expect(
    page.getByRole("heading", { name: "Pick one more venue to compare with Garden House" }),
  ).toBeVisible();
  await expect(page.getByText("Vineyard Estate")).toHaveCount(0);
  await expect(page.getByText("Lantern Photography")).toHaveCount(0);

  // The mixed All saved list has no comparison selection at all.
  await page.goto(`/app/${wedding}/discover`);
  await expect(page.getByText("Garden House").first()).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /^Select / })).toHaveCount(0);
  await expect(page.getByTestId("select-all")).toHaveCount(0);
  await expect(page.getByTestId("selection-hint")).toHaveCount(0);
  await expect(page.getByTestId("selection-bar")).toHaveCount(0);
});

test("on a phone the bar sits above the menu, never hides the last row, and Clear hands focus back", async ({
  page,
}) => {
  const owner = await appUser("sbs-phone");
  const wedding = await createWedding(owner, { name: "Phone picks" });
  await seed(owner, wedding);
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/app/${wedding}/discover/venues?layout=list`);

  await box(page, "Garden House").check();
  await box(page, "Vineyard Estate").check();
  const bar = page.getByRole("region", { name: "Selected venues" });
  await expect(bar.getByTestId("compare-button")).toHaveText("Compare 2");

  // Stuck mid-list, the bar stays above the bottom menu.
  const nav = page.getByRole("navigation", { name: "Workspace" });
  const navBox = await nav.boundingBox();
  const barBox = await bar.boundingBox();
  expect(navBox && barBox).toBeTruthy();
  if (navBox && barBox) expect(barBox.y + barBox.height).toBeLessThanOrEqual(navBox.y + 1);

  // At the end of the list the last row's tick box is tappable, not under the bar.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const rows = page.getByRole("checkbox", { name: /^Select / });
  const last = rows.last();
  const hit = await last.evaluate((input) => {
    const target = input.closest("label") ?? input;
    const r = target.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return el !== null && target.contains(el);
  });
  expect(hit).toBe(true);
  await noPageOverflow(page);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/selection-bar-320.png` });

  // Clear removes the bar, says so, and puts focus on Select all.
  await bar.getByRole("button", { name: "Clear selection" }).click();
  await expect(bar).toHaveCount(0);
  await expect(page.getByTestId("selection-status")).toHaveText("Selection cleared.");
  await expect(page.getByTestId("select-all")).toBeFocused();
  await expect(page.getByTestId("selection-hint")).toBeVisible();
});

test("the most guests allowed is a limit: seats above it never read as fitting", async ({
  page,
}) => {
  const owner = await appUser("sbs-limit");
  const wedding = await createWedding(owner, { name: "Limits", guests: 150 });
  const make = async (name: string, seats: number) => {
    const { data, error } = await owner.client.rpc("create_candidate", {
      p_wedding: wedding,
      p_kind: "venue",
      p_category: "venue",
      p_name: name,
      p_seated_capacity: seats,
    });
    if (error) throw error;
    return data as string;
  };
  const brick = await make("Brick Hall", 1400);
  const garden = await make("Garden House", 160);
  // Listings can disagree: it seats 1,400 but allows only 36 guests.
  await withSuperuser((db) =>
    db.query("update public.venues set max_guests = 36 where candidate_id = $1", [brick]),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, owner);

  // The list's fit line says it falls short, and never shows a percentage.
  await page.goto(`/app/${wedding}/discover/venues`);
  const row = (name: string) => page.getByRole("listitem").filter({ hasText: name });
  await expect(
    row("Brick Hall").getByText("Below guest target").filter({ visible: true }),
  ).toBeVisible();
  await expect(row("Garden House").getByText("Meets 1 of 1 check")).toBeVisible();
  await expect(page.getByText(/% match/)).toHaveCount(0);

  // The record's head names the limit and the disagreement in one warning; the fit agrees.
  await page.goto(`/app/${wedding}/discover/${brick}`);
  await expect(page.getByTestId("alert-capacity")).toHaveText(
    "Holds up to 36 (seats 1400), fewer than your 150 guests",
  );
  await expect(page.getByTestId("alert-limits")).toHaveCount(0);
  await expect(page.getByTestId("how-it-compares")).toContainText("Fit: Below guest target");

  // Side by side: the mark goes to the venue that can take the most guests, not the most seats.
  await page.goto(`/app/${wedding}/discover/venues/compare?ids=${brick}&ids=${garden}`);
  const table = page.getByTestId("side-by-side-table");
  const cells = (label: string) =>
    table
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader", { name: label }) })
      .getByRole("cell");
  await expect(cells("Seated dinner").nth(0)).toContainText("Allows only 36 guests");
  await expect(cells("Seated dinner").nth(0)).not.toContainText("Holds the most");
  await expect(cells("Seated dinner").nth(1)).toContainText("Holds the most");
  await expect(cells("Most guests allowed").nth(0)).toContainText("114 short of your target");
  await axe(page);
  await noPageOverflow(page);
});
