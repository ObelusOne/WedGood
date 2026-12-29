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

// ADR-053: importing venues and vendors from a spreadsheet. Real app, real local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for candidate import specs");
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

async function saved(wedding: string) {
  return withSuperuser(async (db) => {
    const r = await db.query<{
      name: string;
      category: string;
      locality_name: string | null;
      subdivision_code: string | null;
      price_minor: string | null;
      price_basis: string | null;
      notes: string | null;
    }>(
      `select name, category, locality_name, subdivision_code, price_minor, price_basis, notes
         from public.candidates where wedding_id = $1 and archived_at is null order by name`,
      [wedding],
    );
    return r.rows;
  });
}

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

const FILE = [
  "Business name,Category,City,State,Price,Per,Phone,Instagram",
  "Orchard House,,Sonoma,CA,12000,whole event,707 555 0101,@orchard",
  "Rose Hall,Venue,Napa,CA,,,,",
  "Spin Doctors,DJ,,,2500,flat fee,415 555 0199,@spin",
  "Lakeside Lodge,Venue,Tahoe City,CA,9000,,,",
].join("\n");

test("import from the Venues page: template, columns, review, then one confirmed save", async ({
  page,
}) => {
  const owner = await appUser("import-venues");
  const wedding = await createWedding(owner, { name: "Import venues" });
  const { error } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Rose Hall",
  });
  if (error) throw error;
  await signInViaUi(page, owner);

  // The page menu beside Add leads to the import, remembering the list.
  await page.goto(`/app/${wedding}/discover/venues`);
  await page.getByRole("button", { name: "Venues actions" }).click();
  await page.getByRole("menuitem", { name: "Import from a spreadsheet" }).click();
  await page.waitForURL(`**/app/${wedding}/discover/import?kind=venue`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Import venues and vendors" }),
  ).toBeVisible();

  // The template downloads as a CSV with the columns the import reads.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download the sample sheet" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("venues-and-vendors-template.csv");
  const template = await (await download.createReadStream()).toArray();
  const text = Buffer.concat(template).toString("utf8");
  expect(text.replace(/^﻿/, "").split("\r\n")[0]).toBe(
    "Type,Name,Website,Email,Contact name,Contact email,Street address,City or town,State or region,Postal code,Country,Price,Price is for,Pricing notes,Seated capacity,Ceremony capacity,Most guests allowed,Availability,Notes",
  );
  // The same sheet can be previewed in the page, and every column is explained.
  await page.getByText("Preview the sample sheet", { exact: true }).click();
  const sample = page.getByRole("region", { name: "Sample sheet" });
  await expect(sample.getByRole("columnheader", { name: "Price is for" })).toBeVisible();
  await expect(sample.getByRole("cell", { name: "Example: Willow Creek Barn" })).toBeVisible();
  await page.getByText("What goes in each column", { exact: true }).click();
  const guide = page.getByTestId("import-field-guide");
  await expect(guide.getByRole("heading", { name: "Venues only" })).toBeVisible();
  await expect(guide).toContainText("Whole event or Per guest.");
  await axe(page);
  if (SHOTS)
    await page.screenshot({ path: `${SHOTS}/candidate-import-start-1280.png`, fullPage: true });

  await page.getByLabel("Choose a CSV file").setInputFiles({
    name: "shortlist.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(FILE),
  });

  // Step 2: focus moves to the columns; leftover columns are offered for notes.
  const match = page.getByRole("heading", { name: /Match your columns/ });
  await expect(match).toBeFocused();
  await expect(page.getByText("shortlist.csv")).toBeVisible();
  await expect(page.getByLabel("Type for rows that leave it blank")).toHaveValue("venue");
  await expect(page.getByText("All 8 columns are matched.")).toBeVisible();
  await page.getByRole("button", { name: "Check or change" }).click();
  await expect(page.getByLabel("Import “Phone” as")).toHaveValue("notes-extra");
  await page.getByLabel("Import “Instagram” as").selectOption("skip");
  await expect(page.getByText("7 of 8 columns are matched.", { exact: false })).toBeVisible();

  // Step 3: counts, filters and the reasons, before anything is saved.
  const review = page.getByRole("region", { name: /Check and import/ });
  await expect(review.getByRole("button", { name: "Ready 2" })).toBeVisible();
  await expect(review.getByRole("button", { name: "Possible duplicates 1" })).toBeVisible();
  await review.getByRole("button", { name: "Need fixing 1" }).click();
  await expect(review.getByRole("button", { name: "Need fixing 1" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(review.getByText("Lakeside Lodge")).toBeVisible();
  await expect(
    review.getByText("Add whether the price is for the whole event or per guest."),
  ).toBeVisible();
  await expect(review.getByText("Orchard House")).toHaveCount(0);
  await review.getByRole("button", { name: "Possible duplicates 1" }).click();
  await expect(
    review.getByText("Looks like “Rose Hall”, already in your venues.", { exact: false }),
  ).toBeVisible();
  await review.getByRole("button", { name: "All rows 4" }).click();

  const changes = page.getByTestId("import-changes");
  await expect(changes).toContainText("Adds 1 venue and 1 vendor to your lists.");
  await expect(changes).toContainText(
    "Leaves out 1 row that needs fixing and 1 possible duplicate.",
  );
  await expect(changes).toContainText("Nothing is booked, contacted or sent.");
  expect(await saved(wedding)).toHaveLength(1);
  await axe(page);
  if (SHOTS)
    await page.screenshot({ path: `${SHOTS}/candidate-import-review-1280.png`, fullPage: true });

  await page.getByRole("button", { name: "Add 1 venue and 1 vendor" }).click();
  const done = page.getByRole("status").filter({ hasText: "Import complete" });
  await expect(done).toBeFocused();
  await expect(done).toContainText(
    "Added 1 venue and 1 vendor to your lists. Left out 1 row that needed fixing and 1 possible duplicate.",
  );

  const rows = await saved(wedding);
  expect(rows.map((r) => r.name)).toEqual(["Orchard House", "Rose Hall", "Spin Doctors"]);
  expect(rows[0]).toMatchObject({
    category: "venue",
    locality_name: "Sonoma",
    subdivision_code: "US-CA",
    price_minor: "1200000",
    price_basis: "total",
    notes: "Phone: 707 555 0101",
  });
  expect(rows[2]).toMatchObject({
    category: "music",
    price_basis: "total",
    notes: "Phone: 415 555 0199",
  });

  await done.getByRole("link", { name: "View venues" }).click();
  await page.waitForURL(`**/app/${wedding}/discover/venues`);
  await expect(page.getByText("Orchard House").first()).toBeVisible();
});

test("after the import it looks for photos and says honestly which records still need one", async ({
  page,
}) => {
  const owner = await appUser("import-photos");
  const wedding = await createWedding(owner, { name: "Import photos" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/import`);
  // Reserved .example names never resolve, so every search ends without a photo: the test
  // covers the flow and the honest outcome without reaching any real website.
  await page.getByLabel("Choose a CSV file").setInputFiles({
    name: "with-photos.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "Name,Type,Website",
        "Orchard House,Venue,orchardhouse.example",
        "Spin Doctors,DJ,",
        "Bloom Studio,Florist,bloomstudio.example",
      ].join("\n"),
    ),
  });
  await expect(page.getByText("All 3 columns are matched.")).toBeVisible();

  const changes = page.getByTestId("import-changes");
  await expect(changes).toContainText(
    "Then looks for a photo for 2 of the 3 from their website or listing.",
  );
  await expect(
    page.getByRole("checkbox", { name: /Look for photos after the import/ }),
  ).toBeChecked();
  await expect(page.getByText("2 of 3 rows have one to look at.", { exact: false })).toBeVisible();

  await page.getByRole("button", { name: "Add 1 venue and 2 vendors" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Import complete" })).toBeFocused();
  const photos = page.getByTestId("import-photos");
  await expect(photos.getByRole("heading", { name: "Photos" })).toBeVisible();
  await expect(photos).toContainText(
    "Added 0 photos. No usable photo was found for 2 records. 1 record had no website or listing.",
    { timeout: 45_000 },
  );
  await expect(photos.getByRole("button", { name: "Stop looking" })).toHaveCount(0);
  await photos.getByText("Still without a photo (3)").click();
  await expect(photos.getByRole("link")).toHaveText([
    "Orchard House",
    "Bloom Studio",
    "Spin Doctors",
  ]);
  await axe(page);
  if (SHOTS)
    await page.screenshot({ path: `${SHOTS}/candidate-import-photos-1280.png`, fullPage: true });

  // Look again tries only the two with a website, and says the same honest thing.
  await photos.getByRole("button", { name: "Look again (2)" }).click();
  await expect(photos).toContainText(
    "Added 0 photos. No usable photo was found for 2 records. 1 record had no website or listing.",
    { timeout: 45_000 },
  );
  await expect(photos.getByRole("button", { name: "Look again (2)" })).toBeVisible();

  const keys = await withSuperuser(async (db) => {
    const r = await db.query<{ photo_key: string | null }>(
      "select photo_key from public.candidates where wedding_id = $1",
      [wedding],
    );
    return r.rows.map((x) => x.photo_key);
  });
  expect(keys).toEqual([null, null, null]);

  // The list closes while a search runs; open it again to reach a record.
  await photos.getByText("Still without a photo (3)").click();
  await photos.getByRole("link", { name: "Spin Doctors" }).click();
  await page.waitForURL(new RegExp(`/app/${wedding}/discover/[0-9a-f-]{36}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Spin Doctors" })).toBeVisible();
});

test("with the photo search turned off, nothing is visited until the person asks", async ({
  page,
}) => {
  const owner = await appUser("import-photos-off");
  const wedding = await createWedding(owner, { name: "Import photos off" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/import`);
  await page.getByLabel("Choose a CSV file").setInputFiles({
    name: "later.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Name,Type,Website\nOrchard House,Venue,orchardhouse.example\n"),
  });
  await page.getByRole("checkbox", { name: /Look for photos after the import/ }).uncheck();
  await page.getByRole("button", { name: "Add 1 venue" }).click();
  const photos = page.getByTestId("import-photos");
  await expect(photos).toContainText(
    "1 new record has a website or listing we can read a photo from. Nothing was visited.",
  );
  await expect(photos.getByRole("button", { name: "Stop looking" })).toHaveCount(0);

  await photos.getByRole("button", { name: "Look for photos" }).click();
  await expect(photos).toContainText("Added 0 photos. No usable photo was found for 1 record.", {
    timeout: 45_000,
  });
  await expect(photos.getByRole("button", { name: "Look again (1)" })).toBeVisible();
});

test.describe("on a touch phone", () => {
  test.use({ viewport: { width: 320, height: 720 }, hasTouch: true, isMobile: true });

  test("paste rows on a phone: no type column asks for one, and the page fits at 320px", async ({
    page,
  }) => {
    const owner = await appUser("import-paste");
    const wedding = await createWedding(owner, { name: "Import paste" });
    await signInViaUi(page, owner);

    // An empty Vendors list offers the import in its body.
    await page.goto(`/app/${wedding}/discover/vendors`);
    await page
      .getByTestId("candidate-empty")
      .getByRole("link", { name: "Import a spreadsheet" })
      .click();
    await page.waitForURL(`**/app/${wedding}/discover/import?kind=vendor`);
    // A touch screen is not asked to drop a file.
    await expect(page.getByText("Add your CSV file")).toBeVisible();
    await expect(page.getByText("Drop your CSV file here")).toBeHidden();

    await page.getByText("Or paste rows from your spreadsheet").click();
    await page
      .getByLabel("Rows with their header row")
      .fill("Name\tEmail\tWebsite\nBloom Studio\thi@bloom.example\tbloom.example\nPetal Bar\t\t\n");
    await page.getByRole("button", { name: "Use these rows" }).click();

    await expect(page.getByRole("heading", { name: /Match your columns/ })).toBeFocused();
    const type = page.getByLabel(/^Type for every row/);
    await expect(
      page.getByRole("alert").filter({ hasText: "Say what's in this file" }),
    ).toBeVisible();
    await type.selectOption("florist");
    await expect(page.getByRole("button", { name: "Add 2 vendors" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await axe(page);
    if (SHOTS)
      await page.screenshot({ path: `${SHOTS}/candidate-import-review-320.png`, fullPage: true });

    // The photo search is offered for the row with a website; turned off, nothing is visited.
    const lookForPhotos = page.getByRole("checkbox", { name: /Look for photos after the import/ });
    await expect(lookForPhotos).toBeChecked();
    await lookForPhotos.uncheck();
    await expect(page.getByTestId("import-changes")).toContainText(
      "Websites are saved as links and not visited",
    );

    await page.getByRole("button", { name: "Add 2 vendors" }).click();
    const done = page.getByRole("status").filter({ hasText: "Import complete" });
    await expect(done).toContainText("Added 2 vendors to your lists.");
    await expect(done).toContainText("Add quotes and dates from each record.");
    // Turned off, nothing was visited; the result offers the search instead.
    await expect(page.getByTestId("import-photos")).toContainText("Nothing was visited.");
    await expect(page.getByRole("button", { name: "Look for photos" })).toBeVisible();
    expect((await saved(wedding)).map((r) => [r.name, r.category])).toEqual([
      ["Bloom Studio", "florist"],
      ["Petal Bar", "florist"],
    ]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
});

test("viewers can't import and get no import action", async ({ page }) => {
  const owner = await appUser("import-owner");
  const viewer = await appUser("import-viewer");
  const wedding = await createWedding(owner, { name: "Import viewer" });
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/discover/venues`);
  await expect(page.getByRole("button", { name: "Venues actions" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Import a spreadsheet" })).toHaveCount(0);
  await page.goto(`/app/${wedding}/discover/import`);
  await expect(page.getByText("Importing venues and vendors is limited")).toBeVisible();
  await expect(page.getByLabel("Choose a CSV file")).toHaveCount(0);
});
