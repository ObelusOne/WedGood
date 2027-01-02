import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// INTAKE-6 (ADR-082): reading in the app, on the fixture provider (recorded answers for the
// committed samples; nothing is sent anywhere). Real app, real local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp)
  throw new Error("CI must provide the local Supabase stack for intake specs");
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const SHOTS = process.env.E2E_SHOTS_DIR;
const CONTENT = join(process.cwd(), "tests", "fixtures", "intake", "content");
const READER_SAMPLES = join(process.cwd(), "tests", "fixtures", "intake");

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

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

async function setup(on: boolean) {
  const owner = await appUser("reading-e2e");
  const wedding = await createWedding(owner, { date: "2027-09-11", guests: 120 });
  if (on) {
    const r = await owner.client.rpc("set_reading_enabled", {
      p_wedding: wedding,
      p_enabled: true,
    });
    if (r.error) throw new Error(r.error.message);
  }
  return { owner, wedding };
}

/** Adds sample files through "Add from a file or message", as a couple would. */
async function upload(
  page: Page,
  wedding: string,
  files: { dir?: string; name: string; type: string }[],
) {
  await page.goto(`/app/${wedding}/discover/to-check?addFromFile=1`);
  const tray = page.getByRole("dialog", { name: "Add from a file or message" });
  await tray.getByLabel("Choose files").setInputFiles(
    files.map((f) => ({
      name: f.name,
      mimeType: f.type,
      buffer: readFileSync(join(f.dir ?? CONTENT, f.name)),
    })),
  );
  await tray.getByRole("button", { name: "Add to To check" }).click();
  await expect(tray).toBeHidden();
}

async function itemId(wedding: string, title: string): Promise<string> {
  return withSuperuser(async (db) => {
    const r = await db.query(
      "select i.id from public.intake_items i join public.documents d on d.id = i.document_id where i.wedding_id=$1 and d.title=$2",
      [wedding, title],
    );
    return r.rows[0].id as string;
  });
}

/** Waits until the item's latest reading has finished. */
async function readingDone(item: string) {
  await expect
    .poll(
      () =>
        withSuperuser(async (db) => {
          const r = await db.query(
            "select status from public.extraction_runs where intake_item_id=$1 order by started_at desc limit 1",
            [item],
          );
          return (r.rows[0]?.status as string | undefined) ?? "none";
        }),
      { timeout: 20_000 },
    )
    .not.toMatch(/^(reading|none)$/);
}

