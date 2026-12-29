import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  backToList,
  editSection,
  openFilters,
  pick,
  picker,
  openSections,
  openSection,
} from "./pick";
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
  throw new Error("CI must provide the local Supabase stack for venue scorecard specs");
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

async function venueRow(id: string) {
  return withSuperuser(async (db) => {
    const r = await db.query(
      `select c.general_email, c.contact_name, c.contact_email, v.max_guests, c.availability,
              c.country_code, c.subdivision_code, c.locality_name,
              c.region_id, v.score_vibe, v.score_service
         from public.candidates c join public.venues v on v.candidate_id = c.id where c.id = $1`,
      [id],
    );
    return r.rows[0];
  });
}

async function seedVenues(owner: TestUser, wedding: string) {
  const mk = async (name: string) => {
    const { data, error } = await owner.client.rpc("create_candidate", {
      p_wedding: wedding,
      p_kind: "venue",
      p_category: "venue",
      p_name: name,
    });
    if (error) throw error;
    return data as string;
  };
  const garden = await mk("Garden House");
  const rival = await mk("Rival Hall");
  // Rival Hall: vibe 5, everything else 3 -> 20*5 + 80*3 = 340 -> 3.4
  const { error } = await owner.client.rpc("set_venue_scores", {
    p_wedding: wedding,
    p_candidate: rival,
    p_expected_version: 1,
    p_vibe: 5,
    p_cost_value: 3,
    p_location: 3,
    p_guest_experience: 3,
    p_layout: 3,
    p_flexibility: 3,
    p_service: 3,
  });
  if (error) throw error;
  return { garden, rival };
}

async function rate(page: Page, category: string, value: string) {
  await page
    .getByRole("group", { name: new RegExp(`^${category}`) })
    .getByText(value, { exact: true })
    .click();
}

