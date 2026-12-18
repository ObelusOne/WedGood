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

// VEN-2 part 2: needs-based My team. A venue that includes food stops the caterer prompt, a need a
// decided venue offers only at extra cost is listed with the reason, the couple can mark needs as
// handled or not needed, and clashing coverage is pointed out.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for needs specs");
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
  const w = await createWedding(owner, { name: "Needs Wedding" });
  const make = (name: string, kind: string, category: string) =>
    rpc<string>(
      owner.client.rpc("create_candidate", {
        p_wedding: w,
        p_kind: kind,
        p_category: category,
        p_name: name,
      }),
    );
  const hall = await make("Rosewood Hall", "venue", "venue");
  const fern = await make("Fern Catering", "vendor", "caterer");
  const choose = (id: string) =>
    rpc(
      owner.client.rpc("choose_candidate", {
        p_wedding: w,
        p_candidate: id,
        p_expected_version: 1,
      }),
    );
  const include = (need: string, status: string) =>
    rpc(
      owner.client.rpc("save_candidate_inclusion", {
        p_wedding: w,
        p_candidate: hall,
        p_need: need,
        p_expected_version: 0,
        p_status: status,
      }),
    );
  return { owner, w, hall, fern, choose, include };
}

test("a venue that includes food stops the caterer prompt; extras and your own answers show", async ({
  page,
}) => {
  const { owner, w, hall, choose, include } = await setup("needs-flow");
  await choose(hall);
  await include("food", "included");
  await include("bar", "extra");
  await signIn(page, owner);
  await page.goto(`/app/${w}/vendors`);

  const open = page.getByRole("region", { name: "Still to choose" });
  await expect(open.getByRole("link", { name: /Photographer/ })).toBeVisible();
  // Fern Catering is saved but the chosen venue covers food, so no caterer is suggested.
  await expect(open.getByRole("link", { name: /Caterer/ })).toHaveCount(0);
  await expect(
    open.getByRole("link", { name: /Bar and drinks.*Rosewood Hall offers it at extra cost/ }),
  ).toBeVisible();

  const needs = page.getByRole("region", { name: "Every need" });
  await needs.getByText("Show every need").click();
  await expect(needs.getByTestId("every-need-food")).toContainText(
    "Chosen, not booked: Rosewood Hall",
  );
  await expect(needs.getByRole("button", { name: "Change Food" })).toHaveCount(0);

  await needs.getByRole("button", { name: "Change Flowers" }).click();
  const tray = page.getByRole("dialog", { name: "Flowers" });
  await tray.getByRole("radio", { name: /We’ll handle it|We'll handle it/ }).check();
  await tray.getByLabel("Note").fill("Grandma's garden");
  await tray.getByRole("button", { name: "Save" }).click();
  await expect(tray).toBeHidden();
  await expect(open.getByRole("link", { name: /Florist/ })).toHaveCount(0);
  // The list stays open after saving.
  await expect(page.getByTestId("every-need-florals")).toContainText(
    "You’re handling it · Grandma's garden",
  );

  // Needed again: the florist prompt comes back.
  await page.getByRole("button", { name: "Change Flowers" }).click();
  await page
    .getByRole("dialog", { name: "Flowers" })
    .getByRole("radio", { name: /We still need it/ })
    .check();
  await page.getByRole("dialog", { name: "Flowers" }).getByRole("button", { name: "Save" }).click();
  await expect(open.getByRole("link", { name: /Florist/ })).toBeVisible();
});

test("must-use-theirs clashing with another choice is pointed out on My team and the record", async ({
  page,
}) => {
  const { owner, w, hall, fern, choose, include } = await setup("needs-warn");
  await choose(hall);
  await choose(fern);
  await include("food", "must_use");
  await signIn(page, owner);
  await page.goto(`/app/${w}/vendors`);
  const warnings = page.getByRole("region", { name: "Worth a check" });
  await expect(warnings).toContainText(
    "Rosewood Hall (chosen) says you must use its own food, but Fern Catering is also chosen for it.",
  );
  await warnings.getByRole("link", { name: "See what’s included" }).click();
  await expect(page).toHaveURL(`/app/${w}/discover/${hall}?tab=included`);
  await expect(page.getByRole("region", { name: "Worth a check" })).toContainText("Fern Catering");
  await page.goto(`/app/${w}/discover/${fern}?tab=included`);
  await expect(page.getByRole("region", { name: "Worth a check" })).toContainText("Rosewood Hall");
});

test("My team with needs fits a phone and passes axe", async ({ page }) => {
  const { owner, w, hall, fern, choose, include } = await setup("needs-axe");
  await choose(hall);
  await choose(fern);
  await include("food", "must_use");
  await include("getting_ready", "not_offered");
  await signIn(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${w}/vendors`);
    await page.getByText("Show every need").click();
    await expect(page.getByTestId("every-need-food")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations).toEqual([]);
    await page.screenshot({ path: `test-results/screenshots/needs-${width}.png`, fullPage: true });
  }
});