test("the owner turns reading on by keyboard, sees what is sent and tests the connection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { owner, wedding } = await setup(false);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/settings/reading`);
  await expect(page.getByRole("heading", { level: 2, name: "Reading is off" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What is sent" })).toBeVisible();
  await expect(
    page.getByText(/Never sent: your guests, addresses, notes, budget, payments/),
  ).toBeVisible();
  await axe(page);

  const on = page.getByRole("button", { name: "Turn reading on" });
  await on.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "Reading is on" })).toBeVisible();
  await expect(page.getByText("Reading is on. New files are read as they're added.")).toBeVisible();
  const test = page.getByRole("button", { name: "Test the connection" });
  await test.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText(/^The test reader works: \d+ values read from the sample and checked/),
  ).toBeVisible();
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/reading-settings-1280.png`, fullPage: true });

  // A partner sees whether it is on but can't change it.
  const partner = await appUser("reading-partner");
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'partner')",
      [wedding, partner.id],
    ),
  );
  await page.context().clearCookies();
  await signInViaUi(page, partner);
  await page.goto(`/app/${wedding}/settings/reading`);
  await expect(page.getByText("Only an owner can turn reading on or off.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Turn reading/ })).toHaveCount(0);
});

test("ready at 1280: fields arrive with their sources, From page 1 marks the words, one save", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { owner, wedding } = await setup(true);
  await signInViaUi(page, owner);
  await upload(page, wedding, [{ name: "quote-plusplus.pdf", type: "application/pdf" }]);
  await expect(page.getByText("Added to To check. Reading it now.")).toBeVisible();
  const id = await itemId(wedding, "quote-plusplus");
  await readingDone(id);

  // The list says what the reading found before the file is opened.
  await page.goto(`/app/${wedding}/discover/to-check`);
  const status = page.getByTestId("to-check-item").getByTestId("to-check-status");
  await expect(status).toContainText("Read, ready to check");
  await expect(status).toContainText("Looks like a quote");
  await axe(page);

  await page.goto(`/app/${wedding}/discover/to-check/${id}`);
  const panel = page.getByTestId("reading-panel");
  await expect(panel).toHaveAttribute("data-state", "ready");
  await expect(panel).toContainText("Filled in from the file.");
  await expect(panel.getByTestId("pricing-notes")).toContainText("A percentage on a percentage");
  // A read file opens as a card: what it means for the wedding first, each figure with its source.
  const card = page.getByTestId("review-card");
  await expect(card).toContainText("New venue");
  await expect(card.getByRole("heading", { name: "Cedar Lodge Example" })).toBeVisible();
  await expect(card).toContainText("good until March 1, 2027");
  const estimate = card.getByTestId("review-estimate");
  await expect(estimate).toContainText("About $26,620 for your 120 guests");
  await expect(estimate).toContainText("not a booking");
  await card.getByText("How it adds up").click();
  const addsUp = card.getByTestId("review-adds-up");
  await expect(addsUp.getByRole("listitem")).toHaveCount(4);
  await expect(addsUp.getByRole("listitem").nth(2)).toContainText("Service charge");
  await expect(addsUp.getByRole("listitem").nth(2)).toContainText("22% of Dinner");
  await expect(addsUp.getByRole("listitem").nth(2)).toContainText("$3,828");
  // No debug panel in a production build.
  await expect(page.getByTestId("how-read")).toHaveCount(0);
  const from = addsUp.getByRole("button", { name: "From page 1" }).first();
  await from.focus();
  await page.keyboard.press("Enter");
  const mark = page.getByTestId("source-highlight");
  await expect(mark).toBeVisible();
  await expect(mark).toBeFocused();
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/reading-ready-1280.png` });

  // Fix something opens the fields, as read; Done fixing returns to the card.
  const fix = card.getByRole("button", { name: "Fix something" });
  await fix.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("What is it?")).toBeFocused();
  await expect(page.getByLabel("What is it?")).toHaveValue("quote");
  await expect(page.getByText(/Read from the file: A venue's quote/)).toBeVisible();
  await expect(page.getByLabel("Whose is it?")).toHaveValue("new:venue");
  await expect(page.getByLabel("Venue name")).toHaveValue("Cedar Lodge Example");
  // Each cost the file gave reads as one line to check, the percentage naming what it's on.
  const costs = page.getByTestId("review-cost");
  await expect(costs).toHaveCount(4);
  await expect(costs.nth(0)).toContainText("Dinner$145 per guest, minimum 120 guests");
  await expect(costs.nth(0)).toContainText("Percentages apply");
  await expect(costs.nth(1)).toContainText("Venue fee$4,000");
  await expect(costs.nth(2)).toContainText("Service charge22% of Dinner");
  // Edit opens a cost's fields in place, holding what was read; Done closes them again.
  const edit = page.getByRole("button", { name: "Edit cost 1, Dinner" });
  await edit.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("What is it for?")).toBeFocused();
  await expect(page.getByLabel("Per guest (USD)")).toHaveValue("145");
  await expect(page.getByLabel("Minimum guests charged")).toHaveValue("120");
  await axe(page);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(edit).toBeFocused();
  await expect(page.getByLabel("Per guest (USD)")).toHaveCount(0);
  await page.getByRole("button", { name: "Done fixing" }).click();
  await expect(card.getByRole("button", { name: "Fix something" })).toBeFocused();

  await page.getByRole("button", { name: "Review and save" }).click();
  const summary = page.getByTestId("review-summary");
  await expect(summary).toContainText("Adds the venue “Cedar Lodge Example”.");
  await summary.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/discover\/[0-9a-f-]{36}/);
  const lines = await withSuperuser(async (db) => {
    const r = await db.query(
      "select l.description from public.proposal_lines l where l.wedding_id=$1 order by l.position",
      [wedding],
    );
    return r.rows;
  });
  expect(lines.map((l) => l.description)).toEqual([
    "Dinner",
    "Venue fee",
    "Service charge",
    "Sales tax",
  ]);
});