test("venue details: location, region, availability, contacts and max guests", async ({ page }) => {
  const owner = await appUser("score-details");
  const wedding = await createWedding(owner, { name: "Scorecard" });
  const { garden } = await seedVenues(owner, wedding);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/${garden}`);
  await expect(page.getByRole("heading", { level: 1, name: "Garden House" })).toBeVisible();

  // Each part is edited from its own card; the trays hold only that part.
  const where = await editSection(page, "Details", "Edit where it is");
  await expect(picker(where, "Region")).toHaveAccessibleName("Region No region");
  await expect(where.getByLabel(/^General email/)).toBeHidden();
  await expect(async () => {
    await where.getByLabel(/^City or town/).fill("Yountville");
    await pick(where, "Country", "United States");
    await pick(where, "State", "California");
    await page.waitForTimeout(300);
    await expect(where.getByLabel(/^City or town/)).toHaveValue("Yountville");
  }).toPass();
  await where.getByRole("button", { name: "Save changes" }).click();
  await expect(where).toBeHidden();

  const contactTray = await editSection(page, null, "Edit contact details");
  await expect(async () => {
    await contactTray.getByLabel(/^General email/).fill("Events@GardenHouse.example");
    await contactTray.getByLabel(/^Contact name/).fill("Jo Planner");
    await contactTray.getByLabel(/^Contact email/).fill("jo@gardenhouse.example");
    await page.waitForTimeout(300);
    await expect(contactTray.getByLabel(/^Contact email/)).toHaveValue("jo@gardenhouse.example");
  }).toPass();
  await contactTray.getByRole("button", { name: "Save changes" }).click();
  await expect(contactTray).toBeHidden();

  const guests = await editSection(page, "Guests and spaces", "Edit guest numbers");
  await guests.getByLabel(/^Max guests/).fill("180");
  await guests.getByLabel(/^Seated capacity/).fill("150");
  await guests.getByRole("button", { name: "Save changes" }).click();
  await expect(guests).toBeHidden();
  await expect(page.getByRole("region", { name: "Guests", exact: true })).toContainText("150");

  // The availability status lives with the stage, under Status at the head of every section.
  await page
    .getByTestId("record-status")
    .getByRole("button", { name: /^Status: / })
    .click();
  await page
    .getByRole("dialog", { name: /^Planning for / })
    .getByLabel("Availability")
    .selectOption("limited");
  await expect(
    page.getByRole("region", { name: "Notifications" }).getByText("Availability updated."),
  ).toBeVisible();

  expect(await venueRow(garden)).toMatchObject({
    general_email: "events@gardenhouse.example",
    contact_name: "Jo Planner",
    max_guests: 180,
    availability: "limited",
    country_code: "US",
    subdivision_code: "US-CA",
    locality_name: "Yountville",
    // A region is never assigned automatically.
    region_id: null,
  });

  // Header: who and where in brief; the score strip and availability badge are on Overview.
  await page
    .getByRole("navigation", { name: "Record sections" })
    .getByRole("link", { name: "Overview", exact: true })
    .click();
  const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });
  await expect(header.getByTestId("header-town")).toHaveText(/Yountville, CA, United States$/);
  await expect(header).toContainText("Limited availability");
  await expect(header.getByRole("definition")).toHaveCount(0);
  await expect(header.getByRole("link", { name: "Email venue" })).toHaveCount(0);
  const glance = page.getByRole("region", { name: "At a glance" });
  await expect(glance).toContainText("Up to 180");
  await expect(glance).toContainText("Seats 150");
  await expect(glance).toContainText("Limited availability");

  // Details: the full address and region, and contacts, each once.
  await openSection(page, "Details");
  const place = page.getByRole("region", { name: "Where it is" });
  await expect(place.getByTestId("place-address")).toHaveText("Yountville, CA, United States");
  await expect(place.getByTestId("place-region")).toHaveText("None");
  const contact = page.getByRole("region", { name: "Contact" });
  await expect(contact).toContainText("Jo Planner");
  await expect(contact.getByRole("link", { name: "jo@gardenhouse.example" })).toHaveAttribute(
    "href",
    "mailto:jo@gardenhouse.example",
  );

  // A region is created from the picker and chosen by hand; later saves keep it.
  const regionTray = await editSection(page, null, "Edit where it is");
  await picker(regionTray, "Region").click();
  await regionTray.getByRole("combobox", { name: "Search Region" }).fill("Wine country");
  await expect(regionTray.getByText("Create new", { exact: true })).toBeVisible();
  await regionTray.getByRole("option", { name: "Create region “Wine country”" }).click();
  await expect(picker(regionTray, "Region")).toHaveAccessibleName("Region Wine country");
  await regionTray.getByRole("button", { name: "Save changes" }).click();
  await expect(regionTray).toBeHidden();
  await expect(place.getByTestId("place-region")).toHaveText("Wine country");
  // Saving another section keeps the region and the address.
  const keep = await editSection(page, null, "Edit contact details");
  await keep.getByRole("button", { name: "Save changes" }).click();
  await expect(keep).toBeHidden();
  const row = await venueRow(garden);
  expect(row.locality_name).toBe("Yountville");
  expect(row.max_guests).toBe(180);
  expect(row.region_id).toMatch(/^[0-9a-f-]{36}$/);

  // Bad email is caught before saving and nothing else is lost.
  const bad = await editSection(page, null, "Edit contact details");
  await bad.getByLabel(/^Contact email/).fill("not-an-email");
  await bad.getByRole("button", { name: "Save changes" }).click();
  await expect(bad.getByText("Enter an email like name@example.com.")).toBeVisible();
  await expect(bad.getByLabel(/^Contact name/)).toHaveValue("Jo Planner");
});

test("a venue with no region is still saved, searchable, browsable and editable", async ({
  page,
}) => {
  const owner = await appUser("place-none");
  const wedding = await createWedding(owner, { name: "Places" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/venues`);
  await page.getByRole("button", { name: "Add a venue" }).click();
  await openSections(page.getByRole("dialog"));
  const add = page.getByRole("dialog", { name: "Add a venue" });
  await add.getByLabel(/^Name/).fill("Valley Barn");
  await add.getByLabel(/^City or town/).fill("Fresno");
  await pick(add, "Country", "United States");
  await pick(add, "State", "California");
  await add.getByRole("button", { name: "Save", exact: true }).click();
  await expect(add).toBeHidden();
  await backToList(page, `/app/${wedding}/discover/venues`);

  // A different country names its subdivision differently, and needs no region either.
  await page.getByRole("button", { name: "Add a venue" }).click();
  await openSections(page.getByRole("dialog"));
  await add.getByLabel(/^Name/).fill("Garden Ryokan");
  await pick(add, "Country", "Japan");
  await expect(picker(add, "Prefecture")).toBeVisible();
  await pick(add, "Prefecture", "Kyoto");
  await add.getByLabel(/^City or town/).fill("Arashiyama");
  await add.getByRole("button", { name: "Save", exact: true }).click();
  await expect(add).toBeHidden();
  await backToList(page, `/app/${wedding}/discover/venues`);

  // Search by city.
  await page.getByLabel("Search", { exact: true }).fill("Fresno");
  await expect(page.getByTestId("result-count")).toHaveText("(1)");
  await expect(page.getByRole("link", { name: "Valley Barn" })).toBeVisible();

  // Browse: skip straight to "No region", then step down by country.
  await page.goto(`/app/${wedding}/discover/venues`);
  // Each choice applies at once and shows as a chip; the panel stays open between them.
  await openFilters(page);
  const where = page.getByTestId("place-filters");
  await pick(where, "Region", "No region");
  await expect(page.getByTestId("result-count")).toHaveText("(2)");
  await pick(where, "Country", "Japan");
  await expect(page.getByTestId("result-count")).toHaveText("(1)");
  const chips = page.getByRole("list", { name: "Filters on" });
  await expect(chips).toContainText("Country: Japan");
  await expect(chips).toContainText("No region");
  await expect(picker(where, "Prefecture")).toBeVisible();
  // Taking a chip off widens the list again and resets its field.
  await chips.getByRole("link", { name: "Remove Country: Japan" }).click();
  await expect(page.getByTestId("result-count")).toHaveText("(2)");
  await expect(picker(where, "Country")).toContainText("Any country");

  // Edit: the record opens and saves with no region.
  await page.goto(`/app/${wedding}/discover/venues`);
  await page.getByRole("link", { name: "Valley Barn" }).click();
  const edit = await editSection(page, "Details", "Edit where it is");
  const details = page.getByRole("region", { name: "Where it is" });
  await expect(details.getByTestId("place-region")).toHaveText("None");
  await edit.getByLabel(/^Street address/).fill("100 Main St");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await expect(details.getByTestId("place-address")).toHaveText(
    "100 Main St, Fresno, CA, United States",
  );
});

