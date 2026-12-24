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

// Drives the real app against the real local Supabase stack (see membership.spec.ts).
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for onboarding specs");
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

async function signInViaUi(page: Page, user: { email: string }, next?: string) {
  await page.goto(next ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in");
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

/** One question per screen (RF-05A). */
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });
const next = (page: Page) => page.getByRole("button", { name: "Continue", exact: true }).click();
const notSure = (page: Page) => page.getByRole("button", { name: "Not sure yet" }).click();
const create = (page: Page) => page.getByRole("button", { name: "Create workspace" });

async function weddingCount(userId: string): Promise<number> {
  return withSuperuser(async (db) => {
    const r = await db.query(
      "select count(*)::int n from public.memberships where user_id=$1 and status='active'",
      [userId],
    );
    return r.rows[0].n as number;
  });
}

/** Skips the date, place and guests-and-budget screens, as someone who knows none of them yet. */
async function skipToTheEnd(page: Page) {
  await notSure(page);
  await notSure(page);
  await notSure(page);
  await expect(heading(page, "Ready to start")).toBeVisible();
}

// Detection is made predictable: this device is on Pacific time.
test.use({ timezoneId: "America/Los_Angeles" });

test("a new user creates a workspace with one name; unknowns stay unknown", async ({ page }) => {
  const user = await appUser("onb-min");
  await signInViaUi(page, user);
  // No wedding yet: the workspace list sends a new member straight to onboarding.
  await page.goto("/app");
  await expect(page).toHaveURL(/\/app\/onboarding$/);

  // Only the first question is on screen, and nothing is created yet.
  await expect(heading(page, "Your names")).toBeVisible();
  await expect(page.getByLabel("Wedding date")).toHaveCount(0);
  await page.getByLabel("Your name").fill("Jules");
  await next(page);
  await expect(heading(page, "The date")).toBeVisible();
  await skipToTheEnd(page);
  expect(await weddingCount(user.id)).toBe(0);
  await create(page).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);

  await expect(page.getByRole("heading", { name: "Jules", level: 1 })).toBeVisible();
  await expect(page.getByText("Date to be decided")).toBeVisible();
  const overview = page.getByRole("list", { name: "Planning overview" });
  await expect(overview.getByRole("link", { name: /Budget target/ })).toContainText("To be set");
  await expect(overview.getByRole("link", { name: /Guests on your list/ })).toHaveText(
    /Guests on your list\s*0$/,
  );
  const id = page.url().split("/").pop()!;
  await withSuperuser(async (db) => {
    const r = await db.query(
      "select date, target_budget_minor, target_guest_count, location, timezone, base_currency, partner_one_name, partner_two_name from public.weddings where id=$1",
      [id],
    );
    // Skipped questions are unknown, never zero, and the zone is the device's.
    expect(r.rows[0]).toEqual({
      date: null,
      target_budget_minor: null,
      target_guest_count: null,
      location: null,
      timezone: "America/Los_Angeles",
      base_currency: "USD",
      partner_one_name: "Jules",
      partner_two_name: null,
    });
  });
});

test("every answer is kept, shown in the closing line and persisted", async ({ page }) => {
  const user = await appUser("onb-full");
  await signInViaUi(page, user);
  await page.goto("/app/onboarding");
  await page.getByLabel("Your name").fill("Alex");
  await page.getByLabel("Your partner's name").fill("Morgan");
  await next(page);
  await page.getByLabel("Wedding date").fill("2099-05-22");
  await next(page);
  await page.getByLabel("Location").fill("Napa Valley");
  await next(page);
  await page.getByLabel("Budget target").fill("40,000");
  await page.getByLabel("Guest count target").fill("120");
  await next(page);

  // The zone and currency are confirmed in one line; nothing to choose unless it is wrong.
  await expect(heading(page, "Ready to start")).toBeVisible();
  await expect(page.getByTestId("zone-summary")).toContainText("Pacific Time · US dollars");
  await expect(page.getByTestId("zone-pickers")).toHaveCount(0);
  await create(page).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Alex & Morgan", level: 1 })).toBeVisible();
  await expect(page.getByText("May 22, 2099")).toBeVisible();
  await expect(page.getByRole("main").getByText(/days to go/)).toBeVisible();
  await expect(page.getByText("$40,000.00")).toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "Planning overview" })
      .getByRole("link", { name: /Guests on your list/ }),
  ).toContainText("Target 120");
  await expect(page.getByText("Napa Valley")).toBeVisible();
});

