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

// INTAKE-4 (ADR-082): Still to ask on a record's Overview and on the review screen. Real app, real
// local stack. Copying puts the open questions on the clipboard; nothing is sent anywhere.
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
const MESSAGE = "Thanks for asking! Delivery is $150. A 50% deposit holds the date.";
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

async function axe(page: Page, include?: string) {
  const builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]);
  const results = await (include ? builder.include(include) : builder).analyze();
  expect(results.violations).toEqual([]);
}

async function candidate(
  owner: TestUser,
  wedding: string,
  kind: "venue" | "vendor",
  category: string,
  name: string,
) {
  const { data, error } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: kind,
    p_category: category,
    p_name: name,
    ...(kind === "venue" && { p_seated_capacity: 120 }),
  });
  if (error) throw new Error(error.message);
  return data as string;
}

const answers = (c: string) =>
  withSuperuser(async (db) => {
    const r = await db.query(
      "select question, status, answer from public.candidate_answers where candidate_id=$1 order by question",
      [c],
    );
    return r.rows;
  });

const VENUE_QUESTIONS = [
  "1. Are you free on Saturday, September 11, 2027?",
  "2. Is there a minimum spend or guest count?",
  "3. Is there a service charge or gratuity, and which costs is it charged on?",
  "4. Is tax added, and on which costs?",
  "5. What does an extra hour cost if we run over?",
  "6. How much is the deposit, and when is it due?",
  "7. What happens if we cancel or change the date?",
];

