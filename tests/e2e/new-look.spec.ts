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

// The "New look" prototype of To check: sample files only, and nothing is saved.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for the prototype spec");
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

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

/** Nothing the prototype does reaches the wedding's records. */
async function nothingSaved(wedding: string) {
  const r = await withSuperuser((db) =>
    db.query(
      `select (select count(*)::int from public.candidates where wedding_id=$1) as records,
              (select count(*)::int from public.proposals where wedding_id=$1) as quotes`,
      [wedding],
    ),
  );
  expect(r.rows[0]).toEqual({ records: 0, quotes: 0 });
}

test("a quote at 1280 by keyboard: the answer first, See where, fix a price, a save that saves nothing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const owner = await appUser("new-look");
  const wedding = await createWedding(owner, { date: "2027-09-11", guests: 120 });
  await signInViaUi(page, owner);

  await page.goto(`/app/${wedding}/discover/new-look`);
  await expect(page.getByRole("heading", { level: 1, name: "New from your files" })).toBeVisible();
  await expect(page.getByText("Sample files. Nothing here is saved.")).toBeVisible();
  const rows = page.getByTestId("new-look-list").getByRole("listitem");
  await expect(rows).toHaveCount(7);
  await expect(rows.first()).toContainText("About $26,620 for your 120 guests");
  await expect(rows.nth(2)).toContainText("3 packages, $95 to $160 a guest");
  await axe(page);

  await page.getByRole("link", { name: "Look over Cedar Lodge Example" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Cedar Lodge Example" })).toBeVisible();
  const estimate = page.getByTestId("new-look-estimate");
  await expect(estimate).toContainText("About $26,620 for your 120 guests");
  await expect(estimate).toContainText("not a booking");
  await page.getByText("How it adds up").click();
  const addsUp = page.getByTestId("new-look-adds-up");
  await expect(addsUp).toContainText(/Service charge22% of Dinner(See where)?\$3,828/);
  await page.getByRole("button", { name: "See where the file says Service charge" }).press("Enter");
  const mark = page.getByTestId("new-look-mark");
  await expect(mark).toHaveText("Service charge: 22% on food and beverage.");
  await expect(mark).toBeFocused();
  await expect(page.getByText("Your 120 meets the minimum")).toBeVisible();
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/new-look-quote-1280.png`, fullPage: true });

  // Fix something opens what can be wrong in place; the estimate follows as you type.
  const fix = page.getByRole("button", { name: "Fix something" });
  await fix.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Name")).toBeFocused();
  await page.getByLabel("Price per guest").fill("150");
  await expect(estimate).toContainText("About $27,400");
  await page.getByLabel("Price per guest").fill("");
  await expect(estimate).toContainText("At least $4,000");
  await page.getByLabel("Price per guest").fill("150");
  await axe(page);
  await page.getByRole("button", { name: "Done fixing" }).click();
  await expect(page.getByRole("button", { name: "Fix something" })).toBeFocused();

  await page.getByRole("button", { name: "Save to your venues" }).click();
  const saved = page.getByTestId("new-look-saved");
  await expect(
    saved.getByRole("heading", { name: "Cedar Lodge Example would be in your venues" }),
  ).toBeFocused();
  await expect(saved).toContainText("about $27,400 for your 120 guests");
  await expect(saved).toContainText("Prototype: nothing was saved.");
  await axe(page);
  await nothingSaved(wedding);

  // The next file: a saved venue, where a differing value is a choice that keeps the saved one.
  await saved.getByRole("link", { name: "Next: Harbour Hall Example" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Harbour Hall Example" })).toBeVisible();
  const conflict = page.getByRole("radiogroup", {
    name: "Seated guests: you saved 150, the file says 180",
  });
  await expect(conflict.getByRole("radio", { name: "Keep 150" })).toBeChecked();
  // Who provides what is What's included, in its own statuses; a rule is Good to know, inside it.
  const needs = page.getByTestId("new-look-needs");
  await expect(needs.getByRole("listitem").first()).toContainText("FoodTheirs only");
  await expect(needs).toContainText("you can't bring your own caterer");
  await expect(page.getByTestId("new-look-to-know")).toContainText("Music has to end by 11:00 pm.");
  await axe(page);
  await page.getByRole("button", { name: "Save to this venue" }).click();
  const preview = page.getByTestId("new-look-record-preview");
  await expect(preview).toContainText("On Harbour Hall Example's page");
  await expect(preview).toContainText("Good to know");
  await expect(preview).toContainText("Music has to end by 11:00 pm.");
  await expect(page.getByTestId("new-look-saved")).toContainText("Seated guests would stay 150.");
  await axe(page);
  await nothingSaved(wedding);
});

test("a contract and a receipt at 390 keep their review, then say what opens next", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const owner = await appUser("new-look-contract");
  const wedding = await createWedding(owner, { date: "2027-09-11", guests: 120 });
  await signInViaUi(page, owner);

  await page.goto(`/app/${wedding}/discover/new-look/bloom-contract`);
  await expect(page.getByRole("heading", { name: "From the contract" })).toBeVisible();
  const terms = page.getByTestId("new-look-glance");
  await expect(terms).toContainText("Total$3,400");
  await expect(terms).toContainText("Balance$2,400, due August 28, 2027");
  await expect(terms).toContainText("This describes the file; nothing is marked signed");
  // Corrected where it is recorded, so the card offers no Fix something.
  await expect(page.getByRole("button", { name: "Fix something" })).toHaveCount(0);
  await noSidewaysScroll(page);
  await axe(page);
  await page.getByRole("button", { name: "Save and record the booking" }).click();
  const saved = page.getByTestId("new-look-saved");
  await expect(
    saved.getByRole("heading", { name: "Record a booking would open next" }),
  ).toBeFocused();
  await expect(saved).toContainText("Nothing is booked until you confirm there.");
  await axe(page);

  await saved.getByRole("link", { name: "Next: Lens & Light Example" }).click();
  await expect(page.getByRole("heading", { name: "From the receipt" })).toBeVisible();
  await expect(page.getByTestId("new-look-glance")).toContainText("Mastercard ending 4444");
  await expect(page.getByTestId("new-look-glance")).not.toContainText("5555");
  await expect(page.getByText("That date hasn't happened yet: check it")).toBeVisible();
  await page.getByRole("button", { name: "Save and record the payment" }).click();
  await expect(
    page.getByRole("heading", { name: "Record a payment would open next" }),
  ).toBeFocused();
  await expect(page.getByTestId("new-look-saved")).toContainText("never moves money");
  await noSidewaysScroll(page);
  await nothingSaved(wedding);
});

test("notes at 320: a few plain questions, a live preview, nothing sideways, nothing saved", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const owner = await appUser("new-look-notes");
  const wedding = await createWedding(owner, { date: "2027-09-11", guests: 120 });
  await signInViaUi(page, owner);

  await page.goto(`/app/${wedding}/discover/new-look/tideline-catering`);
  await expect(page.getByTestId("new-look-package")).toHaveCount(3);
  await expect(page.getByTestId("new-look-package").first()).toContainText("About $11,400");
  await noSidewaysScroll(page);
  await axe(page);
  // On a phone the file is a tap away, and See where opens it at the words.
  await expect(page.getByTestId("new-look-file")).toBeHidden();
  await page.getByRole("button", { name: "See where the file says Gold" }).click();
  await expect(page.getByTestId("new-look-mark")).toBeFocused();

  await page.goto(`/app/${wedding}/discover/new-look/willow-barn`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Notes from the Willow Barn visit" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save this venue" }).click();
  await expect(page.getByLabel("Who is it?")).toBeFocused();
  await expect(page.getByText("Give it a name, such as Willow Barn.")).toBeVisible();
  await page.getByLabel("Who is it?").fill("Willow Barn");
  await page.getByLabel("What did they quote?").fill("9000");
  await page.getByLabel("How many guests can it hold?").fill("150");
  await page.getByText("Chairs", { exact: true }).click();
  await page.getByRole("radio", { name: "Bring your own" }).check({ force: true });
  await page.getByLabel("Good to know").fill("Out by 10:30 pm\nNo confetti");
  const preview = page.getByTestId("new-look-preview");
  await expect(preview).toContainText("About $9,000");
  await expect(preview).toContainText("Holds 150: fits your 120");
  await expect(preview).toContainText("FoodNot offered");
  await expect(preview).toContainText("Bring your own caterer.");
  await expect(preview).toContainText("Included: Chairs");
  await expect(preview.getByTestId("new-look-preview-to-know").getByRole("listitem")).toHaveText([
    "Out by 10:30 pm",
    "No confetti",
  ]);
  await noSidewaysScroll(page);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/new-look-notes-320.png`, fullPage: true });
  await page.getByRole("button", { name: "Save Willow Barn" }).click();
  await expect(
    page.getByRole("heading", { name: "Willow Barn would be in your venues" }),
  ).toBeFocused();
  await noSidewaysScroll(page);
  await nothingSaved(wedding);
});
