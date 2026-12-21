import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  type TestUser,
} from "../integration/helpers";

// VEN-1: mark a venue as chosen (replacing another for the same event, passing the rest, adding a
// to-do), set a hold, and see it on My team apart from booked.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for choose specs");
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

async function signIn(page: Page, user: { email: string }) {
  await page.goto("/sign-in");
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

async function rpc<T>(
  p: PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T> {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

async function setup(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Choose Wedding", tz: "America/New_York" });
  const reception = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "other" },
    }),
  );
  const venue = (name: string) =>
    rpc<string>(
      owner.client.rpc("create_candidate", {
        p_wedding: w,
        p_kind: "venue",
        p_category: "venue",
        p_name: name,
      }),
    );
  const hill = await venue("Hill House");
  const barn = await venue("Old Barn");
  await venue("Glass Hall");
  await rpc(
    owner.client.rpc("choose_candidate", {
      p_wedding: w,
      p_candidate: barn,
      p_expected_version: 1,
      p_events: [reception],
    }),
  );
  return { owner, w, hill };
}

test("choosing a venue replaces the other choice, passes the rest and shows on My team", async ({
  page,
}) => {
  const { owner, w, hill } = await setup("choose");
  await signIn(page, owner);
  await page.goto(`/app/${w}/discover/${hill}?choose=1`);

  const tray = page.getByRole("dialog", { name: "Choose Hill House" });
  await expect(tray).toBeVisible();
  const reception = tray.getByRole("checkbox", { name: /Reception/ });
  await expect(reception).toBeChecked();
  await expect(tray).toContainText("Old Barn is chosen for this now");
  await expect(tray.getByRole("checkbox", { name: /Glass Hall/ })).toBeChecked();
  await expect(tray.getByRole("checkbox", { name: /^Old Barn/ })).toHaveCount(0);
  await expect(tray.getByRole("checkbox", { name: /Add a to-do/ })).toBeChecked();

  // Without "Replace it" the choice is refused and nothing changes.
  await tray.getByRole("button", { name: "Mark as chosen" }).click();
  await expect(tray.getByRole("alert")).toContainText("Another venue is already chosen");
  await tray.getByRole("checkbox", { name: /Replace it: Old Barn/ }).check();
  await tray.getByRole("button", { name: "Mark as chosen" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByText(/Marked as chosen\. Nothing is booked yet\./)).toBeVisible();

  const planning = page.getByRole("region", { name: "Next steps" });
  await expect(planning.getByTestId("chosen-summary")).toContainText("Chosen for: Reception");
  await expect(
    planning.getByRole("link", { name: "Make it the place for Reception" }),
  ).toBeVisible();
  // A chosen record's next step is the main button (FLOW-1), at the head of the record on every
  // section (RD-04A); Planning doesn't repeat it.
  await expect(
    page.getByTestId("record-header").getByRole("link", { name: "Record the booking" }),
  ).toBeVisible();
  await expect(planning.getByRole("link", { name: "Record the booking" })).toHaveCount(0);

  // The hold sits with the status at the head of the record and saves when a date is picked.
  const status = page.getByTestId("record-status");
  await status.getByRole("button", { name: "Status: Chosen" }).click();
  const planningTray = page.getByRole("dialog", { name: "Planning for Hill House" });
  await expect(planningTray.getByRole("button", { name: /Save hold date/ })).toHaveCount(0);
  await planningTray.getByLabel("Holding your date until").fill("2099-03-01");
  await expect(planningTray).toBeHidden();
  await expect(status.getByText("Held until Mar 1, 2099")).toBeVisible();
  // Enter saves a changed date; it never clears the hold through the Clear hold button.
  await status.getByRole("button", { name: "Status: Chosen" }).click();
  await planningTray.getByLabel("Holding your date until").fill("2099-04-01");
  await planningTray.getByLabel("Holding your date until").press("Enter");
  await expect(planningTray).toBeHidden();
  await expect(status.getByText("Held until Apr 1, 2099")).toBeVisible();
  await planning.screenshot({ path: "test-results/screenshots/choose-planning.png" });

  await page.goto(`/app/${w}/vendors`);
  const chosen = page.getByRole("region", { name: "Chosen, not booked yet" });
  await expect(chosen.getByRole("link", { name: "Hill House", exact: true })).toBeVisible();
  await expect(chosen).toContainText("Held until Apr 1, 2099");
  await expect(
    chosen.getByRole("link", { name: "Record the booking for Hill House" }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/choose-my-team.png", fullPage: true });
  await expect(page.getByRole("region", { name: "Booked", exact: true })).toContainText(
    "Nothing booked yet",
  );
  await expect(
    page.getByRole("region", { name: "Still to choose" }).getByRole("link", { name: /^Venue/ }),
  ).toHaveCount(0);

  // The others were passed and a to-do was added; nothing was sent.
  await page.goto(`/app/${w}/discover/venues?stage=declined`);
  await expect(page.getByRole("link", { name: "Glass Hall" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Old Barn" })).toHaveCount(0);
  await page.goto(`/app/${w}/discover/venues?stage=considering`);
  await expect(page.getByRole("link", { name: "Old Barn" }).first()).toBeVisible();
  await page.goto(`/app/${w}/discover/${hill}?tab=todos`);
  await expect(page.getByText("Let the other venues know you chose Hill House")).toBeVisible();
});

test("the choose tray fits a phone and passes axe", async ({ page }) => {
  const { owner, w, hill } = await setup("choose-axe");
  await signIn(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${w}/discover/${hill}?choose=1`);
    await expect(page.getByRole("dialog", { name: "Choose Hill House" })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations).toEqual([]);
    await page.screenshot({ path: `test-results/screenshots/choose-tray-${width}.png` });
  }
});
