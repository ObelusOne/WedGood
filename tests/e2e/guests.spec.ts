import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";
import { openFilters, openView, pinLayout } from "./pick";
import { addNew, chooseHousehold, householdField } from "./guest-add";

// Drives the real app against the real local Supabase stack (see membership.spec.ts).
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for guest specs");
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

async function guestNames(wedding: string): Promise<string[]> {
  return withSuperuser(async (db) =>
    (
      await db.query<{ full_name: string }>(
        "select full_name from public.guests where wedding_id=$1 order by full_name",
        [wedding],
      )
    ).rows.map((r) => r.full_name),
  );
}

async function householdOf(wedding: string, name: string): Promise<string | null> {
  return withSuperuser(
    async (db) =>
      (
        await db.query<{ name: string | null }>(
          "select h.name from public.guests g left join public.households h on h.id = g.household_id where g.wedding_id=$1 and g.full_name=$2",
          [wedding, name],
        )
      ).rows[0]?.name ?? null,
  );
}

async function dietaryOf(wedding: string, name: string): Promise<string | null> {
  return withSuperuser(
    async (db) =>
      (
        await db.query<{ dietary: string | null }>(
          "select d.dietary from public.guests g join public.guest_private_details d on d.guest_id = g.id where g.wedding_id=$1 and g.full_name=$2",
          [wedding, name],
        )
      ).rows[0]?.dietary ?? null,
  );
}

async function seedGuests(owner: TestUser, wedding: string, rows: Record<string, unknown>[]) {
  const r = await owner.client.rpc("commit_guest_import", {
    p_wedding: wedding,
    p_rows: rows,
    p_idempotency_key: `seed-${randomUUID()}`,
  });
  if (r.error) throw new Error(r.error.message);
}

