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

// INTAKE-7 (ADR-082): a contract's reading fills Record a booking, a receipt's fills Record a
// payment, each with its source; nothing is booked or paid until the couple confirms in those
// flows. Fixture provider (recorded answers for the committed samples), real local stack.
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

/**
 * A wedding with reading on and saved records. Readings name records r1, r2, … in name order, so
 * the names are chosen to put each sample's record in its place.
 */
async function setup(records: { name: string; kind: "venue" | "vendor"; category: string }[]) {
  const owner = await appUser("contract-e2e");
  const wedding = await createWedding(owner, { date: "2027-09-11", guests: 120 });
  const on = await owner.client.rpc("set_reading_enabled", { p_wedding: wedding, p_enabled: true });
  if (on.error) throw new Error(on.error.message);
  const ids: string[] = [];
  for (const r of records) {
    const { data, error } = await owner.client.rpc("create_candidate", {
      p_wedding: wedding,
      p_kind: r.kind,
      p_category: r.category,
      p_name: r.name,
    });
    if (error) throw new Error(error.message);
    ids.push(data as string);
  }
  return { owner, wedding, ids };
}

async function book(owner: TestUser, wedding: string, candidate: string, amount: number) {
  const { data, error } = await owner.client.rpc("book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "Booking",
    p_amount_minor: amount,
    p_allocations: [],
    p_installments: [],
    p_confirmed: true,
    p_idempotency_key: randomUUID(),
    p_new_cost: { categoryName: "Vendors", name: "Booking" },
  });
  if (error) throw new Error(error.message);
  return data as string;
}

async function upload(page: Page, wedding: string, name: string, type: string) {
  await page.goto(`/app/${wedding}/discover/to-check?addFromFile=1`);
  const tray = page.getByRole("dialog", { name: "Add from a file or message" });
  await tray
    .getByLabel("Choose files")
    .setInputFiles([{ name, mimeType: type, buffer: readFileSync(join(CONTENT, name)) }]);
  await tray.getByRole("button", { name: "Add to To check" }).click();
  await expect(tray).toBeHidden();
}

async function itemFor(wedding: string, title: string): Promise<string> {
  const id = await withSuperuser(async (db) => {
    const r = await db.query(
      "select i.id from public.intake_items i join public.documents d on d.id = i.document_id where i.wedding_id=$1 and d.title=$2",
      [wedding, title],
    );
    return r.rows[0].id as string;
  });
  await expect
    .poll(
      () =>
        withSuperuser(async (db) => {
          const r = await db.query(
            "select status from public.extraction_runs where intake_item_id=$1 order by started_at desc limit 1",
            [id],
          );
          return (r.rows[0]?.status as string | undefined) ?? "none";
        }),
      { timeout: 20_000 },
    )
    .toBe("ready");
  return id;
}

const ledger = (wedding: string) =>
  withSuperuser(async (db) => {
    const r = await db.query(
      `select (select count(*)::int from public.commitments where wedding_id=$1) as commitments,
              (select count(*)::int from public.payments where wedding_id=$1) as payments`,
      [wedding],
    );
    return r.rows[0] as { commitments: number; payments: number };
  });

