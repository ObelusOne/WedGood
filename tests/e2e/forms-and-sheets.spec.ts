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
import { addNew } from "./guest-add";

// RF-02E: sheets and forms. Drives the real app against the real local Supabase stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for form specs");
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

/** The viewport's bottom edge and a control's box, once the sheet has finished sliding in. */
async function inView(page: Page, locator: ReturnType<Page["locator"]>) {
  await expect(async () => {
    const box = await locator.boundingBox();
    const height = page.viewportSize()?.height ?? 0;
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(height);
  }).toPass({ timeout: 5000 });
}

for (const size of [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
]) {
  test(`${size.width}px: the main action and Cancel stay in view in Add a guest and Add a venue`, async ({
    page,
  }) => {
    const owner = await appUser("sheet-pinned");
    const wedding = await createWedding(owner, { name: "Pinned footer" });
    await page.setViewportSize(size);
    await signInViaUi(page, owner);

    // Add a guest, with the optional part opened so the fields run past the screen.
    await page.goto(`/app/${wedding}/guests`);
    await addNew(page, "Add a guest");
    const guest = page.getByRole("dialog", { name: "Add a guest" });
    await guest.getByText("Add more details", { exact: true }).click();
    await inView(page, guest.getByRole("button", { name: "Add guest" }));
    await inView(page, guest.getByRole("button", { name: "Cancel" }));
    await guest.getByLabel("Tags").scrollIntoViewIfNeeded();
    await inView(page, guest.getByRole("button", { name: "Add guest" }));
    await guest.getByRole("button", { name: "Cancel" }).click();
    await expect(guest).toBeHidden();

    // Add a venue: Save no longer starts below the visible area.
    await page.goto(`/app/${wedding}/discover/venues`);
    await page.getByRole("button", { name: "Add a venue" }).first().click();
    const venue = page.getByRole("dialog", { name: "Add a venue" });
    await inView(page, venue.getByRole("button", { name: "Save" }));
    await inView(page, venue.getByRole("button", { name: "Cancel" }));
    await venue.getByRole("button", { name: "Add more details now" }).click();
    await venue.getByText("Price you were quoted").click();
    await venue.getByRole("textbox", { name: "Pricing note" }).scrollIntoViewIfNeeded();
    await inView(page, venue.getByRole("button", { name: "Save" }));

    // With the keyboard up the sheet is lifted above it; a short viewport is the same shape.
    await page.setViewportSize({ width: size.width, height: 360 });
    await venue.getByLabel("Amount").focus();
    await inView(page, venue.getByRole("button", { name: "Save" }));
    await inView(page, venue.getByRole("button", { name: "Cancel" }));
  });
}

test("Add a guest asks for a name first; the rest is folded under Add more details", async ({
  page,
}) => {
  const owner = await appUser("sheet-guest");
  const wedding = await createWedding(owner, { name: "Required first" });
  await page.setViewportSize({ width: 390, height: 844 });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests`);
  await addNew(page, "Add a guest");
  const tray = page.getByRole("dialog", { name: "Add a guest" });

  // Only the name shows; one guest has no card to fold, and the household is not the first field.
  await expect(tray.getByLabel(/^Name/)).toBeVisible();
  await expect(tray.getByLabel("Email")).toBeHidden();
  // The household search is always in view (ADR-071).
  await expect(tray.getByRole("button", { name: /^Household \(optional\)/ })).toBeVisible();
  await expect(tray.getByRole("button", { name: "Guest 1" })).toHaveCount(0);

  // A closed group says what is in it.
  const more = tray.getByTestId("more-details").first();
  await more.getByText("Add more details", { exact: true }).click();
  await more.getByLabel("Email").fill("kit@example.test");
  await more.getByLabel("Phone").fill("+1 555 010 4000");
  await more.getByText("Add more details", { exact: true }).click();
  await expect(more.getByTestId("more-summary")).toHaveText("Filled in: Email, Phone");

  // The adult-or-child choice is a radio group named by its question, and submits with the form.
  await more.getByText("Add more details", { exact: true }).click();
  const age = more.getByRole("radiogroup", { name: "Adult or child" });
  await expect(age.getByRole("radio")).toHaveCount(3);
  await expect(age.getByRole("radio", { name: "Not set" })).toBeChecked();
  await age.getByRole("radio", { name: "Not set" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(age.getByRole("radio", { name: "Adult" })).toBeChecked();
  await age.getByText("Child", { exact: true }).click();
  await expect(age.getByRole("radio", { name: "Child" })).toBeChecked();

  await tray.getByLabel(/^Name/).fill("Kit Example");
  await tray.getByRole("button", { name: "Add guest" }).click();
  await expect(page.getByText("1 guest added.")).toBeVisible();
  const saved = await withSuperuser(
    async (db) =>
      (
        await db.query<{ age_group: string | null; email: string | null }>(
          "select age_group, email from public.guests where wedding_id=$1 and full_name=$2",
          [wedding, "Kit Example"],
        )
      ).rows[0],
  );
  expect(saved?.age_group).toBe("child");
  expect(saved?.email).toBe("kit@example.test");
});

test("an amount shows its currency inside the field, and a short choice is a segmented field", async ({
  page,
}) => {
  const owner = await appUser("sheet-price");
  const wedding = await createWedding(owner, { name: "Price units", cur: "EUR" });
  await page.setViewportSize({ width: 390, height: 844 });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/venues`);
  await page.getByRole("button", { name: "Add a venue" }).first().click();
  const tray = page.getByRole("dialog", { name: "Add a venue" });
  await tray.getByLabel(/^Name/).fill("Garden House");
  await tray.getByRole("button", { name: "Add more details now" }).click();

  // The currency comes from the wedding, and the unit is part of the field's description.
  await tray.getByText("Price you were quoted").click();
  const amount = tray.getByLabel("Amount");
  await expect(amount).toHaveAccessibleDescription(/€/);
  await expect(tray.getByText("€", { exact: true })).toBeVisible();
  await amount.fill("8500");

  // Units for counts sit inside the field too.
  await tray.getByText("Guests", { exact: true }).click();
  await expect(tray.getByLabel("Max guests")).toHaveAccessibleDescription(/guests/);

  // Two choices and "not set": a radio group, named by its question, no dropdown.
  const basis = tray.getByRole("radiogroup", { name: "How is that priced?" });
  await expect(basis.getByRole("radio")).toHaveCount(3);
  await expect(tray.getByRole("combobox", { name: "How is that priced?" })).toHaveCount(0);
  await basis.getByText("Per guest", { exact: true }).click();
  await expect(basis.getByRole("radio", { name: "Per guest" })).toBeChecked();

  await tray.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/discover\/[0-9a-f-]{36}/);
  // Per guest was saved: the record shows the amount per guest, in euros.
  await expect(page.getByText(/€\s?8,500/).first()).toBeVisible();
  await expect(page.getByText(/per guest/i).first()).toBeVisible();

  await expect(
    new AxeBuilder({ page }).include("main").disableRules(["color-contrast"]).analyze(),
  ).resolves.toMatchObject({ violations: [] });
});

