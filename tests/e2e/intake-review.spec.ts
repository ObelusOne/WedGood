import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// INTAKE-3 (ADR-082): the review screen. Real app, real local stack.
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
const MESSAGE =
  "Thanks for visiting Harbour Hall! The Garden Room seats 60. Ceremonies up to 180 guests. Dinner is included.";
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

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

/** A pasted message with its text, as INTAKE-1 and INTAKE-2 leave it. */
async function pastedItem(owner: TestUser, wedding: string, candidate?: string) {
  const bytes = new TextEncoder().encode(MESSAGE);
  const intent = await owner.client.rpc("create_intake_text_intent", {
    p_wedding: wedding,
    p_title: "Harbour Hall details",
    p_bytes: bytes.byteLength,
    p_idempotency_key: randomUUID(),
  });
  if (intent.error) throw new Error(intent.error.message);
  const doc = intent.data as string;
  const admin = adminClient();
  const up = await admin.storage
    .from("wedding-documents")
    .upload(`${wedding}/${doc}`, bytes, { contentType: "text/plain", upsert: false });
  if (up.error) throw new Error(up.error.message);
  const done = await admin.rpc("complete_document", {
    p_document: doc,
    p_checksum: sha(bytes),
    p_bytes: bytes.byteLength,
  });
  if (done.error) throw new Error(done.error.message);
  const texts = await admin.rpc("save_document_texts", {
    p_document: doc,
    p_checksum: sha(bytes),
    p_reader: "message",
    p_reader_version: "1",
    p_parts: [
      { kind: "field", label: "From", body: "events@harbour.example" },
      { kind: "message", label: "Message", body: MESSAGE },
    ],
  });
  if (texts.error) throw new Error(texts.error.message);
  const item = await owner.client.rpc("create_intake_item", {
    p_wedding: wedding,
    p_document: doc,
    p_source: "paste",
    p_idempotency_key: randomUUID(),
    p_sender: "events@harbour.example",
    ...(candidate && { p_candidate: candidate }),
  });
  if (item.error) throw new Error(item.error.message);
  return item.data as string;
}

async function setup() {
  const owner = await appUser("review-e2e");
  const wedding = await createWedding(owner);
  const { data, error } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Harbour Hall",
    p_seated_capacity: 120,
  });
  if (error) throw new Error(error.message);
  return { owner, wedding, venueId: data as string };
}

