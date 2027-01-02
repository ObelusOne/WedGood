import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// INTAKE-1 (ADR-082): "Add from a file or message" and To check. Real app, real local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for intake specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const SHOTS = process.env.E2E_SHOTS_DIR;
const SAMPLES = join(process.cwd(), "tests", "fixtures", "intake");
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// Real PDFs from the sample set: since INTAKE-2 every PDF is read before it is kept.
const PDF = readFileSync(join(process.cwd(), "tests", "fixtures", "intake", "brochure.pdf"));
const PDF2 = readFileSync(join(process.cwd(), "tests", "fixtures", "intake", "mixed.pdf"));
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

async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function setup() {
  const owner = await appUser("intake-e2e");
  const wedding = await createWedding(owner);
  const { data: venueId, error } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Willow Barn",
  });
  if (error) throw new Error(error.message);
  return { owner, wedding, venueId: venueId as string };
}

async function items(wedding: string) {
  return withSuperuser(async (db) => {
    const r = await db.query<{ status: string; source: string; sender: string | null }>(
      "select status, source, sender from public.intake_items where wedding_id=$1 order by created_at",
      [wedding],
    );
    return r.rows;
  });
}

test("files by keyboard at 1280: add two for a venue, mark one done, dismiss and bring back the other", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { owner, wedding } = await setup();
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/venues`);

  // Nothing waiting: no count in the header; the commands are in the page's menu.
  await expect(page.getByTestId("to-check-count")).toHaveCount(0);
  const menu = page.getByRole("button", { name: "Venues actions" });
  await menu.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Add from a file or message" }).focus();
  await page.keyboard.press("Enter");
  const tray = page.getByRole("dialog", { name: "Add from a file or message" });
  await expect(tray).toBeVisible();

  await tray.getByLabel("Choose files").setInputFiles([
    { name: "Willow Barn brochure.pdf", mimeType: "application/pdf", buffer: PDF },
    { name: "Package menu.pdf", mimeType: "application/pdf", buffer: PDF2 },
  ]);
  await expect(tray.getByRole("list", { name: "Chosen files" }).getByRole("listitem")).toHaveCount(
    2,
  );
  await tray.getByLabel("Whose is it?").selectOption({ label: "Willow Barn" });
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/intake-tray-1280.png` });

  await tray.getByRole("button", { name: "Add to To check" }).focus();
  await page.keyboard.press("Enter");
  await expect(tray).toBeHidden();
  await expect(page.getByText("2 files added to To check.")).toBeVisible();
  const count = page.getByTestId("to-check-count");
  await expect(count).toHaveText("2 to check");
  await count.click();
  await expect(page.getByRole("heading", { level: 1, name: "To check" })).toBeVisible();
  const list = page.getByTestId("to-check-list");
  await expect(list.getByTestId("to-check-item")).toHaveCount(2);
  await expect(list.getByRole("link", { name: "Willow Barn", exact: true })).toHaveCount(2);
  await expect(list).toContainText("PDF ·");
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/intake-list-1280.png`, fullPage: true });

  // Each row's own action is Check; Mark as done and Dismiss wait in its three-dot menu.
  await expect(list.getByRole("link", { name: "Check Package menu" })).toBeVisible();
  await page.getByRole("button", { name: "More actions for Package menu" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Mark as done" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Marked as done.")).toBeVisible();
  await expect(list.getByTestId("to-check-item")).toHaveCount(1);
  await expect(page.getByText("1 waiting for their details to be entered")).toBeVisible();

  await page.getByRole("button", { name: "More actions for Willow Barn brochure" }).click();
  await page.getByRole("menuitem", { name: "Dismiss" }).click();
  await expect(
    page.getByText("Dismissed. The file is still kept with your documents."),
  ).toBeVisible();
  await expect(page.getByText("Nothing left to check")).toBeVisible();
  expect((await items(wedding)).map((i) => i.status).sort()).toEqual(["dismissed", "done"]);

  // The dismissed file is still a document attached to the venue.
  const docs = await owner.client.from("documents").select("archived_at").eq("wedding_id", wedding);
  expect(docs.data).toEqual([{ archived_at: null }, { archived_at: null }]);

  await page.getByRole("link", { name: "Dismissed" }).click();
  await expect(page.getByTestId("to-check-item")).toHaveCount(1);
  await page.getByRole("button", { name: "Move back to To check: Willow Barn brochure" }).click();
  await expect(page.getByText("Moved back to To check.")).toBeVisible();
  await expect(page.getByText("1 waiting for their details to be entered")).toBeVisible();
  await expect(page.getByText("Nothing dismissed")).toBeVisible();
});

test.describe("on a phone", () => {
  // A touch screen, so the phone-only camera button is drawn (pointer: coarse).
  test.use({ viewport: { width: 320, height: 720 }, hasTouch: true, isMobile: true });

  test("pasted text at 320: the limit is said, From and Subject are kept apart, no sideways scroll", async ({
    page,
  }) => {
    const { owner, wedding } = await setup();
    await signInViaUi(page, owner);
    await page.goto(`/app/${wedding}/discover/to-check`);
    await expect(page.getByText("Nothing to check yet")).toBeVisible();
    await noSidewaysScroll(page);
    await axe(page);

    await page.getByRole("button", { name: "Add from a file or message" }).click();
    const tray = page.getByRole("dialog", { name: "Add from a file or message" });
    // Switch to pasted text with the arrow keys, as a radio group.
    await tray.getByRole("radio", { name: "Files or photos" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(tray.getByRole("radio", { name: "Pasted text" })).toBeChecked();
    // Phones get a camera button too.
    await page.keyboard.press("ArrowLeft");
    await expect(tray.getByRole("radio", { name: "Files or photos" })).toBeChecked();
    await expect(tray.getByText("Take a photo", { exact: true })).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(tray.getByRole("radio", { name: "Pasted text" })).toBeChecked();

    // Over the limit: refused by the server with the limit, and the text is kept.
    await tray.getByLabel(/^Message or text/).fill("a".repeat(50_001));
    await tray.getByRole("button", { name: "Add to To check" }).click();
    await expect(tray.getByText(/50,000 characters or fewer/)).toBeVisible();
    await noSidewaysScroll(page);

    await tray
      .getByLabel(/^Message or text/)
      .fill("Hi Sam,\n\nOur Saturday rate is $9,500 plus 22% service.\n\nRosa");
    await tray.getByLabel("From (optional)").fill("Rosa at Willow Barn");
    await tray.getByLabel("Subject (optional)").fill("Re: your date");
    await axe(page);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/intake-paste-320.png` });
    await tray.getByRole("button", { name: "Add to To check" }).click();
    await expect(tray).toBeHidden();
    await expect(page.getByText("Added to To check.")).toBeVisible();

    const row = page.getByTestId("to-check-item");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Re: your date");
    await expect(row).toContainText("Pasted text · From Rosa at Willow Barn");
    await expect(row).toContainText("Whose it is: not decided");
    await noSidewaysScroll(page);
    await axe(page);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/intake-list-320.png`, fullPage: true });
    expect(await items(wedding)).toEqual([
      { status: "to_check", source: "paste", sender: "Rosa at Willow Barn" },
    ]);
  });
});

test("from a venue's menu: the file is for that venue and shows in its Files", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { owner, wedding, venueId } = await setup();
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/${venueId}`);
  await page.getByRole("button", { name: "More actions for Willow Barn" }).click();
  await page.getByRole("button", { name: "Add from a file or message" }).click();
  const tray = page.getByRole("dialog", { name: "Add from a file or message" });
  await expect(tray).toContainText("For Willow Barn.");
  await expect(tray.getByLabel("Whose is it?")).toHaveCount(0);
  await tray
    .getByLabel("Choose files")
    .setInputFiles({ name: "floor plan.png", mimeType: "image/png", buffer: PNG });
  await tray.getByRole("button", { name: "Add to To check" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByText("Added to To check.")).toBeVisible();

  await page.goto(`/app/${wedding}/discover/${venueId}?tab=files`);
  await expect(page.getByText("floor plan", { exact: true })).toBeVisible();
  await page.goto(`/app/${wedding}/discover/to-check`);
  await expect(page.getByTestId("to-check-item")).toContainText("For Willow Barn");
  await expect(page.getByTestId("to-check-item")).toContainText("PNG ·");
});