test("adds multiple guests to a household and preserves a guest needing correction", async ({
  page,
}) => {
  const owner = await appUser("guest-multiple");
  const wedding = await createWedding(owner, { name: "Guests" });
  await signInViaUi(page, owner);
  await pinLayout(page, wedding, "list");
  await page.goto(`/app/${wedding}/guests`);
  await addNew(page, "Add a guest");
  // The household applies to every guest in the sheet; it is always in view, after the guests.
  await chooseHousehold(page, "Example household");
  const first = page.getByRole("group", { name: "Guest 1" });
  await first.getByLabel(/^Name/).fill("Alex Example");
  // One guest has nothing to fold; with two, each card can be folded to its name.
  await expect(first.getByRole("button", { name: "Alex Example" })).toHaveCount(0);
  await page.getByRole("button", { name: "Add another guest" }).click();
  await first.getByRole("button", { name: "Alex Example" }).click();
  await expect(first.getByLabel(/^Name/)).toBeHidden();
  await expect(first.getByRole("button", { name: "Alex Example" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  const second = page.getByRole("group", { name: "Guest 2" });
  await second.getByLabel(/^Name/).fill("Sam Example");
  // The optional fields start folded, under "Add more details".
  await expect(second.getByLabel("Email")).toBeHidden();
  await second.getByText("Add more details", { exact: true }).click();
  await second.getByLabel("Email").fill("invalid");
  await page.getByRole("button", { name: "Add 2 guests" }).click();
  await expect(
    page.getByText("1 saved. Check the remaining guest card and try again."),
  ).toBeVisible();
  await expect(page.getByLabel(/^Name/)).toHaveValue("Sam Example");
  await page.getByLabel("Email", { exact: true }).fill("sam@example.test");
  await page.getByRole("button", { name: "Add guest" }).click();
  await expect(page.getByText("1 guest added.")).toBeVisible();
  expect(await guestNames(wedding)).toEqual(["Alex Example", "Sam Example"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Example household" })).toBeVisible();
});

test("add a guest, find it, edit it with private details, archive and restore it", async ({
  page,
}) => {
  const owner = await appUser("guest-flow");
  const wedding = await createWedding(owner, { name: "Guests" });
  await signInViaUi(page, owner);
  await pinLayout(page, wedding, "list");
  await page.goto(`/app/${wedding}/guests`);
  await expect(page.getByRole("heading", { level: 1, name: "Guest list" })).toBeVisible();
  await expect(page.getByText("No guests yet")).toBeVisible();

  await addNew(page, "Add a guest");
  await page.getByLabel(/^Name/).fill("Ada Example");
  await chooseHousehold(page, "The Examples");
  await page.getByText("Add more details", { exact: true }).click();
  await page.getByLabel("Tags").fill("Family, College");
  await page.getByRole("button", { name: "Add guest" }).click();
  await expect(page.getByText("1 guest added.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: "Ada Example" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The Examples" })).toBeVisible();
  await addNew(page, "Add a guest");

  // Validation keeps what was typed and says what is wrong.
  await page.getByText("Add more details", { exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill("not-an-email");
  await page.getByLabel(/^Name/).fill("Bad Email");
  await page.getByRole("button", { name: "Add guest" }).click();
  await expect(page.getByText("That email address doesn't look right.")).toBeVisible();
  await expect(page.getByLabel(/^Name/)).toHaveValue("Bad Email");
  expect(await guestNames(wedding)).toEqual(["Ada Example"]);

  // The sheet is modal; close it to reach the list behind it.
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Ada Example" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ada Example" })).toBeVisible();
  await page.getByRole("button", { name: "Edit guest" }).click();
  const tray = page.getByRole("dialog", { name: "Edit guest" });
  await tray.getByText("Private details", { exact: true }).click();
  await tray.getByRole("textbox", { name: "Dietary needs or allergies" }).fill("Vegetarian");
  await tray.getByText("Contact and age", { exact: true }).click();
  await tray.getByLabel("Phone").fill("+1 555 010 2000");
  await tray.getByRole("button", { name: "Save changes" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByText("Saved changes to Ada Example.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Vegetarian")).toBeVisible();
  await expect(page.getByText("+1 555 010 2000")).toBeVisible();

  // Remove sits apart, after Save, in Edit guest and asks once more before removing.
  await page.getByRole("button", { name: "Edit guest" }).click();
  await tray.getByRole("button", { name: "Remove from wedding" }).click();
  // RD-05B: the confirmation says what removal from the wedding changes; Ada is on no event.
  await expect(tray.getByTestId("removal-preview")).toContainText(
    "They aren’t invited to any event, so no counts, meals or seats change.",
  );
  await tray
    .getByRole("group", { name: "Remove from wedding" })
    .getByRole("button", { name: "Cancel" })
    .click();
  await expect(tray.getByRole("button", { name: "Remove from wedding" })).toBeFocused();
  await tray.getByRole("button", { name: "Remove from wedding" }).click();
  await tray.getByRole("button", { name: "Yes, remove from wedding" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByRole("button", { name: "Restore this guest" })).toBeVisible();
  await page.goto(`/app/${wedding}/guests`);
  await expect(page.getByText("No guests yet")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Ada Example" })).toHaveCount(0);
  await page.getByRole("link", { name: /View 1 archived guest/ }).click();
  await page.getByRole("link", { name: "Ada Example" }).click();
  await page.getByRole("button", { name: "Restore this guest" }).click();
  await page.getByRole("button", { name: "Restore Ada Example" }).click();
  await expect(page.getByRole("button", { name: "Edit guest" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Restore this guest" })).toHaveCount(0);
});

test("import a CSV: mapping, preview, duplicates, formulas stay text, export is safe", async ({
  page,
}) => {
  const owner = await appUser("guest-import");
  const wedding = await createWedding(owner, { name: "Import" });
  await seedGuests(owner, wedding, [{ name: "Existing Person", email: "existing@example.test" }]);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests/import`);

  const csv = [
    "Guest,E-mail,Party,Allergies,Mobile",
    'Cleo One,cleo@example.test,The Ones,"Nuts, shellfish",+1 555 010 3000',
    "Dan One,,the ones,,",
    '"=HYPERLINK(""http://example.test"")",,,,',
    "Existing Person,,,,",
    ",no-name@example.test,,,",
    "Eve Bad,not-an-email,,,",
  ].join("\n");
  await page.getByLabel("Choose a CSV file").setInputFiles({
    name: "guests.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await expect(page.getByRole("heading", { name: /Match your columns/ })).toBeVisible();
  await page.getByRole("button", { name: "Check or change" }).click();
  await expect(page.getByLabel("Import “Guest” as")).toHaveValue("fullName");
  await expect(page.getByLabel("Import “Party” as")).toHaveValue("household");
  // The chosen field says what it accepts.
  await expect(
    page.getByText("7 to 15 digits. Spaces, dashes, brackets and a leading + are fine.", {
      exact: true,
    }),
  ).toBeVisible();
  const summary = page.getByTestId("import-summary");
  await expect(summary).toContainText("Rows in your file6");
  await expect(summary).toContainText("Ready to import3");
  await expect(summary).toContainText("Possible duplicates1");
  await expect(summary).toContainText("Need fixing2");
  await expect(page.getByRole("button", { name: "Need fixing 2" })).toBeVisible();
  await expect(page.getByText("Looks like a guest already on your list")).toBeVisible();
  await expect(page.getByText("Email: That email address doesn't look right.")).toBeVisible();

  // Nothing is stored yet, and importing needs the consent confirmation.
  expect(await guestNames(wedding)).toEqual(["Existing Person"]);
  const importButton = page.getByRole("button", { name: "Import 3 guests" });
  await expect(importButton).toBeDisabled();
  await page.getByLabel(/I have these guests/).check();
  await importButton.click();
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
  await expect(page.getByText(/Added 3 guests\./)).toBeVisible();
  expect(await guestNames(wedding)).toEqual([
    "=HYPERLINK(" + '"http://example.test")',
    "Cleo One",
    "Dan One",
    "Existing Person",
  ]);
  const households = await withSuperuser(
    async (db) =>
      (
        await db.query("select count(*)::int as n from public.households where wedding_id=$1", [
          wedding,
        ])
      ).rows[0].n,
  );
  expect(households).toBe(1);

  // The formula is shown as inert text.
  await page.goto(`/app/${wedding}/guests`);
  await expect(page.getByRole("link", { name: /HYPERLINK/ })).toBeVisible();

  // Export: formulas are neutralized, private details and addresses are not included.
  const res = await page.request.get(`/app/${wedding}/guests/export`);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("text/csv");
  expect(res.headers()["content-disposition"]).toContain("attachment");
  const body = await res.text();
  expect(body).toContain("'=HYPERLINK");
  expect(body).not.toMatch(/(^|[\r\n,])"?=HYPERLINK/);
  expect(body).not.toContain("shellfish");
  expect(body).toContain("Cleo One");
});

test("import starts from a sample sheet and field guide, and rows to fix download with what to fix", async ({
  page,
}) => {
  const owner = await appUser("guest-import-sample");
  const wedding = await createWedding(owner, { name: "Import sample" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests/import`);

  // The sample sheet downloads, and the same rows can be previewed in the page.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download the sample sheet" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("guest-list-sample.csv");
  const sheet = Buffer.concat(await (await download.createReadStream()).toArray());
  expect(
    sheet
      .toString("utf8")
      .replace(/^\uFEFF/, "")
      .split("\r\n")[0],
  ).toBe(
    "Full name,Household,Age or adult/child,Priority,Side,Email,Phone,Tags,Dietary needs or allergies (private),Accessibility needs (private),Private notes",
  );
  await page.getByText("Preview the sample sheet", { exact: true }).click();
  const sample = page.getByRole("region", { name: "Sample sheet" });
  await expect(sample.getByRole("cell", { name: "Example: Theo Hale" })).toBeVisible();
  await page.getByText("What goes in each column", { exact: true }).click();
  const guide = page.getByTestId("import-field-guide");
  await expect(guide).toContainText("Required, unless you use First name and Last name");
  await expect(guide).toContainText("Adult, Child or an age in whole years from 0 to 120.");
  await expect(guide.getByText("Private", { exact: true }).first()).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBeLessThanOrEqual(0);
  const startAxe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(startAxe.violations.map((v) => v.id)).toEqual([]);
  await page.screenshot({ path: "test-results/screenshots/320/import-start.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  // The downloaded sample imports as it is: every example is ready, and the review says so.
  await page.getByLabel("Choose a CSV file").setInputFiles({
    name: "guest-list-sample.csv",
    mimeType: "text/csv",
    buffer: sheet,
  });
  await expect(page.getByRole("heading", { name: /Match your columns/ })).toBeFocused();
  await expect(page.getByTestId("import-summary")).toContainText("Ready to import5");
  await expect(page.getByTestId("import-changes")).toContainText(
    "Includes 5 example rows from the sample sheet.",
  );

  // A file with problems: the rows to fix download with what to fix first.
  await page.getByRole("button", { name: "Choose another file" }).click();
  await expect(page.getByLabel("Choose a CSV file")).toBeFocused();
  await page.getByLabel("Choose a CSV file").setInputFiles({
    name: "My guests.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Name,Email,Age\nAda Ready,ada@example.test,30\n,lost@example.test,\nBo Bad,nope,200\n",
    ),
  });
  await expect(page.getByTestId("import-summary")).toContainText("Need fixing2");
  const [fixes] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download rows to fix (2)" }).click(),
  ]);
  expect(fixes.suggestedFilename()).toBe("my-guests-to-fix.csv");
  const fixText = Buffer.concat(await (await fixes.createReadStream()).toArray())
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .split("\r\n");
  expect(fixText[0]).toBe("What to fix,Name,Email,Age");
  expect(fixText[1]).toBe("Full name: Add a name.,,lost@example.test,");
  expect(fixText[2]).toContain("Email: That email address doesn't look right.");
  expect(fixText[2]).toContain("Age or adult/child: Use adult, child or an age in years");
  expect(fixText[2]).toMatch(/,Bo Bad,nope,200$/);
  // Nothing was stored by checking the file.
  expect(await guestNames(wedding)).toEqual([]);
});

test("import every guest column: priority, ages, private notes", async ({ page }) => {
  const owner = await appUser("guest-import-all");
  const wedding = await createWedding(owner, { name: "Import all" });
  await page.setViewportSize({ width: 320, height: 800 });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests/import`);

  const csv = [
    "Name,Household,Age,Priority,Side,Email,Phone,Tags,Dietary/allergies,Accessibility needs,Private notes",
    'Rae Field,The Fields,34,Must invite,Both,rae@example.test,+1 555 010 4000,"Family; College",Vegan,Step-free seat,Sits near the door',
    "Kit Field,The Fields,6,would like,,,,,,,",
    "Lou Plain,,adult,,,,,,,,",
    "Max Bad,,,urgent,,,,,,,",
  ].join("\n");
  await page.getByLabel("Choose a CSV file").setInputFiles({
    name: "guests.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await expect(page.getByRole("heading", { name: /Match your columns/ })).toBeVisible();
  await expect(page.getByTestId("import-field-guide")).toContainText("Must invite");
  await expect(page.getByText("All 11 columns are matched.")).toBeVisible();
  await page.getByRole("button", { name: "Check or change" }).click();
  for (const [column, field] of [
    ["Name", "fullName"],
    ["Household", "household"],
    ["Age", "ageGroup"],
    ["Priority", "priority"],
    ["Side", "side"],
    ["Email", "email"],
    ["Phone", "phone"],
    ["Tags", "tags"],
    ["Dietary/allergies", "dietary"],
    ["Accessibility needs", "accessibility"],
    ["Private notes", "notes"],
  ] as const) {
    await expect(page.getByLabel(`Import “${column}” as`)).toHaveValue(field);
  }
  await expect(page.getByRole("button", { name: "Ready 3" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Need fixing 1" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Possible duplicates/ })).toHaveCount(0);
  await expect(page.getByText(/Priority: Must invite/)).toBeVisible();
  await expect(page.getByText(/Has private details/)).toBeVisible();
  await expect(
    page.getByText("Priority: Use Must invite, Would like or If there's room, or leave blank."),
  ).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({
    path: "test-results/screenshots/320/import-all-columns.png",
    fullPage: true,
  });

  await page.getByLabel(/I have these guests/).check();
  await page.getByRole("button", { name: "Import 3 guests" }).click();
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
  const stored = await withSuperuser(
    async (db) =>
      (
        await db.query(
          `select g.full_name, g.age_group, g.priority, g.email, g.tags, s.name as side,
                  d.dietary, d.accessibility, d.notes
             from public.guests g
             left join public.guest_sides s on s.id = g.side_id
             left join public.guest_private_details d on d.guest_id = g.id
            where g.wedding_id = $1 order by g.full_name`,
          [wedding],
        )
      ).rows,
  );
  expect(stored).toEqual([
    {
      full_name: "Kit Field",
      age_group: "child",
      priority: "want",
      email: null,
      tags: [],
      side: null,
      dietary: null,
      accessibility: null,
      notes: null,
    },
    {
      full_name: "Lou Plain",
      age_group: "adult",
      priority: null,
      email: null,
      tags: [],
      side: null,
      dietary: null,
      accessibility: null,
      notes: null,
    },
    {
      full_name: "Rae Field",
      age_group: "adult",
      priority: "must",
      email: "rae@example.test",
      tags: ["Family", "College"],
      side: "Both",
      dietary: "Vegan",
      accessibility: "Step-free seat",
      notes: "Sits near the door",
    },
  ]);
});

test("search and filters narrow the list on a phone", async ({ page }) => {
  const owner = await appUser("guest-filter");
  const wedding = await createWedding(owner, { name: "Filter" });
  await seedGuests(owner, wedding, [
    { name: "Ada Adult", age_group: "adult", tags: ["Family"] },
    { name: "Kit Child", age_group: "child", tags: ["Family"] },
    { name: "Bo Friend", age_group: "adult", tags: ["Friends"] },
  ]);
  await page.setViewportSize({ width: 320, height: 800 });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests`);
  await expect(page.getByText("Showing 3 guests.")).toBeVisible();
  await page.getByLabel("Search by name or email").fill("kit");
  await expect(page.getByText("Showing 1 guest that match.")).toBeVisible();
  await page.getByRole("link", { name: "Clear filters" }).first().click();
  await expect(page.getByText("Showing 3 guests.")).toBeVisible();
  await expect(page.getByLabel("Search by name or email")).toHaveValue("");
  await openFilters(page);
  await page.getByRole("search").getByLabel("Tag").selectOption("Family");
  await page.getByRole("search").getByLabel("Adult or child").selectOption("adult");
  await expect(page.getByText("Showing 1 guest that match.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ada Adult" })).toBeVisible();
});

test("viewer and outsider cannot see guests or export them", async ({ page, browser }) => {
  const owner = await appUser("guest-owner");
  const wedding = await createWedding(owner, { name: "Private" });
  await seedGuests(owner, wedding, [{ name: "Private Pat", dietary: "Secret allergy" }]);
  const viewer = await appUser("guest-viewer");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/guests`);
  await expect(page.getByText(/limited to the workspace owner and partner/)).toBeVisible();
  await expect(page.getByText("Private Pat")).toHaveCount(0);
  // No row commands, and no empty menu, without guest access.
  await expect(page.getByRole("button", { name: /More actions for/ })).toHaveCount(0);
  expect((await page.request.get(`/app/${wedding}/guests/export`)).status()).toBe(404);
  const imp = await page.goto(`/app/${wedding}/guests/import`);
  await expect(page.getByText(/limited to the workspace owner and partner/)).toBeVisible();
  expect(imp?.status()).toBe(200);
  await expect(page.getByLabel("Choose a CSV file")).toHaveCount(0);

  const ctx = await browser.newContext();
  const outsider = await appUser("guest-outsider");
  const op = await ctx.newPage();
  await signInViaUi(op, outsider);
  expect((await op.goto(`/app/${wedding}/guests`))?.status()).toBe(404);
  expect((await op.request.get(`/app/${wedding}/guests/export`)).status()).toBe(404);
  await ctx.close();
});

test("guest pages pass axe and reflow at 320px and 1280px", async ({ page }) => {
  const owner = await appUser("guest-a11y");
  const wedding = await createWedding(owner, { name: "A11y" });
  await seedGuests(owner, wedding, [
    {
      name: "A guest with a very long name that has to wrap neatly on a narrow phone screen",
      household: "A household name that is also fairly long to check wrapping",
      email: "long.address.for.testing@example.test",
      tags: ["Family", "College friends"],
      age_group: "adult",
    },
    { name: "Second Guest" },
  ]);
  const first = await withSuperuser(
    async (db) =>
      (
        await db.query(
          "select id from public.guests where wedding_id=$1 order by full_name limit 1",
          [wedding],
        )
      ).rows[0].id as string,
  );
  await signInViaUi(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [name, path] of [
      ["guests", `/app/${wedding}/guests`],
      ["guest-detail", `/app/${wedding}/guests/${first}`],
      ["guest-import", `/app/${wedding}/guests/import`],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if (name === "guest-import") {
        await page.getByLabel("Choose a CSV file").setInputFiles({
          name: "g.csv",
          mimeType: "text/csv",
          buffer: Buffer.from("Name,Email\nNew Person,new@example.test\nBad,nope\n"),
        });
        await expect(page.getByRole("heading", { name: /Check and import/ })).toBeVisible();
      }
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations.map((x) => `${name}@${width}: ${x.id}`)).toEqual([]);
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

test("removing an extra guest card keeps the other entry", async ({ page }) => {
  const owner = await appUser("guest-cards");
  const wedding = await createWedding(owner, { name: "Guests" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests`);
  await addNew(page, "Add a guest");
  await page.getByLabel(/^Name/).fill("Quinn Example");
  await page.getByRole("button", { name: "Add another guest" }).click();
  await page.getByRole("button", { name: "Remove guest 2" }).click();
  await expect(page.getByLabel(/^Name/)).toHaveValue("Quinn Example");
  await page.getByRole("button", { name: "Add guest" }).click();
  await expect(page.getByText("1 guest added.")).toBeVisible();
  expect(await guestNames(wedding)).toEqual(["Quinn Example"]);
});

test("filters apply as you type, with no apply button", async ({ page }) => {
  const owner = await appUser("guest-filter");
  const wedding = await createWedding(owner, { name: "Filter Guests" });
  await seedGuests(owner, wedding, [{ name: "Ada Adult" }, { name: "Kit Child" }]);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests`);
  await expect(page.getByRole("button", { name: "Apply filters" })).toHaveCount(0);
  await page.getByLabel("Search by name or email").fill("kit");
  await expect(page.getByText("Showing 1 guest that match.")).toBeVisible();
  await expect(page.getByLabel("Search by name or email")).toBeFocused();
  await page.getByLabel("Search by name or email").fill("");
  await expect(page.getByText("Showing 2 guests.")).toBeVisible();
});

test("each guest row has a three-dot menu: Edit guest, then Remove from wedding", async ({
  page,
}) => {
  const owner = await appUser("guest-menu");
  const wedding = await createWedding(owner, { name: "Menu Wedding" });
  await seedGuests(owner, wedding, [
    { name: "Ada Example", dietary: "Shellfish allergy" },
    { name: "Bo Example" },
  ]);
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 900 });
  await pinLayout(page, wedding, "list");
  await page.goto(`/app/${wedding}/guests`);
  await expect(page.getByTestId("guest-row")).toHaveCount(2);

  // Edit and Select first; Tags… (Events… too, once the wedding has events) opens Edit guest at that
  // section, and Priority… its own tray; removal set apart, last (ADR-077 amendment). No events here.
  const adaButton = page.getByRole("button", { name: "More actions for Ada Example" });
  await adaButton.click();
  const menu = page.getByRole("menu", { name: "Actions for Ada Example" });
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Edit guest",
    "Select",
    "Tags…",
    "Priority…",
    "Remove from wedding",
  ]);
  await expect(menu.getByRole("separator")).toHaveCount(2);
  await page.keyboard.press("Escape");

  // Edit slides the sheet out in place (no page change). Details start collapsed, with the guest's
  // private notes loaded inside; the household can be set and then cleared.
  const listUrl = page.url();
  await adaButton.click();
  await page.getByRole("menuitem", { name: "Edit guest" }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  const edit = page.getByRole("dialog", { name: "Edit guest" });
  await expect(edit).toBeVisible();
  expect(page.url()).toBe(listUrl);
  await expect(edit.getByLabel(/^Name/)).toHaveValue("Ada Example");
  const diet = edit.getByRole("textbox", { name: "Dietary needs or allergies" });
  await expect(diet).toBeHidden();
  await edit.getByText("Private details", { exact: true }).click();
  await expect(diet).toHaveValue(/Shellfish allergy/);
  await chooseHousehold(edit, "The Examples");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole("heading", { name: "The Examples" })).toBeVisible();
  expect(await householdOf(wedding, "Ada Example")).toBe("The Examples");
  // Private notes survive an edit that did not touch them, and clearing the household takes them out.
  await adaButton.click();
  await page.getByRole("menuitem", { name: "Edit guest" }).click();
  await expect(householdField(edit)).toContainText("The Examples");
  await chooseHousehold(edit, "");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole("heading", { name: "The Examples" })).toHaveCount(0);
  expect(await householdOf(wedding, "Ada Example")).toBeNull();
  expect(await dietaryOf(wedding, "Ada Example")).toBe("Shellfish allergy");

  // Removal asks first; Cancel changes nothing and puts focus back on the button.
  const boButton = page.getByRole("button", { name: "More actions for Bo Example" });
  await boButton.click();
  await page.getByRole("menuitem", { name: "Remove from wedding" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove Bo Example from the wedding?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(boButton).toBeFocused();
  expect(await guestNames(wedding)).toEqual(["Ada Example", "Bo Example"]);
  await expect(page.getByTestId("guest-row")).toHaveCount(2);

  // Confirming takes them off the list but keeps the record, restorable from Archived guests.
  await boButton.click();
  await page.getByRole("menuitem", { name: "Remove from wedding" }).click();
  await page.getByRole("button", { name: "Remove Bo Example" }).click();
  await expect(page.getByTestId("guest-row")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Bo Example" })).toHaveCount(0);
  const archived = await withSuperuser(async (db) =>
    (
      await db.query<{ archived_at: string | null }>(
        "select archived_at from public.guests where wedding_id=$1 and full_name='Bo Example'",
        [wedding],
      )
    ).rows.map((r) => r.archived_at !== null),
  );
  expect(archived).toEqual([true]);
  await page.goto(`/app/${wedding}/guests?view=archived`);
  await expect(page.getByRole("link", { name: "Bo Example" })).toBeVisible();
  // Archived guests are restored from their page, so their rows have no menu.
  await expect(page.getByRole("button", { name: /More actions for/ })).toHaveCount(0);
});

test("the desktop row menu works from the keyboard and never clicks through (RD-01C)", async ({
  page,
}) => {
  const owner = await appUser("guest-menu-keys");
  const wedding = await createWedding(owner, { name: "Menu Keys" });
  await seedGuests(owner, wedding, [{ name: "Ada Example" }, { name: "Bo Example" }]);
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/app/${wedding}/guests`);
  const listUrl = page.url();
  const adaButton = page.getByRole("button", { name: "More actions for Ada Example" });
  await expect(adaButton).toHaveAttribute("aria-haspopup", "menu");

  // Enter opens it on the first command; arrows, Home and End move; Escape closes onto the button.
  await adaButton.focus();
  await page.keyboard.press("Enter");
  await expect(adaButton).toHaveAttribute("aria-expanded", "true");
  const edit = page.getByRole("menuitem", { name: "Edit guest" });
  const select = page.getByRole("menuitem", { name: "Select", exact: true });
  const remove = page.getByRole("menuitem", { name: "Remove from wedding" });
  await expect(edit).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(select).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Tags…" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(remove).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(edit).toBeFocused();
  await page.keyboard.press("End");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Home");
  await expect(edit).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(adaButton).toHaveAttribute("aria-expanded", "false");
  await expect(adaButton).toBeFocused();

  // Space opens it too; Tab closes it and moves on from the button, never to the end of the page.
  await page.keyboard.press(" ");
  await expect(edit).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("menu")).toHaveCount(0);
  const after = await page.evaluate(() => {
    const el = document.activeElement;
    const button = [...document.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === "More actions for Ada Example",
    );
    return {
      onBody: el === document.body,
      follows: !!button && !!el && !!(button.compareDocumentPosition(el) & 4),
    };
  });
  expect(after).toEqual({ onBody: false, follows: true });

  // A click elsewhere only closes the menu: Bo's link underneath is not followed.
  const bo = await page.getByRole("link", { name: "Bo Example" }).boundingBox();
  if (!bo) throw new Error("Bo's link has no box");
  await adaButton.click();
  await expect(edit).toBeVisible();
  await page.mouse.click(bo.x + bo.width / 2, bo.y + bo.height / 2);
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect(page.url()).toBe(listUrl);
  await expect(adaButton).toBeFocused();

  // A command closes the menu before its tray opens; closing the tray returns to the button.
  await adaButton.click();
  await edit.click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Edit guest" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Edit guest" })).toBeHidden();
  await expect(adaButton).toBeFocused();
});