test("Back keeps what was typed, and Enter moves on like Continue", async ({ page }) => {
  const user = await appUser("onb-back");
  await signInViaUi(page, user);
  await page.goto("/app/onboarding");
  await page.getByLabel("Your name").fill("Riley");
  await page.getByLabel("Your partner's name").fill("Sam");
  await page.getByLabel("Your partner's name").press("Enter");
  await expect(heading(page, "The date")).toBeVisible();
  // Moving on put focus on the new question, so a keyboard or screen-reader user starts there.
  await expect(heading(page, "The date")).toBeFocused();
  await page.getByLabel("Wedding date").fill("2099-01-02");
  await page.getByLabel("Wedding date").press("Enter");
  await expect(heading(page, "The place")).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByLabel("Wedding date")).toHaveValue("2099-01-02");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByLabel("Your name")).toHaveValue("Riley");
  await expect(page.getByLabel("Your partner's name")).toHaveValue("Sam");
  // Pressing Enter on a question never creates anything.
  expect(await weddingCount(user.id)).toBe(0);
  await expect(page.getByRole("button", { name: "Back" })).toHaveCount(0);
});

test("the couple's names name the workspace and are kept when details are edited", async ({
  page,
}) => {
  const user = await appUser("onb-names");
  await signInViaUi(page, user);
  await page.goto("/app/onboarding");
  await page.getByLabel("Your name").fill("Jules");
  await page.getByLabel("Your partner's name").fill("Sam");
  await next(page);
  await skipToTheEnd(page);
  await create(page).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Jules & Sam", level: 1 })).toBeVisible();

  const id = page.url().split("/").pop()!;
  await page.goto(`/app/${id}/settings/event`);
  const couple = page.getByRole("group", { name: "The couple" });
  await expect(couple.getByLabel("Your name")).toHaveValue("Jules");
  await expect(couple.getByLabel("Your partner's name")).toHaveValue("Sam");
  await expect(couple.getByLabel(/^Wedding name/)).toHaveValue("Jules & Sam");
  await expect(page.getByRole("group", { name: "When and where" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Targets" })).toBeVisible();

  // Editing another field keeps the names; the wedding name keeps what was typed.
  await page.getByLabel("Guest count target").fill("80");
  await couple.getByLabel(/^Wedding name/).fill("Jules and Sam's Wedding");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await withSuperuser(async (db) => {
    const r = await db.query(
      "select name, partner_one_name, partner_two_name, target_guest_count from public.weddings where id=$1",
      [id],
    );
    expect(r.rows[0]).toEqual({
      name: "Jules and Sam's Wedding",
      partner_one_name: "Jules",
      partner_two_name: "Sam",
      target_guest_count: 80,
    });
  });

  // The home page's one-field quick set keeps the names too.
  await page.goto(`/app/${id}`);
  await page.getByLabel(/^Budget target/).fill("25000");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("$25,000.00").first()).toBeVisible();
  await withSuperuser(async (db) => {
    const r = await db.query(
      "select partner_one_name, partner_two_name from public.weddings where id=$1",
      [id],
    );
    expect(r.rows[0]).toEqual({ partner_one_name: "Jules", partner_two_name: "Sam" });
  });
});

test("each screen checks its own answers before moving on and keeps what was typed", async ({
  page,
}) => {
  const user = await appUser("onb-invalid");
  await signInViaUi(page, user);
  await page.goto("/app/onboarding");

  // No name yet: the first screen says what it needs and stays.
  await next(page);
  await expect(page.getByText("Add your name, or your partner's, to continue.")).toBeVisible();
  await expect(page.getByLabel("Your name")).toBeFocused();
  await expect(page.getByLabel("Your name")).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("Your name").fill("Pat");
  await expect(page.getByText("Add your name, or your partner's, to continue.")).toHaveCount(0);
  await next(page);
  await notSure(page);
  await page.getByLabel("Location").fill("Somewhere");
  await next(page);

  await page.getByLabel("Budget target").fill("lots");
  await page.getByLabel("Guest count target").fill("-4");
  await next(page);
  await expect(page.getByText("Enter an amount like 40000")).toBeVisible();
  await expect(page.getByText("Enter a whole number")).toBeVisible();
  await expect(heading(page, "Guests and budget")).toBeVisible();
  await expect(page.getByLabel("Guest count target")).toBeFocused();
  await expect(page.getByLabel("Budget target")).toHaveValue("lots");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByLabel("Location")).toHaveValue("Somewhere");
  await expect(page).toHaveURL(/\/app\/onboarding$/);
  expect(await weddingCount(user.id)).toBe(0);
});

test("when the server refuses an answer, the screen that holds it comes back with the problem", async ({
  page,
}) => {
  const user = await appUser("onb-refused");
  await signInViaUi(page, user);
  await page.goto("/app/onboarding");
  await page.getByLabel("Your name").fill("Pat");
  await next(page);
  await skipToTheEnd(page);
  // The page's own checks passed; tamper with what is sent so only the server can object.
  await page.evaluate(() => {
    const field = document.querySelector<HTMLInputElement>("input[name='targetBudget']")!;
    field.value = "lots";
  });
  await create(page).click();
  await expect(heading(page, "Guests and budget")).toBeVisible();
  await expect(page.getByText("Enter an amount like 40000")).toBeVisible();
  await expect(page.getByLabel("Budget target")).toBeFocused();
  expect(await weddingCount(user.id)).toBe(0);
  // Fixing it and going on creates one wedding.
  await page.getByLabel("Budget target").fill("30000");
  await next(page);
  await create(page).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);
  expect(await weddingCount(user.id)).toBe(1);
});