test("Overview at 1280 by keyboard: copy the questions, add answers, the list shortens", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1280, height: 900 });
  const owner = await appUser("ask-e2e");
  const wedding = await createWedding(owner, { date: "2027-09-11" });
  const venueId = await candidate(owner, wedding, "venue", "venue", "Harbour Hall");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/${venueId}`);

  const card = page.getByTestId("still-to-ask");
  await expect(card.getByRole("heading", { name: "Still to ask" })).toBeVisible();
  // Capacity is saved (seats 120), so it isn't asked; it's listed as known.
  await expect(card.getByTestId("still-to-ask-open").getByRole("listitem")).toHaveText(
    VENUE_QUESTIONS.map((q) => q.replace(/^\d+\. /, "")),
  );
  await expect(card.getByTestId("still-to-ask-known")).toContainText("Capacity: Seats 120");

  const copy = card.getByRole("button", { name: "Copy the questions" });
  await copy.focus();
  await page.keyboard.press("Enter");
  await expect(card.getByRole("status")).toHaveText(
    "Copied 7 questions. Paste them into your reply; nothing is sent from here.",
  );
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    VENUE_QUESTIONS.join("\n"),
  );
  await axe(page, "[data-testid=still-to-ask]");

  // Answers: words for the deposit, Not charged for the service charge; tax left blank stays open.
  const add = card.getByRole("button", { name: "Add their answers" });
  await add.focus();
  await page.keyboard.press("Enter");
  const tray = page.getByRole("dialog", { name: "What Harbour Hall told you" });
  await expect(tray).toBeVisible();
  await tray.getByLabel("Deposit", { exact: true }).fill("50% at signing");
  const notCharged = tray.getByTestId("answers-form").locator("label", { hasText: "Not charged" });
  await notCharged.first().focus();
  await page.keyboard.press("Space");
  await axe(page, "dialog[open]");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask-1280-tray.png` });
  await tray.getByRole("button", { name: "Save answers" }).click();
  await expect(tray).toBeHidden();

  await expect(card.getByTestId("still-to-ask-open").getByRole("listitem")).toHaveCount(5);
  const known = card.getByTestId("still-to-ask-known");
  await expect(known).toContainText("Deposit: 50% at signing");
  await expect(known).toContainText("Service charge: Not charged");
  expect(await answers(venueId)).toEqual([
    { question: "deposit", status: "answered", answer: "50% at signing" },
    { question: "service_charge", status: "not_charged", answer: null },
  ]);

  await copy.click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.split("\n")).toHaveLength(5);
  expect(copied).not.toContain("deposit");
  expect(copied).not.toContain("service charge");
  expect(copied).toContain("Is tax added");
  if (SHOTS) await card.screenshot({ path: `${SHOTS}/ask-1280-card.png` });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask-1280-overview.png`, fullPage: true });
});

test("at 320 a refused clipboard shows the questions selected for copying by hand", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });
  });
  const owner = await appUser("ask-phone");
  const wedding = await createWedding(owner);
  const vendorId = await candidate(owner, wedding, "vendor", "photographer", "Lens Example");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/${vendorId}`);

  const card = page.getByTestId("still-to-ask");
  await card.scrollIntoViewIfNeeded();
  // A photographer without a wedding date: which dates, overtime and travel, then the common three.
  await expect(card.getByTestId("still-to-ask-open").getByRole("listitem")).toHaveText([
    "Which dates do you have free?",
    "Is tax added, and on which costs?",
    "What does an extra hour cost if we run over?",
    "Are there travel or delivery fees?",
    "How much is the deposit, and when is it due?",
    "What happens if we cancel or change the date?",
  ]);
  await card.getByRole("button", { name: "Copy the questions" }).click();
  const area = card.getByLabel(
    "Your browser didn’t allow copying. Select this text and copy it yourself.",
  );
  await expect(area).toBeFocused();
  await expect(area).toHaveValue(/^1\. Which dates do you have free\?\n2\. Is tax added/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await axe(page, "[data-testid=still-to-ask]");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask-320-refused.png`, fullPage: true });
});

/** A pasted reply with its text, as INTAKE-1 and INTAKE-2 leave it. */
async function pastedItem(owner: TestUser, wedding: string, candidateId: string) {
  const bytes = new TextEncoder().encode(MESSAGE);
  const intent = await owner.client.rpc("create_intake_text_intent", {
    p_wedding: wedding,
    p_title: "Catering reply",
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
    p_parts: [{ kind: "message", label: "Message", body: MESSAGE }],
  });
  if (texts.error) throw new Error(texts.error.message);
  const item = await owner.client.rpc("create_intake_item", {
    p_wedding: wedding,
    p_document: doc,
    p_source: "paste",
    p_idempotency_key: randomUUID(),
    p_candidate: candidateId,
  });
  if (item.error) throw new Error(item.error.message);
  return item.data as string;
}

test("the review screen at 390: a quote line answers travel, a typed answer the deposit, one save", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  const owner = await appUser("ask-review");
  const wedding = await createWedding(owner, { date: "2027-09-11" });
  const vendorId = await candidate(owner, wedding, "vendor", "caterer", "Tideline Catering");
  const itemId = await pastedItem(owner, wedding, vendorId);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/to-check/${itemId}`);

  await page.getByLabel("What is it?").selectOption("quote");
  // Folded to one line: how many questions are left, and what the file answers so far.
  const section = page.getByTestId("review-still-to-ask");
  await expect(section).toContainText("8 questions for Tideline Catering");

  await page.getByLabel("Quote name").fill("Reply");
  await page.getByLabel("What is it for?").fill("Delivery");
  await page.getByLabel("Amount (USD)").fill("150");
  await expect(section.getByTestId("more-summary")).toHaveText(
    "Answered by this file: Travel or delivery",
  );
  await expect(section).toContainText("7 questions for Tideline Catering");

  await section.getByText("7 questions for Tideline Catering").click();
  await expect(section.getByTestId("review-ask-open").getByRole("listitem")).toHaveCount(7);
  await section.getByLabel("Deposit", { exact: true }).fill("50% to hold the date");
  await expect(section.getByTestId("more-summary")).toHaveText(
    "Answered by this file: Travel or delivery, Deposit",
  );
  await expect(section.getByTestId("review-ask-open").getByRole("listitem")).toHaveCount(6);
  await section.getByRole("button", { name: "Copy the questions" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.split("\n")).toHaveLength(6);
  expect(copied).not.toMatch(/deposit|delivery/i);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await axe(page, "[data-testid=review-still-to-ask]");
  if (SHOTS) await section.screenshot({ path: `${SHOTS}/ask-390-review.png` });

  await page.getByRole("button", { name: "Review and save" }).click();
  const summary = page.getByTestId("review-summary");
  await expect(summary).toContainText("Still to ask, deposit: 50% to hold the date.");
  await summary.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`/discover/${vendorId}`));
  expect(await answers(vendorId)).toEqual([
    { question: "deposit", status: "answered", answer: "50% to hold the date" },
  ]);
});