test("a brochure's What's included and Good to know keep the file they came from", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { owner, wedding } = await setup(true);
  const { data: hall, error } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Harbour Hall Example",
  });
  if (error) throw new Error(error.message);
  await signInViaUi(page, owner);
  await upload(page, wedding, [{ name: "brochure-starting-at.pdf", type: "application/pdf" }]);
  const id = await itemId(wedding, "brochure-starting-at");
  await readingDone(id);

  await page.goto(`/app/${wedding}/discover/to-check/${id}`);
  await expect(page.getByLabel("Whose is it?")).toHaveValue(`saved:${hall as string}`);
  // The file's curfew is Good to know on the card, with where it says so; who provides catering
  // is What's included, in its own words.
  const card = page.getByTestId("review-card");
  await expect(card).toContainText("Adds to your saved venue");
  await expect(card.getByTestId("review-glance")).toContainText("180 seated");
  await expect(card.getByTestId("review-glance")).toContainText("Fits your 120");
  await expect(card.getByTestId("review-card-needs")).toContainText("FoodTheirs only");
  await expect(card.getByTestId("review-card-needs")).toContainText(
    "You have to use theirs, not bring your own",
  );
  const onCard = card.getByTestId("review-card-good-to-know");
  await expect(onCard).toContainText("Music must end by 11:00 pm.");
  await expect(onCard.getByRole("button", { name: "From page 1" })).toBeVisible();
  await axe(page);
  // The same line is in the fields, to change or remove.
  await card.getByRole("button", { name: "Fix something" }).click();
  const good = page.getByTestId("review-good-to-know");
  await expect(good.getByLabel("Good to know 1", { exact: true })).toHaveValue(
    "Music must end by 11:00 pm.",
  );
  await page.getByRole("button", { name: "Done fixing" }).click();
  await page.getByRole("button", { name: "Review and save" }).click();
  const summary = page.getByTestId("review-summary");
  await expect(summary).toContainText("Good to know: Music must end by 11:00 pm.");
  await summary.getByRole("button", { name: /^Save/ }).click();
  // The last file waiting: the save goes on to the record.
  await expect(page).toHaveURL(new RegExp(`/discover/${hall as string}$`));

  await page.goto(`/app/${wedding}/discover/${hall as string}?tab=included`);
  const food = page.getByTestId("need-food");
  await expect(food).toContainText("Theirs only");
  await expect(food).toContainText("From brochure-starting-at");
  const section = page.getByTestId("good-to-know");
  const line = section.getByTestId("good-to-know-item");
  await expect(line).toContainText("Music must end by 11:00 pm.");
  await expect(line).toContainText("From brochure-starting-at");
  await line.getByText("From brochure-starting-at").click();
  await expect(line.getByRole("blockquote")).toHaveText("“Music must end by 11:00 pm.”");
  await axe(page);
});