test("a brochure by keyboard at 1280: fills the empty fields, keeps or replaces a conflict, one save", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { owner, wedding, venueId } = await setup();
  const itemId = await pastedItem(owner, wedding, venueId);
  await signInViaUi(page, owner);

  await page.goto(`/app/${wedding}/discover/to-check`);
  await page.getByRole("link", { name: "Harbour Hall details", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/discover/to-check/${itemId}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Enter from this file" })).toBeVisible();

  // The file's text beside the form.
  const source = page.getByTestId("review-source");
  await expect(source.getByRole("heading", { name: "Message" })).toBeVisible();
  await expect(source).toContainText("The Garden Room seats 60.");
  await expect(page.getByLabel("Whose is it?")).toHaveValue(`saved:${venueId}`);
  await expect(page.getByTestId("review-waiting")).toBeVisible();

  const type = page.getByLabel("What is it?");
  await type.focus();
  await type.selectOption("brochure");
  await expect(page.getByRole("heading", { name: "Venue facts" })).toBeVisible();

  // A saved value shows as the hint; a different value asks which to keep.
  const seated = page.getByLabel("Seated guests", { exact: true });
  await expect(page.getByText("Saved: 120")).toBeVisible();
  await seated.fill("150");
  const conflict = page.getByRole("radiogroup", {
    name: "Seated guests: saved 120, the file says 150",
  });
  await expect(conflict.getByRole("radio", { name: "Keep 120" })).toBeChecked();
  await page.getByLabel("Ceremony guests", { exact: true }).fill("180");
  await expect(page.getByText("Fills an empty field.")).toBeVisible();
  await page.getByRole("button", { name: "Add a space" }).click();
  await page.getByLabel("Space 1 name").fill("Garden Room");
  await page.getByLabel("Seated", { exact: true }).fill("60");
  await page.getByText("Enter what's included").click();
  await page.getByLabel("Food", { exact: true }).selectOption("included");
  if (SHOTS) {
    // The file stays in view beside the form while scrolling.
    await page.getByLabel("Food", { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/review-1280-scrolled.png` });
  }

  // The summary names every change and the kept value before anything is saved.
  await page.getByRole("button", { name: "Review and save" }).click();
  const summary = page.getByTestId("review-summary");
  await expect(summary.getByRole("heading", { name: "What this save does" })).toBeFocused();
  await expect(summary).toContainText("Keeps seated guests as 120; the file says 150.");
  await expect(summary).toContainText("Ceremony guests: 180.");
  await expect(summary).toContainText("Adds the space “Garden Room” (60 seated).");
  await expect(summary).toContainText("Food: Included.");
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/review-1280-summary.png`, fullPage: true });

  // Changing a choice returns to editing, so the summary always matches.
  await page.getByRole("radio", { name: "Use 150" }).check({ force: true });
  await expect(summary).toHaveCount(0);
  await page.getByRole("button", { name: "Review and save" }).click();
  await expect(summary).toContainText("Seated guests: 150, replacing 120.");
  await page.keyboard.press("Tab");
  await expect(summary.getByRole("button", { name: "Save" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(new RegExp(`/discover/${venueId}$`));
  await expect(page.getByText("Saved. The item is done.")).toBeVisible();
  const saved = await withSuperuser(async (db) => {
    const v = await db.query(
      "select seated_capacity, ceremony_capacity, max_guests from public.venues where candidate_id=$1",
      [venueId],
    );
    const i = await db.query("select status, document_type from public.intake_items where id=$1", [
      itemId,
    ]);
    const s = await db.query(
      "select name, seated_capacity from public.venue_spaces where candidate_id=$1",
      [venueId],
    );
    const inc = await db.query(
      "select need, status from public.candidate_inclusions where candidate_id=$1",
      [venueId],
    );
    return { venue: v.rows[0], item: i.rows[0], spaces: s.rows, inclusions: inc.rows };
  });
  expect(saved).toEqual({
    venue: { seated_capacity: 150, ceremony_capacity: 180, max_guests: null },
    item: { status: "done", document_type: "brochure" },
    spaces: [{ name: "Garden Room", seated_capacity: 60 }],
    inclusions: [{ need: "food", status: "included" }],
  });

  // The closed item says what its save did.
  await page.goto(`/app/${wedding}/discover/to-check/${itemId}`);
  await expect(page.getByTestId("review-outcome")).toContainText(
    "Saved as brochure for Harbour Hall.",
  );
});

test("save and next at 1280: the pinned bar says what follows, the next file opens, the toast leads to the record", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { owner, wedding, venueId } = await setup();
  const older = await pastedItem(owner, wedding, venueId);
  const newer = await pastedItem(owner, wedding, venueId);
  await signInViaUi(page, owner);

  // Newest first, as the list shows them; Next file skips to the one after.
  await page.goto(`/app/${wedding}/discover/to-check/${newer}`);
  await expect(page.getByTestId("review-position")).toContainText("1 of 2 to check");
  await expect(page.getByRole("link", { name: "Next file" })).toHaveAttribute(
    "href",
    new RegExp(`/discover/to-check/${older}$`),
  );

  // However long the form, Save stays in reach.
  await page.getByLabel("What is it?").selectOption("brochure");
  const bar = page.getByTestId("review-save-bar");
  await expect(bar.getByRole("button", { name: "Review and save" })).toBeInViewport();
  await expect(bar).toContainText("After saving: the next file (1 more waiting).");

  await page.getByLabel("What is it?").selectOption("other");
  await bar.getByRole("button", { name: "Review and save" }).click();
  const summary = page.getByTestId("review-summary");
  await expect(summary.getByRole("heading", { name: "What this save does" })).toBeFocused();
  // A short summary adds no stop for the keyboard between its heading and Save.
  await page.keyboard.press("Tab");
  await expect(summary.getByRole("button", { name: "Save and next" })).toBeFocused();
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/review-1280-save-and-next.png` });
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(new RegExp(`/discover/to-check/${older}$`));
  await expect(page.getByText("Saved to Harbour Hall. The item is done.")).toBeVisible();
  await expect(page.getByTestId("review-position")).toContainText("1 of 1 to check");
  await expect(page.getByRole("link", { name: "Next file" })).toHaveCount(0);
  await page.getByLabel("What is it?").selectOption("other");
  await expect(page.getByTestId("review-save-bar")).toContainText("This is the last file waiting.");
  await page.getByRole("button", { name: "Open venue" }).click();
  await expect(page).toHaveURL(new RegExp(`/discover/${venueId}$`));

  const statuses = await withSuperuser(async (db) => {
    const r = await db.query("select id, status from public.intake_items where wedding_id=$1", [
      wedding,
    ]);
    return Object.fromEntries(r.rows.map((x: { id: string; status: string }) => [x.id, x.status]));
  });
  expect(statuses).toEqual({ [newer]: "done", [older]: "to_check" });
});

test("a package menu for someone new at 390: each package is its own quote", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { owner, wedding } = await setup();
  const itemId = await pastedItem(owner, wedding);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/to-check/${itemId}`);

  await page.getByLabel("What is it?").selectOption("package_menu");
  await page.getByLabel("Whose is it?").selectOption("new:vendor");
  await expect(page).toHaveURL(/record=new%3Avendor/);
  // The type survives choosing whose it is.
  await expect(page.getByLabel("What is it?")).toHaveValue("package_menu");
  await page.getByLabel("Vendor name").fill("Tideline Catering");
  await page.getByLabel("What kind of vendor?").selectOption("caterer");

  await page.getByLabel("Package name").fill("Silver");
  await page.getByLabel("What is it for?").fill("Dinner");
  await page.getByLabel("How is it priced?").selectOption("per_guest");
  await page.getByLabel("Per guest (USD)").fill("95");
  await page.getByRole("button", { name: "Add a package" }).click();
  await page.getByLabel("Package name").nth(1).fill("Gold");
  await page.getByLabel("What is it for?").nth(1).fill("Dinner");
  // A blank amount stays unknown.
  await page.getByRole("button", { name: "Review and save" }).click();
  const summary = page.getByTestId("review-summary");
  await expect(summary).toContainText("Adds the vendor “Tideline Catering” (Caterer).");
  await expect(summary).toContainText(
    "Adds 2 packages as separate quotes to compare, never added together.",
  );
  await expect(summary).toContainText("Quote “Gold”: 1 cost, 1 without a figure yet.");
  await noSidewaysScroll(page);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/review-390-packages.png`, fullPage: true });
  await summary.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. The item is done.")).toBeVisible();

  const rows = await withSuperuser(async (db) => {
    const r = await db.query(
      `select p.title, l.cost_mode, l.amount_minor::int as amount_minor from public.proposals p
         join public.candidates c on c.id = p.candidate_id
         left join public.proposal_lines l on l.proposal_id = p.id
        where p.wedding_id=$1 and c.name='Tideline Catering' order by p.title desc`,
      [wedding],
    );
    return r.rows;
  });
  expect(rows).toEqual([
    { title: "Silver", cost_mode: "per_guest", amount_minor: 9500 },
    { title: "Gold", cost_mode: "fixed", amount_minor: null },
  ]);
});

test("a phone at 320: the file is a tab, a stale save keeps the entries, a contract opens Record a booking", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const { owner, wedding, venueId } = await setup();
  const itemId = await pastedItem(owner, wedding, venueId);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/to-check/${itemId}`);

  // Details first; the file is one tap away and switching keeps what was typed.
  const fileTab = page.getByRole("tab", { name: "The file" });
  await expect(page.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("review-source")).toBeHidden();
  await page.getByLabel("What is it?").selectOption("brochure");
  await page.getByLabel("Most guests allowed", { exact: true }).fill("200");
  await fileTab.click();
  await expect(page.getByTestId("review-source")).toContainText("Ceremonies up to 180 guests.");
  await noSidewaysScroll(page);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/review-320-file.png`, fullPage: true });
  await page.getByRole("tab", { name: "Details" }).click();
  await expect(page.getByLabel("Most guests allowed", { exact: true })).toHaveValue("200");

  // Someone else changes the venue meanwhile: the save is refused and nothing typed is lost.
  const { error } = await owner.client.rpc("update_candidate", {
    p_wedding: wedding,
    p_candidate: venueId,
    p_expected_version: 1,
    p_category: "venue",
    p_name: "Harbour Hall",
    p_seated_capacity: 130,
  });
  expect(error).toBeNull();
  await page.getByRole("button", { name: "Review and save" }).click();
  await page.getByTestId("review-summary").getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("review-form").getByRole("alert")).toContainText(
    "Something here changed since you opened it.",
  );
  await expect(page.getByLabel("Most guests allowed", { exact: true })).toHaveValue("200");
  await page.getByRole("button", { name: "Compare with the latest" }).click();
  await expect(page.getByText("Saved: 130")).toBeVisible();
  await expect(page.getByLabel("Most guests allowed", { exact: true })).toHaveValue("200");
  await noSidewaysScroll(page);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/review-320-form.png`, fullPage: true });

  // Now it's a contract instead: it is kept, and Record a booking opens with the file named.
  await page.getByLabel("What is it?").selectOption("contract");
  await expect(page.getByTestId("review-keep-note")).toContainText(
    "Nothing is booked until you confirm there.",
  );
  await page.getByRole("button", { name: "Review and save" }).click();
  await expect(page.getByTestId("review-summary")).toContainText(
    "Then opens Record a booking, which asks you to confirm before anything is booked.",
  );
  await page.getByTestId("review-summary").getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`/discover/${venueId}/book\\?document=`));
  await expect(page.getByTestId("booking-file-note")).toContainText("Harbour Hall details");
  const max = await withSuperuser((db) =>
    db.query("select max_guests from public.venues where candidate_id=$1", [venueId]),
  );
  expect(max.rows[0].max_guests).toBeNull();
});

test("a document manager without vendors can read the file but not save", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { owner, wedding, venueId } = await setup();
  const itemId = await pastedItem(owner, wedding, venueId);
  const editor = await appUser("review-budget-editor");
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role, permissions) values ($1,$2,'editor',$3)",
      [wedding, editor.id, JSON.stringify({ budget: true })],
    ),
  );
  await signInViaUi(page, editor);
  await page.goto(`/app/${wedding}/discover/to-check/${itemId}`);
  await expect(page.getByTestId("review-source")).toContainText("The Garden Room seats 60.");
  await page.getByLabel("What is it?").selectOption("other");
  await expect(
    page.getByText("Only members who manage vendors can save details from a file."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Review and save" })).toHaveCount(0);
});
