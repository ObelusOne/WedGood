import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { editSection, openSection } from "./pick";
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
  throw new Error("CI must provide the local Supabase stack for record layout specs");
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

const tabs = (page: Page) => page.getByRole("navigation", { name: "Record sections" });

test("quick add: website and name first, more on request, then the new record opens", async ({
  page,
}) => {
  const owner = await appUser("rec-quick");
  const wedding = await createWedding(owner, { name: "Quick add" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/venues`);
  await page.getByRole("button", { name: "Add a venue" }).click();
  const add = page.getByRole("dialog", { name: "Add a venue" });
  await expect(add.getByLabel("Page to read", { exact: true })).toBeVisible();
  await expect(add.getByLabel(/^Name/)).toBeVisible();
  // Everything else waits behind one button.
  for (const hidden of [
    /^City or town/,
    /^Max guests/,
    /^Amount/,
    /^General email/,
    "Upload a photo",
  ])
    await expect(add.getByLabel(hidden)).toBeHidden();
  await expect(add.locator("details > summary").first()).toBeHidden();

  // Pasting a link only fills the field; nothing is read until Fill from website is pressed.
  const website = add.getByLabel("Page to read", { exact: true });
  await website.focus();
  await website.evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/plain", "https://unreachable.invalid/hall");
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await website.fill("https://unreachable.invalid/hall");
  await page.waitForTimeout(1500);
  await expect(add.getByTestId("lookup-progress")).toHaveCount(0);
  await expect(add.getByRole("alert")).toHaveCount(0);
  await expect(add.getByRole("button", { name: "Add more details now" })).toBeVisible();

  // Pressing it reads the site (this one can't be reached, and says so) and opens the rest.
  await add.getByRole("button", { name: "Fill from website" }).click();
  await expect(add.getByRole("alert")).toBeVisible({ timeout: 20_000 });
  await expect(add.getByRole("button", { name: "Add more details now" })).toHaveCount(0);
  await expect(add.locator("details > summary").first()).toBeVisible();
  await expect(website).toHaveValue("https://unreachable.invalid/hall");
  await add.getByLabel(/^Name/).fill("Cliff House");
  await add.locator("summary", { hasText: "Where it is" }).click();
  await add.getByLabel(/^City or town/).fill("Carmel");
  await add.getByRole("button", { name: "Save", exact: true }).click();
  await expect(add).toBeHidden();

  // The new record opens on Overview, with gentle prompts for what is missing.
  await page.waitForURL(/\/discover\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Cliff House" })).toBeVisible();
  await expect(tabs(page).getByRole("link", { name: "Overview", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const missing = page.getByTestId("still-to-add");
  for (const label of [
    "Add a price",
    "Add how many guests it holds",
    "Add the dates they have free",
    "Add a contact email",
    "Rate this venue",
  ])
    await expect(missing.getByRole("link", { name: label })).toBeVisible();
  // Adding a quote is the header's next step, so the list doesn't repeat it.
  await expect(missing.getByRole("link", { name: "Add a quote" })).toHaveCount(0);
  await expect(
    page.getByTestId("record-header").getByRole("link", { name: "Add a quote" }),
  ).toBeVisible();
  await page.getByTestId("record-header").getByRole("link", { name: "Add a quote" }).click();
  await expect(page.getByRole("dialog", { name: "Add a quote from Cliff House" })).toBeVisible();
});

test("header is brief, Overview summarises, and each fact has one home", async ({ page }) => {
  const owner = await appUser("rec-overview");
  const wedding = await createWedding(owner, { name: "Overview", date: "2027-06-12" });
  const { data: id, error } = await owner.client.rpc("create_candidate_with_profile", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Mission Ranch",
    p_street_address: "26270 Dolores Street",
    p_locality_name: "Carmel",
    p_postal_code: "93923",
    p_country_code: "US",
    p_subdivision_code: "US-CA",
    p_address_source: "manual",
    p_max_guests: 200,
    p_seated_capacity: 160,
    p_price_minor: 1_200_000,
    p_price_basis: "total",
    p_general_email: "events@ranch.example",
    p_notes: "Ocean views from the lawn",
  });
  expect(error).toBeNull();
  await owner.client.rpc("add_candidate_available_dates", {
    p_wedding: wedding,
    p_candidate: id,
    p_dates: ["2027-06-12", "2027-06-13"],
  });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/${id}`);

  // Header: town, state and country only; no score strip.
  const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });
  await expect(header.getByTestId("header-town")).toHaveText(/Carmel, CA, United States$/);
  await expect(header).not.toContainText("26270");
  await expect(header).not.toContainText("93923");
  await expect(header.getByRole("definition")).toHaveCount(0);

  // Overview: the decision facts, Planning, and the latest.
  const glance = page.getByRole("region", { name: "At a glance" });
  await expect(glance).toContainText("$12,000.00 for the whole event");
  await expect(glance).toContainText("Up to 200");
  await expect(glance).toContainText("2 free dates saved");
  await expect(glance.getByTestId("date-match")).toHaveText(
    "Your date, Jun 12, 2027, is one of them",
  );
  // Status, the hold and availability open from the head of the record, on every section.
  await page
    .getByTestId("record-status")
    .getByRole("button", { name: /^Status: / })
    .click();
  const planning = page.getByRole("dialog", { name: /^Planning for / });
  await expect(planning.getByLabel("Status")).toBeVisible();
  await expect(planning.getByLabel("Holding your date until")).toBeVisible();
  await expect(planning.getByLabel("Availability")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(planning).toBeHidden();
  const latest = page.getByRole("region", { name: "Latest" });
  await expect(latest).toContainText("No quotes yet");
  await expect(latest).toContainText("Ocean views from the lawn");
  await expect(page.getByTestId("still-to-add")).not.toContainText("Add a price");

  // Details: the full address once, with its own Edit; no capacity or availability repeated.
  await openSection(page, "Details");
  await expect(page.getByTestId("place-address")).toHaveText(
    "26270 Dolores Street, Carmel, CA 93923, United States",
  );
  const main = page.getByRole("main");
  await expect(main).not.toContainText("Max guests");
  await expect(main).not.toContainText("Limited availability");
  await expect(page.getByRole("region", { name: "Next steps" })).toHaveCount(0);

  // Guests and spaces: capacity with the rooms.
  await openSection(page, "Guests and spaces");
  await expect(page.getByTestId("guests")).toContainText("200");
  await expect(page.getByTestId("guests")).toContainText("160");
  await expect(page.getByRole("heading", { level: 2, name: "Spaces" })).toBeVisible();

  // Notes: the pinned note, edited on its own, and dated notes below.
  await openSection(page, "Notes");
  const pinned = page.getByTestId("pinned-note");
  await expect(pinned).toContainText("Ocean views from the lawn");
  const tray = await editSection(page, null, "Edit the pinned note");
  await expect(tray.getByLabel(/^Name/)).toBeHidden();
  await tray
    .getByRole("textbox", { name: /^Your notes/ })
    .fill("Ocean views; ceremony on the lawn");
  await tray.getByRole("button", { name: "Save changes" }).click();
  await expect(tray).toBeHidden();
  await expect(pinned).toContainText("ceremony on the lawn");
  await page
    .getByRole("textbox", { name: /^Add a note/ })
    .fill("Called: Saturdays booked until fall");
  await page.getByRole("button", { name: "Post note" }).click();
  await expect(page.getByRole("main")).toContainText("Called: Saturdays booked until fall");
  await expect(tabs(page).getByRole("link", { name: "Notes (1)", exact: true })).toBeVisible();
  // Saving one section left the others as they were.
  const row = await withSuperuser(
    async (db) =>
      (
        await db.query(
          "select c.general_email, c.price_minor, c.locality_name, v.max_guests from public.candidates c join public.venues v on v.candidate_id = c.id where c.id = $1",
          [id],
        )
      ).rows[0],
  );
  expect(row).toMatchObject({
    general_email: "events@ranch.example",
    // bigint comes back as text from pg.
    price_minor: "1200000",
    locality_name: "Carmel",
    max_guests: 200,
  });

  // The latest note shows on Overview.
  await openSection(page, "Overview");
  await expect(page.getByRole("region", { name: "Latest" })).toContainText(
    "Called: Saturdays booked until fall",
  );
});