test("the last row's menu opens above it and stays on screen, in a list and a table (RD-01C)", async ({
  page,
}) => {
  const owner = await appUser("guest-menu-edge");
  const wedding = await createWedding(owner, { name: "Menu Edge" });
  const names = Array.from(
    { length: 14 },
    (_, i) => `Guest ${String(i + 1).padStart(2, "0")} Example`,
  );
  await seedGuests(
    owner,
    wedding,
    names.map((name) => ({ name })),
  );
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 720 });
  const last = names[names.length - 1] ?? "";
  for (const layout of ["list", "table"]) {
    await page.goto(`/app/${wedding}/guests?layout=${layout}`);
    const button = page.getByRole("button", { name: `More actions for ${last}` });
    await button.scrollIntoViewIfNeeded();
    // Put the row flush with the bottom edge of the screen: no room for the menu below it.
    await button.evaluate((el) => el.scrollIntoView({ block: "end" }));
    await button.click();
    const menu = page.getByRole("menu", { name: `Actions for ${last}` });
    await expect(menu).toBeVisible();
    const m = await menu.boundingBox();
    const b = await button.boundingBox();
    expect(m && b, layout).toBeTruthy();
    if (!m || !b) continue;
    expect(m.y, `${layout}: menu top on screen`).toBeGreaterThanOrEqual(0);
    expect(m.y + m.height, `${layout}: menu bottom on screen`).toBeLessThanOrEqual(720);
    expect(m.x + m.width, `${layout}: menu right edge on screen`).toBeLessThanOrEqual(1280);
    expect(b.y + b.height + m.height, `${layout}: no room below`).toBeGreaterThan(720);
    expect(m.y + m.height, `${layout}: flipped above the button`).toBeLessThanOrEqual(b.y);
    // Both commands can actually be clicked where they are drawn (nothing clips them).
    for (const name of ["Edit guest", "Remove from wedding"]) {
      const item = menu.getByRole("menuitem", { name });
      const box = await item.boundingBox();
      if (!box) throw new Error(`${layout}: ${name} has no box`);
      const hit = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.textContent ?? null,
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      );
      expect(hit, `${layout}: ${name} is on top`).toBe(name);
    }
    await page.screenshot({
      path: `test-results/screenshots/1280/guest-row-menu-last-${layout}.png`,
    });
    await page.keyboard.press("Escape");
  }
});