test("first visit at 320px: one question per screen, big targets, no sideways scroll", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const user = await appUser("onb-first");
  await signInViaUi(page, user);
  await page.goto("/app");
  await expect(page).toHaveURL(/\/app\/onboarding$/);

  const check = async (name: string) => {
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${name} overflows`,
    ).toBeLessThanOrEqual(320);
    for (const button of await page.getByRole("button").all()) {
      const box = await button.boundingBox();
      if (box) expect(box.height, `${name}: a button is under 44px`).toBeGreaterThanOrEqual(44);
    }
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      results.violations.map((v) => `${name}: ${v.id}`),
      name,
    ).toEqual([]);
    await page.screenshot({
      path: `test-results/screenshots/320/onboarding-${name}.png`,
      fullPage: true,
    });
  };

  // The first question is names alone. No other field is on screen.
  await expect(heading(page, "Your names")).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(2);
  await expect(page.getByLabel("Time zone")).toHaveCount(0);
  // No other wedding yet: point invited helpers at their link instead of a list to go back to.
  await expect(page.getByText("Invited to help with someone else's wedding?")).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to your workspaces" })).toHaveCount(0);
  await check("names");
  await page.getByLabel("Your name").fill("Folded");
  await page.getByLabel("Your partner's name").fill("Found");
  await next(page);
  await check("date");
  await next(page);
  await check("place");
  await next(page);
  await check("plans");
  await next(page);
  await expect(heading(page, "Ready to start")).toBeVisible();
  await check("finish");

  await create(page).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);

  // With a wedding, onboarding offers the way back to the list instead.
  await page.goto("/app/onboarding");
  await page.getByRole("link", { name: "Back to your workspaces" }).click();
  await expect(page).toHaveURL(/\/app\?all=1$/);
  await expect(page.getByText("Folded & Found")).toBeVisible();
});

test("the closing line can change the time zone and currency, with a search", async ({ page }) => {
  const user = await appUser("onb-zone");
  await signInViaUi(page, user);
  await page.goto("/app/onboarding");
  await page.getByLabel("Your name").fill("Zoe");
  await next(page);
  await skipToTheEnd(page);

  const summary = page.getByTestId("zone-summary");
  await expect(summary).toContainText("Pacific Time · US dollars");
  await summary.getByRole("button", { name: "Change" }).click();
  const pickers = page.getByTestId("zone-pickers");
  await pickers.getByRole("button", { name: /Time zone/ }).click();
  await page.getByRole("combobox", { name: "Search Time zone" }).fill("paris");
  await page.getByRole("option", { name: /Europe\/Paris/ }).click();
  await pickers.getByLabel("Currency").selectOption("EUR");
  await expect(summary).toContainText("Central European Time · euros");
  await pickers.getByRole("button", { name: "Done" }).click();
  await expect(pickers).toHaveCount(0);
  await create(page).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);
  const id = page.url().split("/").pop()!;
  await withSuperuser(async (db) => {
    const r = await db.query("select timezone, base_currency from public.weddings where id=$1", [
      id,
    ]);
    expect(r.rows[0]).toEqual({ timezone: "Europe/Paris", base_currency: "EUR" });
  });
});

test.describe("when the device cannot name its time zone", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const original = Intl.DateTimeFormat.prototype.resolvedOptions;
      Intl.DateTimeFormat.prototype.resolvedOptions = function () {
        return { ...original.call(this), timeZone: "Mars/Olympus_Mons" };
      };
    });
  });

  test("a searchable picker appears, and nothing is created until one is chosen", async ({
    page,
  }) => {
    const user = await appUser("onb-nozone");
    await signInViaUi(page, user);
    await page.goto("/app/onboarding");
    await page.getByLabel("Your name").fill("Nia");
    await next(page);
    await skipToTheEnd(page);

    await expect(page.getByText("We couldn't tell your time zone")).toBeVisible();
    await expect(page.getByTestId("zone-summary")).toHaveCount(0);
    await expect(page.getByTestId("zone-pickers")).toBeVisible();
    await create(page).click();
    await expect(page.getByText("Choose a time zone from the list.")).toBeVisible();
    await expect(page).toHaveURL(/\/app\/onboarding$/);
    expect(await weddingCount(user.id)).toBe(0);

    await page.getByRole("button", { name: /Time zone/ }).click();
    await page.getByRole("combobox", { name: "Search Time zone" }).fill("los angeles");
    await page.getByRole("option", { name: /America\/Los Angeles/ }).click();
    await expect(page.getByTestId("zone-summary")).toContainText("Pacific Time · US dollars");
    await create(page).click();
    await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);
    const id = page.url().split("/").pop()!;
    await withSuperuser(async (db) => {
      const r = await db.query("select timezone from public.weddings where id=$1", [id]);
      expect(r.rows[0].timezone).toBe("America/Los_Angeles");
    });
  });
});

test("a lost response keeps the answers, and trying again creates only one wedding", async ({
  page,
}) => {
  const user = await appUser("onb-retry");
  await signInViaUi(page, user);
  await page.goto("/app/onboarding");
  await page.getByLabel("Your name").fill("Only Once");
  await next(page);
  await notSure(page);
  await page.getByLabel("Location").fill("Asheville");
  await next(page);
  await notSure(page);
  await expect(heading(page, "Ready to start")).toBeVisible();

  // The first submission reaches the server and creates the wedding, but its response is lost.
  let dropped = false;
  await page.route("**/app/onboarding", async (route) => {
    if (route.request().method() !== "POST" || dropped) return route.fallback();
    dropped = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
  await create(page).click();
  await expect(page.locator('main [role="alert"]')).toContainText("Your details are still here");
  await expect(page).toHaveURL(/\/app\/onboarding$/);
  expect(await weddingCount(user.id)).toBe(1);

  await create(page).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Only Once", level: 1 })).toBeVisible();
  await expect(page.getByText("Asheville")).toBeVisible();
  expect(await weddingCount(user.id)).toBe(1);
});

test("a failed sign-in keeps the email and still returns to the requested page", async ({
  page,
}) => {
  const user = await appUser("onb-signin");
  await page.goto(`/sign-in?next=${encodeURIComponent("/app/onboarding")}`);
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill("not-the-right-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator('main [role="alert"]')).toHaveText(
    "That email and password don't match.",
  );
  await expect(page.getByLabel(/^Email/)).toHaveValue(user.email);
  await expect(page.getByLabel(/^Password/)).toHaveValue("");
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app\/onboarding$/);
});

test("owner edits event details and clears one back to unknown", async ({ page }) => {
  const owner = await appUser("onb-edit");
  const wedding = await createWedding(owner, {
    name: "Edit Me",
    date: "2099-01-01",
    budgetMinor: 1_000_000,
  });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/settings/event`);
  await expect(page.getByLabel("Budget target")).toHaveValue("10000");
  await page.getByLabel(/^Wedding name/).fill("Edited");
  await page.getByLabel("Wedding date").fill("");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  await page.goto(`/app/${wedding}`);
  await expect(page.getByRole("heading", { name: "Edited", level: 1 })).toBeVisible();
  await expect(page.getByText("Date to be decided")).toBeVisible();
});