test("on a phone one labeled chooser lists every section, Fit's grouped under its name", async ({
  page,
}) => {
  const owner = await appUser("rec-tabs");
  const wedding = await createWedding(owner, { name: "Tabs" });
  const { data: id } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Garden House",
  });
  await signInViaUi(page, owner);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/app/${wedding}/discover/${id}?tab=todos`);
    // No tab row to clip: the chooser names the current section.
    await expect(page.getByTestId("section-tabs")).toBeHidden();
    const chooser = page.getByTestId("section-chooser");
    await expect(chooser.locator("summary")).toHaveText("Section: To-dos");
    await chooser.locator("summary").click();
    const nav = chooser.getByRole("navigation", { name: "Record sections" });
    await expect(nav.getByRole("link")).toHaveText([
      "Overview",
      "Details",
      "Guests and spaces",
      "Availability",
      "What's included",
      "Quotes",
      "Scorecard",
      "Notes",
      "Files",
      "To-dos",
    ]);
    await expect(nav.getByRole("list", { name: "Fit" }).getByRole("link")).toHaveCount(4);
    await expect(nav.getByRole("link", { name: "To-dos" })).toHaveAttribute("aria-current", "page");
    for (const link of await nav.getByRole("link").all()) {
      const box = await link.boundingBox();
      expect(box && box.height >= 44).toBe(true);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((v) => `${width}: ${v.id}`)).toEqual([]);
    await nav.getByRole("link", { name: "Availability" }).click();
    await page.waitForURL(/tab=availability/);
    await expect(chooser.locator("summary")).toHaveText("Section: Fit · Availability");
    await expect(nav).toBeHidden();
  }
});

test("a vendor has Overview, Details, Events and Notes, and a viewer gets no Edit buttons", async ({
  page,
}) => {
  const owner = await appUser("rec-vendor");
  const wedding = await createWedding(owner, { name: "Vendor record" });
  const { data: id } = await owner.client.rpc("create_candidate_with_profile", {
    p_wedding: wedding,
    p_kind: "vendor",
    p_category: "florist",
    p_name: "Fern & Co",
    p_notes: "Loves peonies",
  });
  const viewer = await appUser("rec-viewer");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/${id}`);
  // Top level: Overview, Fit, Quotes, Notes, Files, To-dos (no Scorecard for a vendor).
  expect(await tabs(page).getByRole("link").allTextContents()).toEqual([
    "Overview",
    "Fit",
    "Quotes",
    "Notes",
    "Files",
    "To-dos",
  ]);
  await expect(page.getByRole("region", { name: "At a glance" })).not.toContainText("Guests");
  await expect(page.getByTestId("still-to-add")).not.toContainText("Rate this venue");
  // Fit opens its first section and names the others, Events in place of Guests and spaces.
  await tabs(page).getByRole("link", { name: "Fit", exact: true }).click();
  await page.waitForURL(/tab=details/);
  await expect(tabs(page).getByRole("link", { name: "Fit", exact: true })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.getByTestId("fit-sections").getByRole("link")).toHaveText([
    "Details",
    "Events",
    "Availability",
    "What's included",
  ]);
  await openSection(page, "Details");
  await expect(page.getByRole("button", { name: "Edit contact details" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit where it is" })).toBeVisible();

  await page.context().clearCookies();
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/discover/${id}?tab=details`);
  await expect(page.getByRole("region", { name: "Contact" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
  await page.goto(`/app/${wedding}/discover/${id}`);
  await expect(page.getByTestId("still-to-add")).toHaveCount(0);
  // A viewer sees the status pill, not a control, and no empty Next steps card.
  await expect(page.getByTestId("record-status")).toContainText("Saved");
  await expect(page.getByRole("button", { name: /^Status: / })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Next steps" })).toHaveCount(0);
  await page.goto(`/app/${wedding}/discover/${id}?tab=notes`);
  await expect(page.getByTestId("pinned-note")).toContainText("Loves peonies");
  await expect(page.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
});