test("an older free-text location is kept and flagged until it is placed", async ({ page }) => {
  const owner = await appUser("place-legacy");
  const wedding = await createWedding(owner, { name: "Legacy" });
  const { data: id, error } = await owner.client.rpc("create_candidate_with_profile", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Hill House",
    p_location: "Napa",
    p_address_original: "Napa",
    p_address_review_reason: "not_found",
  });
  expect(error).toBeNull();
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/venues?review=1`);
  await expect(page.getByTestId("result-count")).toHaveText("(1)");
  await page.goto(`/app/${wedding}/discover/${id}`);
  await expect(page.getByText("Check location")).toBeVisible();
  const edit = await editSection(page, "Details", "Edit where it is");
  await expect(edit.getByTestId("legacy-location")).toContainText("“Napa”");
  // Saving without placing it keeps the text and the flag.
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByText("Check location")).toBeVisible();
  // Placing it clears the flag; no region is assigned on its own.
  await editSection(page, null, "Edit where it is");
  await edit.getByLabel(/^City or town/).fill("Napa");
  await pick(edit, "Country", "United States");
  await pick(edit, "State", "California");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByText("Check location")).toHaveCount(0);
  const details = page.getByRole("region", { name: "Where it is" });
  await expect(details.getByTestId("place-region")).toHaveText("None");
  await expect(details).not.toContainText("As written");
  await expect(details).not.toContainText("From their website");
});

test("scorecard: ratings give a weighted score and rank; weights come from Wedding details", async ({
  page,
}) => {
  const owner = await appUser("score-rank");
  const wedding = await createWedding(owner, { name: "Scorecard" });
  const { garden, rival } = await seedVenues(owner, wedding);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/${garden}`);

  // The scorecard has its own tab; Details no longer carries it.
  const scorecard = page.getByTestId("scorecard");
  await expect(scorecard).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "Record sections" })
    .getByRole("link", { name: "Scorecard", exact: true })
    .click();
  await expect(page).toHaveURL(/tab=scorecard/);
  await expect(scorecard).toContainText("Not scored");
  await expect(scorecard).toContainText("Counts 20% · Scenery, architecture");
  await expect(scorecard).toContainText("Location");
  await expect(scorecard).toContainText("Counts 15% · Travel distance for guests");

  // Partial ratings: a provisional score and no rank.
  await scorecard.getByRole("button", { name: "Rate this venue" }).click();
  const tray = page.getByRole("dialog", { name: "Rate Garden House" });
  await rate(page, "Vibe", "4");
  await rate(page, "Service & coordination", "5");
  await expect(tray.getByRole("group", { name: /^Vibe/ })).toContainText("4 · Very good");
  await tray.getByRole("button", { name: "Save ratings" }).click();
  await expect(tray).toBeHidden();
  // (20*4 + 10*5) / 30 = 4.33 -> 4.3
  await expect(scorecard).toContainText("4.3");
  await expect(scorecard).toContainText("Provisional: 2 of 7 categories rated");
  expect(await venueRow(garden)).toMatchObject({ score_vibe: 4, score_service: 5 });

  // Alone among fully rated venues, Rival Hall has no one to rank against, so no rank is shown.
  await page.goto(`/app/${wedding}/discover/${rival}?tab=scorecard`);
  await expect(scorecard).toContainText(
    "The only fully rated venue so far. Rate another to rank them.",
  );
  await expect(scorecard).not.toContainText("Ranked");
  await page.goto(`/app/${wedding}/discover/${rival}`);
  await expect(page.getByTestId("how-it-compares")).toContainText("Your score: 3.4 out of 5");
  await expect(page.getByRole("region", { name: "At a glance" })).not.toContainText("Ranked");
  await page.goto(`/app/${wedding}/discover/${garden}?tab=scorecard`);

  // All seven rated: 90*4 + 10*5 = 410 -> 4.1, ahead of Rival (3.4).
  await scorecard.getByRole("button", { name: "Edit ratings" }).click();
  for (const c of [
    "Cost & value",
    "Location",
    "Guest experience",
    "Layout & functionality",
    "Flexibility & restrictions",
  ]) {
    await rate(page, c, "4");
  }
  await tray.getByRole("button", { name: "Save ratings" }).click();
  await expect(tray).toBeHidden();
  await expect(scorecard).toContainText("4.1");
  await expect(scorecard).toContainText("Ranked 1 of 2 fully rated venues");
  // The rank shows on Overview, not in the header.
  await page
    .getByRole("navigation", { name: "Record sections" })
    .getByRole("link", { name: "Overview", exact: true })
    .click();
  await expect(page.getByRole("region", { name: "At a glance" })).toContainText("Ranked 1 of 2");
  await page
    .getByRole("navigation", { name: "Record sections" })
    .getByRole("link", { name: "Scorecard", exact: true })
    .click();

  // Clearing a rating removes the rank again ("Not rated" is never zero).
  await scorecard.getByRole("button", { name: "Edit ratings" }).click();
  await tray
    .getByRole("group", { name: /^Flexibility/ })
    .getByText("–", { exact: true })
    .click();
  await tray.getByRole("button", { name: "Save ratings" }).click();
  await expect(tray).toBeHidden();
  await expect(scorecard).toContainText("Provisional: 6 of 7");
  await scorecard.getByRole("button", { name: "Edit ratings" }).click();
  await rate(page, "Flexibility & restrictions", "4");
  await tray.getByRole("button", { name: "Save ratings" }).click();
  await expect(tray).toBeHidden();

  // Weights live in Settings > Planning preferences, in their own card that this link opens.
  await scorecard.getByRole("link", { name: "Change the weights" }).click();
  await expect(page).toHaveURL(new RegExp(`/settings/planning-preferences\\?weights=1$`));
  const prefs = page.getByRole("form", { name: "Planning preferences form" });
  await expect(prefs).toBeVisible();
  await expect(prefs.getByRole("heading", { name: "Venue scoring weights" })).toBeVisible();
  await expect(prefs.getByLabel(/^Location \(%\)/)).toHaveValue("15");
  await prefs.getByLabel(/^Vibe/).fill("35");
  await expect(prefs).toContainText("Total 115%. The weights need to add up to 100%.");
  await prefs.getByRole("button", { name: "Save preferences" }).click();
  await expect(prefs.getByRole("alert")).toContainText("add up to 115%");
  await prefs.getByLabel(/^Vibe/).fill("70");
  await prefs.getByLabel(/^Cost & value/).fill("0");
  await prefs.getByLabel(/^Location/).fill("0");
  await prefs.getByLabel(/^Guest experience/).fill("10");
  await prefs.getByLabel(/^Layout/).fill("10");
  await prefs.getByLabel(/^Flexibility/).fill("5");
  await prefs.getByLabel(/^Service/).fill("5");
  await expect(prefs).toContainText("Total 100%");
  await prefs.getByRole("button", { name: "Save preferences" }).click();
  await expect(prefs.getByText("Planning preferences saved.")).toBeVisible();
  // The saved weights read back from Settings; /vendors is My team now (ADR-048) and has no summary.
  await page.reload();
  await expect(prefs.getByLabel(/^Vibe/)).toHaveValue("70");
  await expect(prefs.getByLabel(/^Location/)).toHaveValue("0");

  // Garden: 70*4+10*4+10*4+5*4+5*5 = 405 -> 4.1; Rival: 70*5 + 30*3 = 440 -> 4.4.
  await page.goto(`/app/${wedding}/discover/${garden}?tab=scorecard`);
  await expect(scorecard).toContainText("Ranked 2 of 2 fully rated venues");
  await expect(scorecard).toContainText("Counts 70%");

  // Wedding details no longer carries the weights.
  await page.goto(`/app/${wedding}/settings/event`);
  await expect(page.getByRole("heading", { name: "Wedding details", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit weights" })).toHaveCount(0);
});

test("venue page and trays: no axe violations or overflow at phone and desktop widths", async ({
  page,
}) => {
  const owner = await appUser("score-a11y");
  const wedding = await createWedding(owner, { name: "Scorecard" });
  const { rival } = await seedVenues(owner, wedding);
  await owner.client.rpc("update_candidate_profile", {
    p_wedding: wedding,
    p_candidate: rival,
    p_expected_version: 2,
    p_general_email: "hello@rivalhall-with-a-long-domain-name.example",
    p_contact_name: "Alexandria Montgomery-Fitzwilliam",
    p_max_guests: 250,
    p_availability: "available",
    p_country_code: "US",
    p_subdivision_code: "US-WA",
    p_locality_name: "Woodinville",
    p_address_source: "manual",
  });
  await signInViaUi(page, owner);
  const sweep = async (name: string, width: number) => {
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
  };
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${wedding}/discover/${rival}`);
    await expect(page.getByRole("heading", { level: 1, name: "Rival Hall" })).toBeVisible();
    await sweep("venue-overview", width);
    await page.goto(`/app/${wedding}/discover/${rival}?tab=details`);
    await expect(page.getByRole("region", { name: "Contact" })).toBeVisible();
    await sweep("venue-details", width);
    await page.getByRole("button", { name: "Edit contact details" }).click();
    await expect(page.getByRole("dialog", { name: "Contact" })).toBeVisible();
    await sweep("venue-contact-tray", width);
    await page.goto(`/app/${wedding}/discover/${rival}?tab=notes`);
    await expect(page.getByRole("heading", { level: 2, name: "Notes" })).toBeVisible();
    await sweep("venue-notes", width);
    await page.goto(`/app/${wedding}/discover/${rival}?tab=spaces`);
    await expect(page.getByTestId("guests")).toBeVisible();
    await sweep("venue-guests-spaces", width);
    await page.goto(`/app/${wedding}/discover/${rival}?tab=scorecard`);
    await expect(page.getByTestId("scorecard")).toBeVisible();
    await sweep("venue-scorecard", width);
    await page.getByRole("button", { name: "Edit ratings" }).click();
    await expect(page.getByRole("dialog", { name: "Rate Rival Hall" })).toBeVisible();
    await sweep("venue-rate-tray", width);
    await page.goto(`/app/${wedding}/settings/planning-preferences?weights=1`);
    await expect(page.getByRole("form", { name: "Planning preferences form" })).toBeVisible();
    await expect(page.getByLabel(/^Vibe \(%\)/)).toBeInViewport();
    await sweep("venue-weights-page", width);
  }
});

test("venue cards show the weighted score and rank; ranks ignore list filters", async ({
  page,
}) => {
  const owner = await appUser("score-cards");
  const wedding = await createWedding(owner, { name: "Scorecard" });
  const { garden } = await seedVenues(owner, wedding);
  // Garden House: all 4s -> 4.0, ahead of Rival Hall (3.4).
  const g = await owner.client.rpc("set_venue_scores", {
    p_wedding: wedding,
    p_candidate: garden,
    p_expected_version: 1,
    p_vibe: 4,
    p_cost_value: 4,
    p_location: 4,
    p_guest_experience: 4,
    p_layout: 4,
    p_flexibility: 4,
    p_service: 4,
  });
  expect(g.error).toBeNull();
  const { data: partial } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Partial Barn",
  });
  await owner.client.rpc("set_venue_scores", {
    p_wedding: wedding,
    p_candidate: partial,
    p_expected_version: 1,
    p_vibe: 5,
  });
  await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Unscored Loft",
  });
  await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "vendor",
    p_category: "florist",
    p_name: "Petal Florist",
  });
  await signInViaUi(page, owner);

  const card = (name: string) => page.getByRole("listitem").filter({ hasText: name });
  const check = async () => {
    await expect(card("Garden House")).toContainText("Score 4.0 / 5");
    await expect(card("Garden House")).toContainText("#1 of 2 rated");
    await expect(card("Rival Hall")).toContainText("Score 3.4 / 5");
    await expect(card("Rival Hall")).toContainText("#2 of 2 rated");
    // Not fully rated: no score or rank, just a note.
    await expect(card("Partial Barn")).toContainText("Needs rating · 1 of 7 categories rated");
    await expect(card("Partial Barn")).not.toContainText("Score");
    await expect(card("Unscored Loft")).toContainText("Needs rating");
    await expect(card("Unscored Loft")).not.toContainText("Score");
  };
  await page.goto(`/app/${wedding}/discover/venues`);
  await check();
  await page.goto(`/app/${wedding}/discover/venues?view=grid`);
  await check();
  // All saved: venues carry scores, vendors don't.
  await page.goto(`/app/${wedding}/discover`);
  await check();
  await expect(card("Petal Florist")).not.toContainText("Score");
  await expect(card("Petal Florist")).not.toContainText("Not scored");
  // A filter that hides Garden House leaves Rival Hall at #2: the rank is among all venues.
  await page.goto(`/app/${wedding}/discover/venues?q=Rival`);
  await expect(card("Rival Hall")).toContainText("#2 of 2 rated");

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const view of ["", "?view=grid"]) {
      await page.goto(`/app/${wedding}/discover/venues${view}`);
      await expect(card("Garden House")).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      const name = `venue-cards${view ? "-grid" : ""}`;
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