test("airport travel time is kept in Planning preferences beside the preferred maximum", async ({
  page,
}) => {
  const owner = await appUser("onb-airport");
  const wedding = await createWedding(owner);
  const legacy = await owner.client.rpc("update_wedding_airport", {
    p_wedding: wedding,
    p_expected_version: 1,
    p_airport: "OAK",
    p_miles: 22.5,
  });
  expect(legacy.error).toBeNull();
  // Wedding details holds only the core facts; the estimate lives in Planning preferences.
  await signInViaUi(page, owner, `/app/${wedding}/settings/event`);
  await expect(page.getByRole("heading", { level: 1, name: "Wedding details" })).toBeVisible();
  await expect(page.getByLabel(/travel time/i)).toHaveCount(0);
  await page.goto(`/app/${wedding}/settings/planning-preferences`);
  const form = page.getByRole("form", { name: "Planning preferences form" });
  const minutes = form.getByLabel("Estimated travel time from the nearest major airport");
  await expect(form.getByLabel("Airport name or code")).toHaveCount(0);
  await minutes.fill("-1");
  await form.getByRole("button", { name: "Save preferences" }).click();
  await expect(form.getByText("Enter a whole number from 0 to 1,440.")).toBeVisible();
  await minutes.fill("35");
  await form.getByRole("button", { name: "Save preferences" }).click();
  await expect(form.getByText("Planning preferences saved.")).toBeVisible();
  // Read back from Settings; /vendors is My team now (ADR-048) and has no preferences summary.
  await page.reload();
  await expect(minutes).toHaveValue("35");
  await minutes.fill("");
  await form.getByRole("button", { name: "Save preferences" }).click();
  await expect(form.getByText("Planning preferences saved.")).toBeVisible();
  const { data } = await owner.client
    .from("weddings")
    .select("nearest_airport, airport_travel_minutes, airport_distance_miles")
    .eq("id", wedding)
    .single();
  expect(data).toEqual({
    nearest_airport: "OAK",
    airport_travel_minutes: null,
    airport_distance_miles: 22.5,
  });
});