test("on a phone the row menu is a sheet titled with the guest (RD-01C)", async ({ page }) => {
  const owner = await appUser("guest-menu-sheet");
  const wedding = await createWedding(owner, { name: "Menu Sheet" });
  await pinLayout(page, wedding, "list");
  const long = "Alexandra Bartholomew-Castellanos de la Fuente y Montgomery-Whitfield";
  await seedGuests(owner, wedding, [
    { name: long },
    { name: "Bo Example" },
    { name: "Cy Example" },
  ]);
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`/app/${wedding}/guests`);
  const listUrl = page.url();

  // The name link and reply status stay on the row beside the button.
  const longButton = page.getByRole("button", { name: `More actions for ${long}` });
  await expect(longButton).toHaveAttribute("aria-haspopup", "dialog");
  const box = await longButton.boundingBox();
  expect(box && box.width >= 44 && box.height >= 44).toBe(true);
  await expect(page.getByRole("link", { name: long })).toBeVisible();

  // The sheet is a modal dialog titled with the record; focus starts on the first command and
  // stays inside.
  await longButton.click();
  const sheet = page.getByRole("dialog", { name: long });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("heading", { name: long })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Edit guest" })).toBeFocused();
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press("Tab");
    // Native modal dialog: Tab stays in the sheet or passes to the browser, never the page behind.
    const inPage = await sheet.evaluate(
      (d) =>
        document.activeElement !== document.body && !d.contains(document.activeElement ?? null),
    );
    expect(inPage).toBe(false);
  }
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((x) => x.id)).toEqual([]);
  await page.screenshot({ path: "test-results/screenshots/320/guest-row-sheet.png" });

  // Close, Escape and a tap on the backdrop each close it without touching the page behind.
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
  await expect(longButton).toBeFocused();
  await longButton.click();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(longButton).toBeFocused();
  await longButton.click();
  await expect(sheet).toBeVisible();
  await page.mouse.click(160, 40); // above the sheet, over the page
  await expect(sheet).toBeHidden();
  expect(page.url()).toBe(listUrl);

  // A command closes the sheet before opening its tray.
  const boButton = page.getByRole("button", { name: "More actions for Bo Example" });
  await boButton.click();
  await page
    .getByRole("dialog", { name: "Bo Example" })
    .getByRole("button", { name: "Remove from wedding" })
    .click();
  await expect(page.getByRole("dialog", { name: "Bo Example" })).toBeHidden();
  const confirm = page.getByRole("dialog", { name: "Remove Bo Example from the wedding?" });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByTestId("removal-preview")).toContainText(
    "Bo Example’s record and reply history are kept",
  );

  // After a confirmed removal, focus lands on the nearest surviving row, not the top of the page.
  await confirm.getByRole("button", { name: "Remove Bo Example" }).click();
  await expect(page.getByRole("link", { name: "Bo Example" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Cy Example" })).toBeFocused();
  await expect(page.getByText(/no longer count in your guest list/)).toBeVisible();
});

test("the row menu passes axe and fits at 320, 390 and 1280 with the menu open", async ({
  page,
}) => {
  const owner = await appUser("guest-menu-a11y");
  const wedding = await createWedding(owner, { name: "Menu A11y" });
  await seedGuests(owner, wedding, [
    { name: "Ada Example", email: "ada.with.a.very.long.address@example.test" },
    { name: "A Guest With An Extremely Long Name That Should Wrap Without Pushing The Menu" },
  ]);
  await signInViaUi(page, owner);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${wedding}/guests`);
    await page.getByRole("button", { name: "More actions for Ada Example" }).click();
    // A bottom sheet on phones, an anchored menu on wider screens.
    await expect(
      width < 640
        ? page.getByRole("dialog", { name: "Ada Example" })
        : page.getByRole("menu", { name: "Actions for Ada Example" }),
    ).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((x) => `guest-menu@${width}: ${x.id}`)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `guest-menu@${width} overflow`).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: `test-results/screenshots/${width}/guest-row-menu.png`,
      fullPage: true,
    });
  }
});

test("household information saves separately in add and edit guest trays", async ({ page }) => {
  const owner = await appUser("household-trays");
  const wedding = await createWedding(owner, { name: "Households" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests`);
  await addNew(page, "Add a guest");
  let tray = page.getByRole("dialog", { name: "Add a guest" });
  await tray.getByLabel(/^Name/).fill("Alex Example");
  await chooseHousehold(tray, "Examples");
  await tray.getByRole("button", { name: "Add household information" }).click();
  await expect(tray.getByLabel("Household name")).toBeFocused();
  await tray.getByLabel("Mailing address").fill("123 Example Lane");
  // The household editor's own Cancel, not the sheet's.
  await tray
    .locator("[data-household-editor]")
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(tray.getByLabel(/^Name/)).toHaveValue("Alex Example");
  await tray.getByRole("button", { name: "Add household information" }).click();
  await expect(tray.getByLabel("Mailing address")).toHaveValue("");
  await tray.getByLabel("Mailing address").fill("123 Example Lane");
  await tray.getByRole("button", { name: "Save household", exact: true }).click();
  await expect(tray.getByText("Household saved.")).toBeVisible();
  await expect(tray.getByRole("button", { name: "Edit household", exact: true })).toBeFocused();
  expect(await guestNames(wedding)).toEqual([]);
  await expect(tray.getByLabel(/^Name/)).toHaveValue("Alex Example");
  await tray.getByRole("button", { name: "Add guest", exact: true }).click();
  await expect(tray.getByText("1 guest added.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Alex Example", exact: true }).click();
  await page.getByRole("button", { name: "Edit guest", exact: true }).click();
  tray = page.getByRole("dialog", { name: "Edit guest" });
  await tray.getByText("Contact and age", { exact: true }).click();
  await tray.getByLabel("Phone").fill("555 010 2000");
  await tray.getByRole("button", { name: "Edit household", exact: true }).click();
  await expect(tray.getByLabel("Mailing address")).toHaveValue("123 Example Lane");
  // The guest is not saved while household information is open; the picker says why.
  await tray.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(tray).toBeVisible();
  await expect(tray.getByLabel("Mailing address")).toBeVisible();
  await expect(tray.getByText(/Save or cancel the household information first/)).toBeVisible();
  await expect(tray.getByRole("button", { name: "Save household", exact: true })).toBeFocused();
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(tray.getByLabel("Mailing address")).toBeVisible();
    await householdField(tray).scrollIntoViewIfNeeded();
    // The household search keeps the full width; Edit household sits under it, left aligned.
    const action = await tray
      .getByRole("button", { name: "Edit household", exact: true })
      .boundingBox();
    const input = await householdField(tray).boundingBox();
    expect(action).not.toBeNull();
    expect(input).not.toBeNull();
    if (action && input) {
      expect(action.y).toBeGreaterThanOrEqual(input.y + input.height);
      expect(Math.abs(action.x - input.x)).toBeLessThan(1);
      expect(action.height).toBeGreaterThanOrEqual(44);
    }
    const fits = await tray.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth);
    expect(fits).toBe(true);
    await tray.screenshot({ path: `/tmp/wedgood-household-${width}.png` });
  }
  await tray.getByLabel("Household name").fill("");
  await tray.getByRole("button", { name: "Save household", exact: true }).click();
  await expect(tray.getByText("Add a household name.", { exact: true })).toBeVisible();
  await tray.getByLabel("Household name").fill("Renamed Examples");
  await tray.getByRole("button", { name: "Save household", exact: true }).click();
  await expect(tray.getByText("Household saved.")).toBeVisible();
  await expect(householdField(tray)).toContainText("Renamed Examples");
  await expect(tray.getByLabel("Phone")).toHaveValue("555 010 2000");
  await tray.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(tray).toBeHidden();
  await page.reload();
  await expect(page.getByText("Renamed Examples", { exact: true }).first()).toBeVisible();
});