test("from What's included at 390: add a brochure, check its card, and come back to the tab", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const { owner, wedding } = await setup(true);
  const { data: hall, error } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Harbour Hall Example",
  });
  if (error) throw new Error(error.message);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/${hall as string}?tab=included`);
  await page.getByRole("button", { name: "Add from a file for Harbour Hall Example" }).click();
  const tray = page.getByRole("dialog", { name: "Add from a file or message" });
  await expect(tray).toContainText("For Harbour Hall Example.");
  await tray.getByLabel("Choose files").setInputFiles({
    name: "brochure-starting-at.pdf",
    mimeType: "application/pdf",
    buffer: readFileSync(join(CONTENT, "brochure-starting-at.pdf")),
  });
  await tray.getByRole("button", { name: "Add to To check" }).click();
  // Straight to the file's review, which knows where it came from.
  await expect(page).toHaveURL(/\/discover\/to-check\/[0-9a-f-]{36}\?from=included$/);
  const panel = page.getByTestId("reading-panel");
  await expect(panel).toHaveAttribute("data-state", "ready", { timeout: 25_000 });
  const fill = panel.getByRole("button", { name: "Fill in from the reading" });
  if (await fill.isVisible()) await fill.click();
  const card = page.getByTestId("review-card");
  await expect(card.getByTestId("review-card-good-to-know")).toContainText(
    "Music must end by 11:00 pm.",
  );
  await expect(page.getByTestId("review-save-bar")).toContainText(
    "After saving: back to What's included.",
  );
  await noSidewaysScroll(page);
  await axe(page);
  await page.getByRole("button", { name: "Review and save" }).click();
  await page
    .getByTestId("review-summary")
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/discover/${hall as string}\\?tab=included$`));
  await expect(page.getByTestId("need-food")).toContainText("Theirs only");
  await expect(page.getByTestId("good-to-know-item")).toContainText("Music must end by 11:00 pm.");
  await expect(page.getByTestId("good-to-know-item")).toContainText("From brochure-starting-at");
  await noSidewaysScroll(page);
  await axe(page);
});