test("a stale edit is refused with a reload message and does not overwrite", async ({ page }) => {
  const owner = await appUser("onb-stale");
  const wedding = await createWedding(owner, { name: "Stale" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/settings/event`);
  // Someone else saves first.
  const { error } = await owner.client.rpc("update_wedding_settings", {
    p_wedding: wedding,
    p_expected_version: 1,
    p_name: "Saved elsewhere",
    p_timezone: "America/Chicago",
    p_base_currency: "USD",
  });
  expect(error).toBeNull();
  await page.getByLabel(/^Wedding name/).fill("My stale edit");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Someone updated these details")).toBeVisible();
  await withSuperuser(async (db) => {
    const r = await db.query("select name from public.weddings where id=$1", [wedding]);
    expect(r.rows[0].name).toBe("Saved elsewhere");
  });
});

test("a viewer sees event details read-only and a non-member gets a 404", async ({ page }) => {
  const owner = await appUser("onb-owner");
  const viewer = await appUser("onb-viewer");
  const outsider = await appUser("onb-outsider");
  const wedding = await createWedding(owner, { name: "Private" });
  await withSuperuser(async (db) => {
    await db.query(
      "insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')",
      [wedding, viewer.id],
    );
  });
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/settings/event`);
  await expect(page.getByText("Ask the workspace owner to change them.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(page.getByLabel(/^Wedding name/)).toBeDisabled();

  await page.context().clearCookies();
  await signInViaUi(page, outsider);
  const res = await page.goto(`/app/${wedding}/settings/event`);
  expect(res?.status()).toBe(404);
});

test("onboarding and event settings pass axe and reflow at 320px and 1280px", async ({ page }) => {
  const owner = await appUser("onb-a11y");
  const wedding = await createWedding(owner, { name: "A11y" });
  await signInViaUi(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, name] of [
      ["/app/onboarding", "onboarding"],
      [`/app/${wedding}/settings/event`, "event-settings"],
      [`/app/${wedding}`, "workspace-home"],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations.map((v) => `${name}@${width}: ${v.id}`)).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${name}@${width} overflow`).toBeLessThanOrEqual(0);
      await page.screenshot({
        path: `test-results/screenshots/${width}/${name}.png`,
        fullPage: true,
      });
    }
  }
});