test("a contract at 1280 by keyboard: figures with sources, then Record a booking filled in and still asking", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  // The recording names the florist r3, its place in the samples' list. This wedding numbers its
  // records by name, so the florist goes first: the guess must follow the name, not the place.
  const { owner, wedding, ids } = await setup([
    { name: "Harbour Hall Example", kind: "venue", category: "venue" },
    { name: "Lens & Light Example", kind: "vendor", category: "photographer" },
    { name: "Bloom Example Florals", kind: "vendor", category: "florist" },
  ]);
  const florist = ids[2]!;
  await signInViaUi(page, owner);
  await upload(page, wedding, "florist-contract.pdf", "application/pdf");
  const id = await itemFor(wedding, "florist-contract");

  await page.goto(`/app/${wedding}/discover/to-check/${id}`);
  await expect(page.getByLabel("What is it?")).toHaveValue("contract");
  await expect(page.getByLabel("Whose is it?")).toHaveValue(`saved:${florist}`);
  const terms = page.getByTestId("review-terms");
  await expect(terms.getByRole("heading", { name: "From the contract" })).toBeVisible();
  await expect(terms).toContainText("Total$3,400.00");
  await expect(terms).toContainText("Balance dueAugust 28, 2027");
  await expect(terms).toContainText("The file’s signature line looks empty.");
  await expect(terms).not.toContainText(/\bsigned\b(?! or)/i);
  // Short cancellation terms fill the Still to ask answer, with where they are.
  await expect(page.getByLabel("Cancellation", { exact: true })).toHaveValue(
    "The deposit is non-refundable. Cancelling within 30 days of the event forfeits the full total.",
  );
  const from = terms.getByRole("button", { name: "From page 1" }).first();
  await from.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("source-highlight")).toBeFocused();
  await expect(page.getByTestId("review-keep-note")).toContainText(
    "with these figures filled in. Nothing is booked until you check them and confirm there.",
  );
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/contract-review-1280.png`, fullPage: true });

  await page.getByRole("button", { name: "Review and save" }).click();
  await page.getByTestId("review-summary").getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/discover/${florist}/book\\?document=[0-9a-f-]{36}&reading=[0-9a-f-]{36}`),
  );
  const notes = page.getByTestId("contract-handover");
  await expect(notes.getByRole("heading", { name: "From your contract" })).toBeVisible();
  await expect(notes.getByTestId("contract-handover-filled")).toContainText(
    "Total: $3,400.00Page 1: “Total: $3,400”",
  );
  await expect(notes.getByTestId("contract-handover-signature")).toContainText(
    "signature line looks empty",
  );
  await expect(page.getByLabel(/^Total you're committing to/)).toHaveValue("3400");
  await expect(page.getByLabel(/^Amount due/).nth(0)).toHaveValue("1000");
  await expect(page.getByLabel("Label").nth(0)).toHaveValue("Deposit");
  await expect(page.getByLabel("Due date 1")).toHaveValue("");
  await expect(page.getByLabel(/^Amount due/).nth(1)).toHaveValue("2400");
  await expect(page.getByLabel("Due date 2")).toHaveValue("2027-08-28");
  // Money paid, the date signed and the confirmation are the couple's to enter.
  await expect(page.getByLabel(/^Amount paid/)).toHaveValue("");
  await expect(page.getByLabel("Date signed or agreed")).toHaveValue("");
  await expect(page.getByLabel(/signed or explicitly agreed/)).not.toBeChecked();
  // The offered cost name counts before anything is typed.
  await expect(page.getByText("Give the new budget cost a name.")).toHaveCount(0);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/contract-book-1280.png`, fullPage: true });

  // Recording without the confirmation is refused, and nothing is booked.
  await page.getByLabel("Due date 1").fill("2026-12-30");
  await page.getByRole("button", { name: "Record booking", exact: true }).click();
  await expect(page.getByText(/Please check the highlighted details/)).toBeVisible();
  expect(await ledger(wedding)).toEqual({ commitments: 0, payments: 0 });

  const confirm = page.getByLabel(/signed or explicitly agreed/);
  await confirm.focus();
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "Record booking", exact: true }).click();
  await page.waitForURL(/\/plan\/budget\/bookings\/[0-9a-f-]{36}$/);
  const saved = await withSuperuser(async (db) => {
    const r = await db.query(
      `select c.amount_minor::int as amount,
              (select count(*)::int from public.payment_installments i where i.commitment_id=c.id) as rows,
              (select count(*)::int from public.payments p where p.wedding_id=c.wedding_id) as paid
         from public.commitments c where c.wedding_id=$1`,
      [wedding],
    );
    return r.rows;
  });
  expect(saved).toEqual([{ amount: 340000, rows: 2, paid: 0 }]);
});

test("a contract that doesn't add up at 390: flagged, a date by rule left blank, a signature only described", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { owner, wedding, ids } = await setup([
    { name: "Harbour Hall Example", kind: "venue", category: "venue" },
  ]);
  await signInViaUi(page, owner);
  await upload(page, wedding, "venue-contract.pdf", "application/pdf");
  const id = await itemFor(wedding, "venue-contract");
  await page.goto(`/app/${wedding}/discover/to-check/${id}`);
  const terms = page.getByTestId("review-terms");
  await expect(terms.getByTestId("review-terms-flags")).toContainText(
    "The payments add up to $11,500.00, but the total is $12,000.00 ($500.00 less).",
  );
  await expect(terms).toContainText(
    "A signature appears on the file. That describes the file only",
  );
  // Terms longer than an answer are not cut short into one.
  await expect(page.getByLabel("Cancellation", { exact: true })).toHaveValue("");
  await noSidewaysScroll(page);
  await axe(page);

  await page.getByRole("button", { name: "Review and save" }).click();
  await page.getByTestId("review-summary").getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`/discover/${ids[0]}/book\\?document=`));
  const flags = page.getByTestId("contract-handover-flags");
  await expect(flags).toContainText("($500.00 less)");
  await expect(flags).toContainText("is due by a rule, not a date: “30 days before the event”");
  await expect(page.getByLabel("Label").nth(2)).toHaveValue("Balance, 30 days before the event");
  await expect(page.getByLabel("Due date 3")).toHaveValue("");
  await expect(page.getByTestId("schedule-total")).toContainText("$500.00 has no due date yet");
  await expect(page.getByLabel(/signed or explicitly agreed/)).not.toBeChecked();
  await noSidewaysScroll(page);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/contract-flags-390.png`, fullPage: true });
  expect(await ledger(wedding)).toEqual({ commitments: 0, payments: 0 });
});