test("a short note is plain text: a formatted note opens as its text and is saved without formatting", async ({
  page,
}) => {
  const owner = await appUser("sheet-note");
  const wedding = await createWedding(owner, { name: "Plain notes" });
  const seeded = await owner.client.rpc("commit_guest_import", {
    p_wedding: wedding,
    p_rows: [{ name: "Noted Guest" }],
    p_idempotency_key: `seed-${randomUUID()}`,
  });
  expect(seeded.error).toBeNull();
  // A note saved before the change, with formatting.
  await withSuperuser(async (db) => {
    await db.query(
      `insert into public.guest_private_details (guest_id, wedding_id, dietary)
         select id, wedding_id, $2 from public.guests where wedding_id=$1 and full_name='Noted Guest'
       on conflict (guest_id) do update set dietary = excluded.dietary`,
      [wedding, "@wedgood:note:1:<b>No nuts</b><br>Vegetarian"],
    );
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests`);
  await page.getByRole("link", { name: "Noted Guest" }).click();
  await page.getByRole("button", { name: "Edit guest" }).click();
  const tray = page.getByRole("dialog", { name: "Edit guest" });
  await tray.getByText("Private details", { exact: true }).click();
  const dietary = tray.getByRole("textbox", { name: "Dietary needs or allergies" });
  await expect(dietary).toHaveJSProperty("tagName", "TEXTAREA");
  await expect(dietary).toHaveValue("No nuts\nVegetarian");
  await dietary.fill("No nuts\nVegetarian\nNo shellfish");
  await tray.getByRole("button", { name: "Save changes" }).click();
  await expect(tray).toBeHidden();
  const stored = await withSuperuser(
    async (db) =>
      (
        await db.query<{ dietary: string | null }>(
          "select d.dietary from public.guests g join public.guest_private_details d on d.guest_id = g.id where g.wedding_id=$1 and g.full_name='Noted Guest'",
          [wedding],
        )
      ).rows[0]?.dietary,
  );
  expect(stored).toBe("No nuts\nVegetarian\nNo shellfish");
});

test("the venue status sheet explains saving once and shows Saved beside the field", async ({
  page,
}) => {
  const owner = await appUser("sheet-autosave");
  const wedding = await createWedding(owner, { name: "Autosave" });
  await page.setViewportSize({ width: 390, height: 844 });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/discover/venues`);
  await page.getByRole("button", { name: "Add a venue" }).first().click();
  const add = page.getByRole("dialog", { name: "Add a venue" });
  await add.getByLabel(/^Name/).fill("Garden House");
  await add.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/discover\/[0-9a-f-]{36}/);
  const id = page.url().match(/\/discover\/([0-9a-f-]{36})/)?.[1];
  await page.goto(`/app/${wedding}/discover/${id}`);
  await page
    .getByTestId("record-status")
    .getByRole("button", { name: /^Status:/ })
    .click();
  const planning = page.getByRole("dialog", { name: /^Planning for / });
  // The sheet says once that changes save as they are made; no field repeats it.
  await expect(planning.getByText("Each change saves as you make it.")).toHaveCount(1);
  await expect(planning.getByText(/Saves when you pick/)).toHaveCount(0);
  // Each field that saves itself carries its own live "Saved" mark (the hold date only on a saved venue).
  expect(await planning.getByTestId("saved-mark").count()).toBeGreaterThanOrEqual(2);
});