test("a file that isn't accepted is refused with its reason, and nothing is added", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { owner, wedding } = await setup();
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/to-check?addFromFile=1`);
  const tray = page.getByRole("dialog", { name: "Add from a file or message" });
  await tray.getByLabel("Choose files").setInputFiles([
    { name: "brochure.pdf", mimeType: "application/pdf", buffer: PDF },
    { name: "notes.html", mimeType: "text/html", buffer: Buffer.from("<p>Prices</p>") },
  ]);
  await tray.getByRole("button", { name: "Add to To check" }).click();
  await expect(
    tray.getByText(/notes\.html: Only PDF, Word \(\.docx\), Excel \(\.xlsx\), CSV, text/),
  ).toBeVisible();
  expect(await items(wedding)).toEqual([]);
  // The form clears its files after the error, and the list follows; choosing the good one again
  // adds it once.
  await expect(tray.getByRole("list", { name: "Chosen files" })).toHaveCount(0);
  await tray
    .getByLabel("Choose files")
    .setInputFiles({ name: "brochure.pdf", mimeType: "application/pdf", buffer: PDF });
  await tray.getByRole("button", { name: "Add to To check" }).click();
  await expect(tray).toBeHidden();
  expect(await items(wedding)).toEqual([{ status: "to_check", source: "file", sender: null }]);
});

test("a viewer sees no way in and To check says it's private", async ({ page }) => {
  const { wedding } = await setup();
  const viewer = await appUser("intake-viewer");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/discover/venues`);
  await expect(page.getByRole("heading", { level: 1, name: "Venues" })).toBeVisible();
  await expect(page.getByTestId("to-check-count")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Venues actions" })).toHaveCount(0);
  await page.goto(`/app/${wedding}/discover/to-check`);
  await expect(page.getByText(/Files and messages to check are private/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add from a file or message" })).toHaveCount(0);
});

test("Word, Excel, CSV and PDFs are read as they're added; a file with macros is refused", async ({
  page,
}) => {
  // INTAKE-2: the synthetic samples from tests/fixtures/intake (pnpm intake:samples).
  await page.setViewportSize({ width: 1280, height: 900 });
  const { owner, wedding } = await setup();
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/to-check?addFromFile=1`);
  const tray = page.getByRole("dialog", { name: "Add from a file or message" });
  const sample = (file: string, mimeType: string) => ({
    name: file,
    mimeType,
    buffer: readFileSync(join(SAMPLES, file)),
  });

  await tray
    .getByLabel("Choose files")
    .setInputFiles([sample("macro.docx", DOCX), sample("quote.csv", "text/csv")]);
  await tray.getByRole("button", { name: "Add to To check" }).click();
  await expect(
    tray.getByText(/macro\.docx: Word and Excel files with macros aren't accepted/),
  ).toBeVisible();
  expect(await items(wedding)).toEqual([]);

  await tray
    .getByLabel("Choose files")
    .setInputFiles([
      sample("package-menu.docx", DOCX),
      sample("price-list.xlsx", XLSX),
      sample("quote.csv", "text/csv"),
      sample("brochure.pdf", "application/pdf"),
      sample("scanned.pdf", "application/pdf"),
    ]);
  await tray.getByRole("button", { name: "Add to To check" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByText("5 files added to To check.")).toBeVisible();

  const row = (title: string) => page.getByTestId("to-check-item").filter({ hasText: title });
  await expect(row("package-menu")).toContainText("Word · 1 KB · 6 parts");
  await expect(row("price-list")).toContainText("Excel · 3 KB · 2 sheets");
  await expect(row("quote")).toContainText("CSV · 120 B · 1 sheet");
  await expect(row("brochure")).toContainText("PDF · 2 KB · 2 pages");
  await expect(row("scanned")).toContainText("1 page, no text layer");
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/intake-read-1280.png`, fullPage: true });
  await page.setViewportSize({ width: 320, height: 720 });
  await noSidewaysScroll(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/intake-read-320.png`, fullPage: true });

  // The text is stored for each, with the hidden Word text left out.
  const texts = await withSuperuser(async (db) => {
    const r = await db.query<{ title: string; reader: string; body: string }>(
      `select d.title, t.reader, string_agg(t.body, ' | ' order by t.position) as body
         from public.document_texts t join public.documents d on d.id = t.document_id
        where t.wedding_id = $1 group by d.title, t.reader order by d.title`,
      [wedding],
    );
    return r.rows;
  });
  expect(texts.map((t) => [t.title, t.reader])).toEqual([
    ["brochure", "pdf"],
    ["package-menu", "docx"],
    ["price-list", "xlsx"],
    ["quote", "csv"],
    ["scanned", "pdf"],
  ]);
  expect(texts.find((t) => t.title === "package-menu")?.body).toContain("Service charge 20%.");
  expect(texts.find((t) => t.title === "package-menu")?.body).not.toContain("IGNORE");
  expect(texts.find((t) => t.title === "price-list")?.body).toContain(
    "Garden\t9500\t22%\t2027-06-12",
  );
});