test("a receipt at 320: Record a payment filled in with the last four only, recorded only when asked", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  // r1 Harbour, r2 the photographer; both booked.
  const { owner, wedding, ids } = await setup([
    { name: "Harbour Hall Example", kind: "venue", category: "venue" },
    { name: "Lens & Light Example", kind: "vendor", category: "photographer" },
  ]);
  await book(owner, wedding, ids[0]!, 1_200_000);
  const photos = await book(owner, wedding, ids[1]!, 500_000);
  await signInViaUi(page, owner);
  await upload(page, wedding, "receipt-full-number.txt", "text/plain");
  const id = await itemFor(wedding, "receipt-full-number");

  await page.goto(`/app/${wedding}/discover/to-check/${id}`);
  await expect(page.getByLabel("What is it?")).toHaveValue("receipt");
  const terms = page.getByTestId("review-terms");
  await expect(terms).toContainText("Amount paid$1,200.00");
  await expect(terms).toContainText("How it was paidMastercard ending 4444");
  await expect(terms).not.toContainText("5555");
  // Dated after today (the sample is dated March 15, 2027): flagged, not filled.
  await expect(terms.getByTestId("review-terms-flags")).toContainText("which hasn't happened yet");
  await noSidewaysScroll(page);
  await axe(page);

  await page.getByRole("button", { name: "Review and save" }).click();
  await page.getByTestId("review-summary").getByRole("button", { name: "Save" }).click();
  // The tray takes recordPayment off the address as it opens, so it may already be gone; the open
  // tray below is what shows the handover worked.
  await expect(page).toHaveURL(
    new RegExp(
      `/plan/budget/bookings/${photos}\\?(?:recordPayment=1&)?document=[0-9a-f-]{36}&reading=`,
    ),
  );
  const tray = page.getByRole("dialog", { name: "Record a payment or refund" });
  await expect(tray.getByTestId("receipt-handover")).toContainText("From your receipt");
  await expect(tray.getByLabel(/^Amount/)).toHaveValue("1200");
  // Money in the file's words is never masked; only long card or account numbers are.
  await expect(tray.getByTestId("receipt-handover")).toContainText("“Amount paid: $1,200.00”");
  await expect(tray.getByLabel("How you paid")).toHaveValue("Mastercard ending 4444");
  await expect(tray.getByLabel("Date the money moved")).toHaveValue("");
  await expect(tray).not.toContainText("5555");
  await noSidewaysScroll(page);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/receipt-tray-320.png`, fullPage: true });
  expect(await ledger(wedding)).toEqual({ commitments: 2, payments: 0 });

  await tray.getByLabel("Date the money moved").fill("2026-12-20");
  await tray.getByRole("button", { name: "Record this" }).click();
  await expect(page.getByText("Payment recorded.")).toBeVisible();
  const paid = await withSuperuser(async (db) => {
    const r = await db.query(
      "select amount_minor::int as amount, method_label as method, commitment_id from public.payments where wedding_id=$1",
      [wedding],
    );
    return r.rows;
  });
  expect(paid).toEqual([
    { amount: 120000, method: "Mastercard ending 4444", commitment_id: photos },
  ]);
});