// RD-01D: the reusable collection toolbar, first on Guests.

async function toolbarWedding(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: "Toolbar" });
  await seedGuests(owner, wedding, [
    { name: "Ada Adult", age_group: "adult", tags: ["Family"] },
    { name: "Kit Child", age_group: "child", tags: ["Family"] },
    { name: "Bo Friend", age_group: "adult", tags: ["Friends"] },
  ]);
  const event = await owner.client.rpc("create_event", {
    p_wedding: wedding,
    p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12" },
  });
  if (event.error) throw new Error(event.error.message);
  return { owner, wedding, reception: event.data as string };
}

const viewSummary = (page: Page) => page.getByTestId("view-menu").locator("summary");
const viewChoices = (page: Page) => page.getByRole("navigation", { name: "Guest list view" });
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key);

test("RD-01D: View, spacing, sort, scope and filters keep each other through back and refresh", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { owner, wedding, reception } = await toolbarWedding("toolbar-keep");
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, owner);
  await pinLayout(page, wedding, "list");
  await page.goto(`/app/${wedding}/guests`);

  // One View control showing the current layout; its choices hide until asked for.
  await expect(viewSummary(page)).toHaveText(/View:?\s*List/);
  await expect(page.getByRole("link", { name: "Table", exact: true })).toBeHidden();
  await openView(page);
  await expect(viewChoices(page).getByRole("link")).toHaveText([
    "Table",
    "List",
    "Grid",
    "Comfortable",
    "Compact",
  ]);
  await expect(viewChoices(page).getByRole("link", { name: "List" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(viewChoices(page).getByRole("link", { name: "Comfortable" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  for (const link of await viewChoices(page).getByRole("link").all()) {
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }

  // Escape closes and returns focus; an outside tap closes without acting.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("view-menu")).toHaveJSProperty("open", false);
  await expect(viewSummary(page)).toBeFocused();
  await openView(page);
  await page.getByRole("heading", { name: "Guest list", level: 1 }).click();
  await expect(page.getByTestId("view-menu")).toHaveJSProperty("open", false);

  // Compact trims padding for this visit only; targets keep their size.
  const row = page.getByTestId("guest-row").first();
  const comfortable = (await row.boundingBox())!.height;
  await openView(page);
  await viewChoices(page).getByRole("link", { name: "Compact" }).click();
  await expect(page).toHaveURL(/spacing=compact/);
  await expect(page.getByTestId("guest-collection")).toHaveAttribute("data-spacing", "compact");
  await expect(page.getByTestId("view-menu")).toHaveJSProperty("open", false);
  expect((await row.boundingBox())!.height).toBeLessThan(comfortable);
  const trigger = page.getByRole("button", { name: "More actions for Ada Adult" });
  expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // Event scope stays in view beside the search and is kept by everything else.
  await page.getByLabel("Show replies for").selectOption({ label: "Reception" });
  await page.waitForURL((u) => u.searchParams.get("event") === reception);
  expect(param(page, "spacing")).toBe("compact");

  await openView(page);
  await viewChoices(page).getByRole("link", { name: "Table", exact: true }).click();
  await expect(page).toHaveURL(/layout=table/);
  await expect(viewSummary(page)).toHaveText(/View:?\s*Table/);
  // Spacing belongs to the List, so the table offers none.
  await openView(page);
  await expect(viewChoices(page).getByRole("link", { name: "Compact" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const table = page.getByRole("table", { name: "Your guests" });
  await table.getByRole("link", { name: "Guest" }).click();
  await expect(page).toHaveURL(/sort=title&dir=asc/);
  await table.getByRole("link", { name: "Guest" }).click();
  await expect(page).toHaveURL(/sort=title&dir=desc/);
  await expect(table.getByRole("rowheader")).toHaveText(["Kit Child", "Bo Friend", "Ada Adult"]);

  // Filters keep layout, sort, scope and spacing, and show as removable criteria.
  await openFilters(page);
  await page.getByRole("search").getByLabel("Tag").selectOption("Family");
  await expect(page.getByText("Showing 2 guests that match.")).toBeVisible();
  for (const [k, v] of Object.entries({
    layout: "table",
    sort: "title",
    dir: "desc",
    event: reception,
    spacing: "compact",
    tag: "Family",
  })) {
    expect(param(page, k), k).toBe(v);
  }
  await expect(table.getByRole("rowheader")).toHaveText(["Kit Child", "Ada Adult"]);
  await expect(
    page.getByRole("search").getByRole("button", { name: /^Filters\W+1 on/ }),
  ).toBeVisible();

  // No matches is not "no guests": it names what is applied and offers Clear filters.
  await page.getByLabel("Search by name or email").fill("zzz");
  const empty = page.getByTestId("guest-empty");
  await expect(empty).toHaveAttribute("data-empty", "no-matches");
  await expect(empty).toContainText("No guests match.");
  await expect(empty).toContainText("Applied: “zzz” · Tag: Family");
  await expect(page.getByText("No guests yet")).toHaveCount(0);
  await empty.getByRole("link", { name: "Clear filters" }).click();
  await expect(page.getByText("Showing 3 guests.")).toBeVisible();
  expect(param(page, "q")).toBeNull();
  expect(param(page, "tag")).toBeNull();
  for (const [k, v] of Object.entries({ layout: "table", sort: "title", event: reception })) {
    expect(param(page, k), k).toBe(v);
  }
  await expect(page.getByLabel("Show replies for")).toHaveValue(reception);
  await expect(page.getByLabel("Search by name or email")).toHaveValue("");

  // A single criterion comes off on its own.
  await openFilters(page);
  await page.getByRole("search").getByLabel("Adult or child").selectOption("child");
  await page.getByLabel("Search by name or email").fill("kit");
  await expect(page).toHaveURL(/q=kit/);
  await expect(page.getByText("Showing 1 guest that match.")).toBeVisible();
  await page.getByRole("link", { name: "Remove Children" }).click();
  await expect(page).not.toHaveURL(/age=/);
  expect(param(page, "q")).toBe("kit");
  expect(param(page, "sort")).toBe("title");

  // Refresh keeps it all; Back undoes a View change.
  await page.reload();
  await expect(table.getByRole("rowheader")).toHaveText(["Kit Child"]);
  await expect(page.getByLabel("Search by name or email")).toHaveValue("kit");
  await expect(page.getByLabel("Show replies for")).toHaveValue(reception);
  await openView(page);
  await viewChoices(page).getByRole("link", { name: "Grid", exact: true }).click();
  await expect(page.getByTestId("guest-collection")).toHaveAttribute("data-view", "grid");
  await page.goBack();
  await expect(page).toHaveURL(/layout=table/);
  await expect(page.getByTestId("guest-collection")).toHaveAttribute("data-view", "table");
  expect(param(page, "q")).toBe("kit");
});

test("RD-01D: the toolbar wraps at 320px with every control reachable and the View panel on screen", async ({
  page,
}) => {
  const { owner, wedding } = await toolbarWedding("toolbar-phone");
  await page.setViewportSize({ width: 320, height: 800 });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests`);
  const search = page.getByRole("search", { name: "Filter guests" });
  const controls = [
    search.getByLabel("Search by name or email"),
    search.getByLabel("Show replies for"),
    search.getByRole("button", { name: /^Filters/ }),
    viewSummary(page),
  ];
  for (const control of controls) {
    await control.scrollIntoViewIfNeeded();
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(box.height).toBeGreaterThanOrEqual(44);
    // Nothing (Quick add, the bottom bar) sits over the centre of the control.
    const hit = await control.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top !== null && (el === top || el.contains(top) || top.contains(el));
    });
    expect(hit).toBe(true);
  }
  await openView(page);
  const panel = viewChoices(page);
  const box = (await panel.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);
  // Opening brings the whole panel above the bottom bar: its last choice is on top where it shows.
  const compact = panel.getByRole("link", { name: "Compact" });
  await expect
    .poll(() =>
      compact.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return top !== null && el.contains(top);
      }),
    )
    .toBe(true);
  await page.screenshot({ path: "test-results/screenshots/rd01d-guests-320-view.png" });
  await compact.click();
  await expect(page).toHaveURL(/spacing=compact/);
  await page.screenshot({ path: "test-results/screenshots/rd01d-guests-320.png", fullPage: true });
});

test("RD-01D: no guests, everyone archived, no archived guests and no matches read differently", async ({
  page,
}) => {
  const owner = await appUser("toolbar-empty");
  const wedding = await createWedding(owner, { name: "Empty" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests`);
  const empty = page.getByTestId("guest-empty");
  await expect(empty).toHaveAttribute("data-empty", "none");
  await expect(empty).toContainText("No guests yet");
  await expect(empty.getByRole("link", { name: "Import a spreadsheet" })).toBeVisible();
  await expect(page.getByTestId("view-menu")).toHaveCount(0);
  await expect(page.getByRole("search")).toHaveCount(0);

  await seedGuests(owner, wedding, [{ name: "Ada Adult" }, { name: "Bo Friend" }]);
  await page.goto(`/app/${wedding}/guests?view=archived`);
  await expect(empty).toHaveAttribute("data-empty", "none");
  await expect(empty).toContainText("No archived guests");
  await expect(empty).not.toContainText("match");

  await withSuperuser((db) =>
    db.query("update public.guests set archived_at = now() where wedding_id = $1", [wedding]),
  );
  await page.goto(`/app/${wedding}/guests?layout=table`);
  await expect(empty).toContainText("No guests on the list");
  await expect(empty).not.toContainText("match");
  await page.getByRole("link", { name: "View 2 archived guests" }).click();
  await expect(page.getByTestId("guest-row")).toHaveCount(2);

  await page.getByLabel("Search by name or email").fill("zzz");
  await expect(empty).toHaveAttribute("data-empty", "no-matches");
  await expect(empty).toContainText("No archived guests match.");
  await empty.getByRole("link", { name: "Clear filters" }).click();
  await expect(page.getByTestId("guest-row")).toHaveCount(2);
  expect(param(page, "view")).toBe("archived");
});

test("RD-01D: View and Filters work without scripts", async ({ page, browser }) => {
  const { owner, wedding } = await toolbarWedding("toolbar-noscript");
  await signInViaUi(page, owner);
  const context = await browser.newContext({
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
    viewport: { width: 390, height: 900 },
  });
  const plain = await context.newPage();
  await plain.goto(`/app/${wedding}/guests?layout=table&sort=title&dir=desc`);
  await expect(plain.getByRole("table", { name: "Your guests" })).toBeVisible();
  // A native disclosure: it opens without JavaScript, and its choices are plain links.
  await plain.getByTestId("view-menu").locator("summary").click();
  await plain
    .getByRole("navigation", { name: "Guest list view" })
    .getByRole("link", { name: "List" })
    .click();
  await expect(plain).toHaveURL(/layout=list/);
  expect(new URL(plain.url()).searchParams.get("sort")).toBe("title");
  // Applied criteria are plain links too: removing one, then clearing, keeps the view and sort.
  // (The Filters panel's own fallback is a <noscript> style and Apply button, which Playwright's
  // scripts-off mode still parses as text, so the GET form is checked through its address here.)
  await plain.goto(`/app/${wedding}/guests?layout=list&sort=title&dir=desc&tag=Family&age=adult`);
  await expect(plain.getByTestId("guest-row")).toHaveCount(1);
  await plain.getByRole("link", { name: "Remove Adults" }).click();
  await expect(plain.getByTestId("guest-row")).toHaveCount(2);
  let url = new URL(plain.url());
  expect(url.searchParams.get("age")).toBeNull();
  expect(url.searchParams.get("tag")).toBe("Family");
  expect(url.searchParams.get("layout")).toBe("list");
  await plain.getByRole("link", { name: "Clear filters" }).first().click();
  await expect(plain.getByTestId("guest-row")).toHaveCount(3);
  url = new URL(plain.url());
  expect(url.searchParams.get("tag")).toBeNull();
  expect(url.searchParams.get("sort")).toBe("title");
  expect(url.searchParams.get("layout")).toBe("list");
  await context.close();
});

// RD-01E: one short edit (Edit guest) exercising the tray, error focus, toast and impact preview.

async function guestRow(wedding: string, name: string) {
  return withSuperuser(
    async (db) =>
      (
        await db.query<{ version: number; phone: string | null; email: string | null }>(
          "select version, phone, email from public.guests where wedding_id=$1 and full_name=$2",
          [wedding, name],
        )
      ).rows[0],
  );
}

async function editWedding(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: "Short edits" });
  await seedGuests(owner, wedding, [
    {
      name: "Ada Example",
      email: "ada@example.test",
      household: "The Examples",
      dietary: "Shellfish allergy",
    },
    { name: "Bo Example", household: "The Examples" },
  ]);
  return { owner, wedding };
}

async function openEdit(page: Page, name: string) {
  await page.getByRole("button", { name: `More actions for ${name}` }).click();
  await page
    .getByRole("menuitem", { name: "Edit guest" })
    .or(page.getByRole("dialog", { name }).getByRole("button", { name: "Edit guest" }))
    .click();
  const tray = page.getByRole("dialog", { name: "Edit guest" });
  await expect(tray.getByLabel(/^Name/)).toHaveValue(name);
  return tray;
}

test("RD-01E: Edit guest closes when untouched, asks before discarding, keeps the draft and saves once", async ({
  page,
}) => {
  const { owner, wedding } = await editWedding("rd01e-edit");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${wedding}/guests`);
  const trigger = page.getByRole("button", { name: "More actions for Ada Example" });

  // Required first, optional sections collapsed to their current value; Save and Cancel at the foot.
  let tray = await openEdit(page, "Ada Example");
  await expect(tray.getByText("Ada Example", { exact: true })).toBeVisible(); // record context
  const order = await Promise.all(
    [
      tray.getByLabel(/^Name/),
      householdField(tray),
      tray.getByText("Contact and age", { exact: true }),
      tray.getByText("Private details", { exact: true }),
      tray.getByRole("button", { name: "Save changes" }),
    ].map(async (l) => (await l.boundingBox())?.y ?? -1),
  );
  expect(order).toEqual([...order].sort((a, b) => a - b));
  await expect(tray.getByLabel("Email")).toBeHidden();
  await expect(tray.locator("summary", { hasText: "Contact and age" })).toContainText(
    "ada@example.test",
  );
  await expect(tray.locator("summary", { hasText: "Private details" })).toContainText(
    "Noted: dietary needs",
  );
  await expect(tray.getByRole("textbox", { name: "Dietary needs or allergies" })).toBeHidden();

  // Pristine: Escape closes at once and focus returns to the row's menu button.
  await page.keyboard.press("Escape");
  await expect(tray).toBeHidden();
  await expect(trigger).toBeFocused();

  // Dirty: Close, Escape, a tap outside and Cancel each ask first, in the tray (no second dialog).
  tray = await openEdit(page, "Ada Example");
  await tray.getByText("Contact and age", { exact: true }).click();
  await tray.getByLabel("Phone").fill("555 010 7777");
  await expect(tray.locator("summary", { hasText: "Contact and age" })).toContainText(
    "555 010 7777",
  );
  const prompt = tray.getByRole("group", { name: "Discard your changes?" });
  await tray.getByRole("button", { name: "Close" }).click();
  await expect(prompt).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(prompt.getByRole("button", { name: "Keep editing" })).toBeFocused();
  await page.keyboard.press("Escape"); // Escape while asking keeps editing
  await expect(prompt).toBeHidden();
  await expect(tray).toBeVisible();
  await expect(tray.getByLabel("Phone")).toHaveValue("555 010 7777");
  await page.keyboard.press("Escape");
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: "Keep editing" }).click();
  await expect(prompt).toBeHidden();
  await page.mouse.click(200, 400); // the dimmed page beside the panel
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: "Keep editing" }).click();
  await tray.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: "Discard changes" }).click();
  await expect(tray).toBeHidden();
  await expect(trigger).toBeFocused();
  expect((await guestRow(wedding, "Ada Example"))?.phone).toBeNull();

  // Invalid field inside a collapsed section: the section opens, focus lands on it, nothing typed is lost.
  tray = await openEdit(page, "Ada Example");
  await tray.getByLabel(/^Name/).fill("Ada Renamed");
  await tray.getByText("Contact and age", { exact: true }).click();
  await tray.getByLabel("Email").fill("not-an-email");
  await tray.getByLabel("Phone").fill("555 010 2000");
  await tray.getByText("Contact and age", { exact: true }).click(); // collapse it again
  await expect(tray.getByLabel("Email")).toBeHidden();
  await tray.getByRole("button", { name: "Save changes" }).click();
  await expect(tray.getByRole("alert")).toHaveText("Not saved. Check Email.");
  await expect(tray.getByLabel("Email")).toBeFocused();
  await expect(tray.getByLabel("Email")).toHaveValue("not-an-email");
  await expect(tray.getByText("That email address doesn't look right.")).toBeVisible();
  await expect(tray.locator("summary", { hasText: "Contact and age" })).toContainText(
    "Needs attention",
  );
  await expect(tray.getByLabel(/^Name/)).toHaveValue("Ada Renamed");
  await expect(tray.getByLabel("Phone")).toHaveValue("555 010 2000");
  expect(await guestNames(wedding)).toEqual(["Ada Example", "Bo Example"]);

  // A household change is described before saving.
  await chooseHousehold(tray, "The Smiths");
  const impact = tray.getByTestId("guest-edit-impact");
  await expect(impact).toContainText("Ada Renamed leaves The Examples.");
  await expect(impact).toContainText(
    "Creates a new household, The Smiths, with Ada Renamed in it.",
  );
  await chooseHousehold(tray, "The Examples");
  await expect(impact).toHaveCount(0);

  // The server cannot be reached: the draft stays and the failure is said once.
  await tray.getByLabel("Email").fill("ada.renamed@example.test");
  const abort = (route: Route) =>
    route.request().method() === "POST" && route.request().headers()["next-action"]
      ? route.abort("internetdisconnected")
      : route.fallback();
  await page.route("**/*", abort);
  await tray.getByRole("button", { name: "Save changes" }).click();
  await expect(tray.getByRole("alert")).toHaveText(
    "We couldn't reach the server, so nothing was saved. Your changes are still here. Try again.",
  );
  await expect(tray.getByRole("alert")).toHaveCount(1);
  await page.unroute("**/*", abort);
  await expect(tray.getByLabel(/^Name/)).toHaveValue("Ada Renamed");
  await expect(tray.getByLabel("Email")).toHaveValue("ada.renamed@example.test");
  await expect(tray.getByLabel("Phone")).toHaveValue("555 010 2000");
  await expect(tray.getByRole("button", { name: "Save changes" })).toBeFocused();

  // Someone else changed the guest meanwhile: refused by version, draft kept.
  await withSuperuser((db) =>
    db.query(
      "update public.guests set version = version + 1 where wedding_id=$1 and full_name='Ada Example'",
      [wedding],
    ),
  );
  await tray.getByRole("button", { name: "Save changes" }).click();
  await expect(tray.getByRole("alert")).toHaveText(
    "This guest or household changed or is no longer available. Reload to see the latest.",
  );
  await expect(tray.getByLabel("Email")).toHaveValue("ada.renamed@example.test");
  expect(await guestNames(wedding)).toEqual(["Ada Example", "Bo Example"]);
  await page.keyboard.press("Escape");
  await prompt.getByRole("button", { name: "Discard changes" }).click();
  await expect(tray).toBeHidden();

  // Success: a double click sends one save, the tray closes and the result is said once.
  tray = await openEdit(page, "Ada Example");
  const before = await guestRow(wedding, "Ada Example");
  await tray.getByText("Contact and age", { exact: true }).click();
  await tray.getByLabel("Phone").fill("555 010 3000");
  let saves = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"]) saves += 1;
  });
  await tray.getByRole("button", { name: "Save changes" }).dblclick();
  await expect(tray).toBeHidden();
  await expect(page.getByText("Saved changes to Ada Example.")).toHaveCount(1);
  await expect(page.getByText(/Not saved|couldn't reach|changed or is no longer/)).toHaveCount(0);
  const after = await guestRow(wedding, "Ada Example");
  expect(after?.phone).toBe("555 010 3000");
  expect(after?.version).toBe((before?.version ?? 0) + 1);
  expect(saves).toBe(1);
});

test("RD-01E: on a phone Save and the discard choice stay on screen above the keyboard", async ({
  page,
}) => {
  const { owner, wedding } = await editWedding("rd01e-phone");
  // A stand-in for the on-screen keyboard: the visual viewport shrinks by window.__keyboard px.
  await page.addInitScript(() => {
    const target = new EventTarget();
    const w = window as unknown as { __keyboard: number; __vv: EventTarget };
    w.__keyboard = 0;
    w.__vv = target;
    Object.defineProperties(target, {
      height: { get: () => window.innerHeight - w.__keyboard },
      width: { get: () => window.innerWidth },
      offsetTop: { get: () => 0 },
      offsetLeft: { get: () => 0 },
      pageTop: { get: () => window.scrollY },
      pageLeft: { get: () => window.scrollX },
      scale: { get: () => 1 },
    });
    Object.defineProperty(window, "visualViewport", { get: () => target });
  });
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 320, height: 640 });
  await pinLayout(page, wedding, "list");
  await page.goto(`/app/${wedding}/guests`);

  const tray = await openEdit(page, "Ada Example");
  const save = tray.getByRole("button", { name: "Save changes" });
  const hits = (loc: Locator) =>
    loc.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return Boolean(hit && el.contains(hit));
    });

  // A problem in a collapsed section, saved straight after typing a new household: the section
  // opens and focus lands on the field, on screen. (The household preview used to appear after
  // focus had moved and push the field below the screen.)
  const email = tray.getByLabel("Email");
  await tray.getByText("Contact and age", { exact: true }).click();
  await email.fill("not-an-email");
  await tray.getByText("Contact and age", { exact: true }).click();
  await chooseHousehold(tray, "The Smiths");
  await save.click();
  await expect(tray.getByRole("alert")).toHaveText("Not saved. Check Email.");
  await expect(tray.getByTestId("guest-edit-impact")).toBeVisible();
  await page.waitForTimeout(700); // past the preview's settle time
  await expect(email).toBeFocused();
  expect(await hits(email)).toBe(true);
  await email.fill("ada@example.test");
  await chooseHousehold(tray, "The Examples");
  await tray.getByText("Private details", { exact: true }).click();

  // Tabbing onto a field that starts under the sticky footer brings it out from under it.
  const phone = tray.getByLabel("Phone");
  await email.evaluate((el: HTMLElement) => el.focus({ preventScroll: true }));
  const footerTop = (await save.boundingBox())?.y ?? 0;
  const phoneTop = (await phone.boundingBox())?.y ?? 0;
  await tray.evaluate((d, by) => (d.scrollTop += by), phoneTop - footerTop + 8);
  expect(await hits(phone)).toBe(false);
  await page.keyboard.press("Tab");
  await expect(phone).toBeFocused();
  expect(await hits(phone)).toBe(true);

  // Fields scroll; Save stays in view at the foot of the sheet.
  const notes = tray.getByRole("textbox", { name: "Private notes" });
  await notes.click();
  await notes.pressSequentially("Arrives late");
  let box = await save.boundingBox();
  expect(box && box.y + box.height).toBeLessThanOrEqual(640);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(await hits(save)).toBe(true);

  // Keyboard up (300px): the sheet rises above it and Save is still tappable.
  await page.evaluate(() => {
    const w = window as unknown as { __keyboard: number; __vv: EventTarget };
    w.__keyboard = 300;
    w.__vv.dispatchEvent(new Event("resize"));
  });
  await expect(async () => {
    const sheet = await tray.boundingBox();
    expect(sheet && sheet.y + sheet.height).toBeLessThanOrEqual(341);
    box = await save.boundingBox();
    expect(box && box.y + box.height).toBeLessThanOrEqual(340);
    expect(box && box.y).toBeGreaterThanOrEqual(0);
  }).toPass();
  expect(await hits(save)).toBe(true);
  expect(await tray.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);

  // Cancel with a draft: both choices on screen above the keyboard, 44px or more.
  await tray.getByRole("button", { name: "Cancel", exact: true }).click();
  const prompt = tray.getByRole("group", { name: "Discard your changes?" });
  for (const name of ["Keep editing", "Discard changes"]) {
    const button = prompt.getByRole("button", { name });
    const b = await button.boundingBox();
    expect(b && b.y + b.height).toBeLessThanOrEqual(340);
    expect(b?.height).toBeGreaterThanOrEqual(44);
    expect(await hits(button)).toBe(true);
  }
  const axe = await new AxeBuilder({ page }).include("dialog[open]").analyze();
  expect(axe.violations).toEqual([]);
  await prompt.getByRole("button", { name: "Keep editing" }).click();
  // Focus goes back to where it was when the question was asked.
  await expect(tray.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await expect(notes).toHaveValue(/Arrives late/);

  // Keyboard down: the sheet returns to the bottom edge; saving works and is said once.
  await page.evaluate(() => {
    const w = window as unknown as { __keyboard: number; __vv: EventTarget };
    w.__keyboard = 0;
    w.__vv.dispatchEvent(new Event("resize"));
  });
  await expect(async () => {
    const sheet = await tray.boundingBox();
    expect(Math.round((sheet?.y ?? 0) + (sheet?.height ?? 0))).toBe(640);
  }).toPass();
  await save.click();
  await expect(tray).toBeHidden();
  await expect(page.getByText("Saved changes to Ada Example.")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 320)).toBe(true);
});