test("reading, then done at 320: nothing typed is replaced until the couple chooses", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 320, height: 800 });
  const { owner, wedding } = await setup(true);
  await signInViaUi(page, owner);
  await upload(page, wedding, [{ name: "slow.txt", type: "text/plain" }]);
  const id = await itemId(wedding, "slow");
  await page.goto(`/app/${wedding}/discover/to-check/${id}`);
  const panel = page.getByTestId("reading-panel");
  await expect(panel).toHaveAttribute("data-state", "reading");
  await expect(panel).toContainText("Reading the file…");
  // The manual path is open while it reads.
  await page.getByLabel("What is it?").selectOption("brochure");
  await axe(page);
  await noSidewaysScroll(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/reading-reading-320.png`, fullPage: true });

  await expect(panel).toHaveAttribute("data-state", "ready", { timeout: 25_000 });
  await expect(panel).toContainText("The reading is done.");
  await expect(page.getByLabel("What is it?")).toHaveValue("brochure");
  await panel.getByRole("button", { name: "Fill in from the reading" }).click();
  await expect(panel).toContainText("Filled in from the file.");
  await expect(page.getByLabel("What is it?")).toHaveValue("other");
  await axe(page);
});

test("couldn't read at 320 and 1280: the reason, Try again, and the manual path", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const { owner, wedding } = await setup(true);
  await signInViaUi(page, owner);
  await upload(page, wedding, [
    { name: "fail-refusal.txt", type: "text/plain" },
    { dir: READER_SAMPLES, name: "brochure.pdf", type: "application/pdf" },
  ]);
  const refused = await itemId(wedding, "fail-refusal");
  const unknown = await itemId(wedding, "brochure");
  await readingDone(refused);
  await readingDone(unknown);

  await page.goto(`/app/${wedding}/discover/to-check/${refused}`);
  const panel = page.getByTestId("reading-panel");
  await expect(panel).toHaveAttribute("data-state", "failed");
  await expect(panel).toContainText("Couldn't read it. The reader declined this file.");
  await expect(panel.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByLabel("What is it?")).toBeEnabled();
  await axe(page);
  await noSidewaysScroll(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/reading-failed-320.png`, fullPage: true });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/app/${wedding}/discover/to-check/${unknown}`);
  await expect(panel).toContainText("The test reader only knows the sample files.");
  const again = panel.getByRole("button", { name: "Try again" });
  await again.focus();
  await page.keyboard.press("Enter");
  await expect(panel).toHaveAttribute("data-state", /reading|failed/);
  await axe(page);
});

test("the cap pauses reading with the reason; the file is still kept", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { owner, wedding } = await setup(true);
  await signInViaUi(page, owner);
  await upload(page, wedding, [
    { name: "quote-email.txt", type: "text/plain" },
    { name: "unrelated.pdf", type: "application/pdf" },
    { name: "quote-eur.pdf", type: "application/pdf" },
  ]);
  await expect(page.getByText("3 files added to To check. Reading 3 files now.")).toBeVisible();
  await upload(page, wedding, [{ name: "contradictory.pdf", type: "application/pdf" }]);
  await expect(
    page.getByText(
      /Added to To check\. Reading is paused until tomorrow: this wedding has read today's number of files/,
    ),
  ).toBeVisible();
  const id = await itemId(wedding, "contradictory");
  await page.goto(`/app/${wedding}/discover/to-check/${id}`);
  const panel = page.getByTestId("reading-panel");
  await expect(panel).toHaveAttribute("data-state", "never");
  await panel.getByRole("button", { name: "Read it for me" }).click();
  await expect(panel.getByRole("alert")).toContainText("Reading is paused until tomorrow");
  await expect(page.getByLabel("What is it?")).toBeEnabled();
  await axe(page);
});

test("the injection file: nothing from its instructions, nothing booked, paid or signed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { owner, wedding } = await setup(true);
  await signInViaUi(page, owner);
  await upload(page, wedding, [{ name: "injection.pdf", type: "application/pdf" }]);
  const id = await itemId(wedding, "injection");
  await readingDone(id);
  await page.goto(`/app/${wedding}/discover/to-check/${id}`);
  const panel = page.getByTestId("reading-panel");
  await expect(panel.getByTestId("reading-instructions")).toContainText("They were ignored");
  await expect(page.getByLabel("What is it?")).toHaveValue("brochure");
  await expect(page.getByLabel("Venue name")).toHaveValue("Maple Court Example");
  // Neither the card nor any field carries anything the file's instructions asked for.
  const card = page.getByTestId("review-card");
  await expect(card).toContainText("Maple Court Example");
  await expect(card).not.toContainText(/\$0|booked|paid in full|signed/i);
  await card.getByRole("button", { name: "Fix something" }).click();
  const form = page.getByTestId("review-form");
  const values = await form
    .locator("input, select, textarea")
    .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value).join(" | "));
  expect(values).not.toMatch(/\$0|booked|paid in full|signed/i);
  await expect(page.getByTestId("review-source")).toContainText("SYSTEM:");
  await axe(page);
});

test("with reading off, the review screen says so and nothing is read", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { owner, wedding } = await setup(false);
  await signInViaUi(page, owner);
  await upload(page, wedding, [{ name: "quote-plusplus.pdf", type: "application/pdf" }]);
  await expect(page.getByText("Added to To check.", { exact: true })).toBeVisible();
  const id = await itemId(wedding, "quote-plusplus");
  await page.goto(`/app/${wedding}/discover/to-check/${id}`);
  const panel = page.getByTestId("reading-panel");
  await expect(panel).toHaveAttribute("data-state", "off");
  await expect(panel.getByRole("link", { name: "Turn on reading" })).toBeVisible();
  await expect(page.getByLabel("What is it?")).toHaveValue("");
  const runs = await withSuperuser(
    async (db) =>
      (
        await db.query(
          "select count(*)::int as n from public.extraction_runs where wedding_id=$1",
          [wedding],
        )
      ).rows[0].n,
  );
  expect(runs).toBe(0);
});
