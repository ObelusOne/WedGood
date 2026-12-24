import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { openSections, openSection } from "./pick";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// Drives the real app against the real local Supabase stack (see discover.spec.ts).
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for availability specs");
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

async function create(
  owner: TestUser,
  wedding: string,
  kind: "venue" | "vendor",
  name: string,
  extra: Record<string, unknown> = {},
) {
  const { data, error } = await owner.client.rpc("create_candidate_with_profile", {
    p_wedding: wedding,
    p_kind: kind,
    p_category: kind === "venue" ? "venue" : "florist",
    p_name: name,
    ...extra,
  });
  if (error) throw error;
  return data as string;
}

async function savedDates(id: string): Promise<string[]> {
  return withSuperuser(async (db) => {
    const r = await db.query<{ d: string }>(
      "select to_char(available_on, 'YYYY-MM-DD') d from public.candidate_available_dates where candidate_id = $1 order by 1",
      [id],
    );
    return r.rows.map((x) => x.d);
  });
}

async function savedStatus(id: string): Promise<string | null> {
  return withSuperuser(async (db) => {
    const r = await db.query<{ availability: string | null }>(
      "select availability from public.candidates where id = $1",
      [id],
    );
    return r.rows[0]?.availability ?? null;
  });
}

test("a venue: edit pane sections, Planning dropdown, and dates added singly and as a range", async ({
  page,
}) => {
  const owner = await appUser("avail-venue");
  const wedding = await createWedding(owner, { name: "Availability" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/venues`);

  // The full form (Add, "Add more details now"): Guests and Availability are separate sections,
  // with no note field.
  await page.getByRole("button", { name: "Add a venue" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a venue" });
  await dialog.getByLabel(/^Name/).fill("Garden House");
  await dialog.getByRole("button", { name: "Add more details now" }).click();
  const titles = await dialog.locator("details > summary").allTextContents();
  expect(titles.some((t) => t.startsWith("Guests") && !t.includes("availability"))).toBe(true);
  expect(titles.some((t) => t.startsWith("Availability"))).toBe(true);
  expect(titles.some((t) => t.includes("Guests and availability"))).toBe(false);
  await openSections(dialog, "Guests", "Availability");
  await expect(dialog.getByLabel(/^Max guests/)).toBeVisible();
  await expect(dialog.getByLabel(/^Availability note/)).toHaveCount(0);
  await dialog.getByLabel(/^Availability status$/).selectOption("limited");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.waitForURL(/\/discover\/[0-9a-f-]{36}$/);
  const venue = page.url().split("/").at(-1) as string;
  await expect(page.getByRole("heading", { level: 1, name: "Garden House" })).toBeVisible();
  expect(await savedStatus(venue)).toBe("limited");
  await expect(page.locator("header").getByText("Limited availability")).toBeVisible();

  // Status at the head of the record opens Planning: availability sits below the status and saves
  // when picked, like the status and the hold date.
  await page.getByTestId("record-status").getByRole("button", { name: "Status: Saved" }).click();
  const planning = page.getByRole("dialog", { name: "Planning for Garden House" });
  const stage = planning.getByLabel("Status");
  const status = planning.getByLabel("Availability");
  const stageBox = await stage.boundingBox();
  const statusBox = await status.boundingBox();
  expect(stageBox && statusBox && statusBox.y > stageBox.y).toBe(true);
  await expect(status).toHaveValue("limited");
  await status.selectOption("available");
  await expect(planning).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Notifications" }).getByText("Availability updated."),
  ).toBeVisible();
  expect(await savedStatus(venue)).toBe("available");
  await expect(page.locator("header").getByText("Available", { exact: true })).toBeVisible();

  // Availability tab: availability is here too, and dates start empty.
  await openSection(page, "Availability");
  await expect(page).toHaveURL(/tab=availability/);
  await expect(page.getByTestId("availability-status").getByLabel("Availability")).toHaveValue(
    "available",
  );
  const dates = page.getByTestId("available-dates");
  await expect(dates.getByText("No available dates added yet")).toBeVisible();

  // One date from the date picker alone.
  await dates.getByLabel("Date", { exact: true }).fill("2027-06-12");
  await dates.getByRole("button", { name: "Add dates" }).click();
  await expect(
    dates.getByRole("button", { name: /^Remove Saturday, June 12, 2027$/ }),
  ).toBeVisible();
  await expect(dates.getByLabel("Date", { exact: true })).toHaveValue("");
  expect(await savedDates(venue)).toEqual(["2027-06-12"]);

  // A range becomes individual dates; the one already saved is not duplicated.
  await dates.getByLabel("Date", { exact: true }).fill("2027-06-11");
  await dates.getByLabel(/^Last date/).fill("2027-06-14");
  await dates.getByRole("button", { name: "Add dates" }).click();
  await expect(dates.getByRole("button", { name: /^Remove Monday, June 14, 2027$/ })).toBeVisible();
  expect(await savedDates(venue)).toEqual(["2027-06-11", "2027-06-12", "2027-06-13", "2027-06-14"]);
  await expect(dates.getByRole("heading", { level: 3, name: "June 2027" })).toBeVisible();
  await expect(dates.getByRole("listitem")).toHaveCount(4);

  // A range crossing a month lands under two month headings.
  await dates.getByLabel("Date", { exact: true }).fill("2027-06-30");
  await dates.getByLabel(/^Last date/).fill("2027-07-02");
  await dates.getByRole("button", { name: "Add dates" }).click();
  await expect(dates.getByRole("heading", { level: 3, name: "July 2027" })).toBeVisible();
  expect(await savedDates(venue)).toHaveLength(7);

  // Bad input is explained next to the field and nothing is saved.
  await dates.getByLabel("Date", { exact: true }).fill("2027-08-10");
  await dates.getByLabel(/^Last date/).fill("2027-08-01");
  await dates.getByRole("button", { name: "Add dates" }).click();
  await expect(dates.getByText("The last date can't be before the first.")).toBeVisible();
  await expect(dates.getByLabel("Date", { exact: true })).toHaveValue("2027-08-10");
  expect(await savedDates(venue)).toHaveLength(7);

  // Removing one date leaves the rest.
  await dates.getByRole("button", { name: /^Remove Sunday, June 13, 2027$/ }).click();
  await expect(dates.getByRole("button", { name: /^Remove Sunday, June 13, 2027$/ })).toHaveCount(
    0,
  );
  expect(await savedDates(venue)).not.toContain("2027-06-13");
  expect(await savedDates(venue)).toHaveLength(6);

  // Overview says how many are saved.
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("region", { name: "At a glance" })).toContainText(
    "6 free dates saved",
  );

  // Accessible, and nothing runs off a phone-width page.
  await openSection(page, "Availability");
  await expect(dates.getByRole("heading", { level: 3, name: "June 2027" })).toBeVisible();
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  }
});

test("a vendor has the same status, dropdown and dates", async ({ page }) => {
  const owner = await appUser("avail-vendor");
  const wedding = await createWedding(owner, { name: "Availability vendor" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/vendors`);
  await page.getByRole("button", { name: "Add a vendor" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a vendor" });
  await dialog.getByLabel(/^Name/).fill("Fern & Co");
  await dialog.getByLabel(/^What do they do/).selectOption("florist");
  await openSections(dialog, "Availability");
  await expect(dialog.getByLabel(/^Max guests/)).toHaveCount(0);
  await dialog.getByLabel(/^Availability status$/).selectOption("unavailable");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.waitForURL(/\/discover\/[0-9a-f-]{36}$/);
  const vendor = page.url().split("/").at(-1) as string;
  expect(await savedStatus(vendor)).toBe("unavailable");
  await expect(page.locator("header").getByText("Not available")).toBeVisible();

  await page.getByTestId("record-status").getByRole("button", { name: "Status: Saved" }).click();
  const planning = page.getByRole("dialog", { name: /^Planning for / });
  await planning.getByLabel("Availability").selectOption("limited");
  await expect(planning).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Notifications" }).getByText("Availability updated."),
  ).toBeVisible();
  expect(await savedStatus(vendor)).toBe("limited");

  await openSection(page, "Availability");
  const dates = page.getByTestId("available-dates");
  await dates.getByLabel("Date", { exact: true }).fill("2027-09-04");
  await dates.getByLabel(/^Last date/).fill("2027-09-05");
  await dates.getByRole("button", { name: "Add dates" }).click();
  await expect(dates.getByRole("listitem")).toHaveCount(2);
  expect(await savedDates(vendor)).toEqual(["2027-09-04", "2027-09-05"]);
});

test("lists show the status and sort by it, venues and vendors alike", async ({ page }) => {
  const owner = await appUser("avail-sort");
  const wedding = await createWedding(owner, { name: "Availability sort" });
  await create(owner, wedding, "venue", "Alpha Hall", { p_availability: "unavailable" });
  await create(owner, wedding, "venue", "Bravo Barn");
  await create(owner, wedding, "venue", "Charlie Court", { p_availability: "available" });
  await create(owner, wedding, "venue", "Delta Dome", { p_availability: "limited" });
  await create(owner, wedding, "vendor", "Echo Blooms", { p_availability: "limited" });
  await create(owner, wedding, "vendor", "Foxtrot Flowers", { p_availability: "available" });
  await signInViaUi(page, owner);

  async function order(path: string) {
    await page.goto(path);
    const header = page
      .getByRole("button", { name: "Availability" })
      .or(page.getByRole("link", { name: "Availability" }));
    await expect(header.first()).toBeVisible();
    return header.first();
  }
  const names = () =>
    page
      .getByTestId("candidate-row")
      .evaluateAll((rows) => rows.map((r) => r.querySelector("a")?.textContent?.trim() ?? ""));

  await order(`/app/${wedding}/discover/venues?layout=table`);
  await page.getByRole("link", { name: "Availability" }).click();
  await expect(page).toHaveURL(/sort=availability/);
  // Most open first; a venue not checked yet always goes last.
  await expect(page.getByText("Sorted by availability, ascending")).toBeVisible();
  expect(await names()).toEqual(["Charlie Court", "Delta Dome", "Alpha Hall", "Bravo Barn"]);
  await page.getByRole("link", { name: "Availability" }).click();
  await expect(page).toHaveURL(/dir=desc/);
  expect(await names()).toEqual(["Alpha Hall", "Delta Dome", "Charlie Court", "Bravo Barn"]);
  const row = page.getByTestId("candidate-row").filter({ hasText: "Charlie Court" });
  await expect(row.getByText("Available", { exact: true })).toBeVisible();
  await expect(page.getByTestId("candidate-row").filter({ hasText: "Bravo Barn" })).toContainText(
    "Not checked",
  );

  await order(`/app/${wedding}/discover/vendors?layout=table`);
  await page.getByRole("link", { name: "Availability" }).click();
  expect(await names()).toEqual(["Foxtrot Flowers", "Echo Blooms"]);

  // The other layouts carry the status too.
  await page.goto(`/app/${wedding}/discover/venues`);
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: "Delta Dome" })
      .getByText("Limited availability")
      // A phone's short row repeats it as the row's one warning, hidden on a laptop.
      .filter({ visible: true }),
  ).toBeVisible();
});

test("a viewer sees the status and dates but cannot change them", async ({ page }) => {
  const owner = await appUser("avail-owner-ro");
  const wedding = await createWedding(owner, { name: "Availability read-only" });
  const venue = await create(owner, wedding, "venue", "Garden House", {
    p_availability: "available",
  });
  await owner.client.rpc("add_candidate_available_dates", {
    p_wedding: wedding,
    p_candidate: venue,
    p_dates: ["2027-06-12"],
  });
  const viewer = await appUser("avail-viewer-ro");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/discover/${venue}?tab=availability`);
  const dates = page.getByTestId("available-dates");
  await expect(dates.getByText("Sat, Jun 12")).toBeVisible();
  await expect(dates.getByRole("button", { name: "Add dates" })).toHaveCount(0);
  await expect(dates.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await expect(page.getByTestId("availability-status")).toContainText("Available");
  await expect(page.getByTestId("availability-status").getByRole("combobox")).toHaveCount(0);
});
