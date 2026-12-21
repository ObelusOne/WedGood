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

// VEN-2 part 3: needs in comparisons priced from tagged budget costs, rental items against the seating
// plan, and inclusions read from a website kept unconfirmed until checked.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for included-compare specs");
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
  const w = await createWedding(owner, { name: "Compare Needs", guests: 100 });
  const venue = (name: string, extra: Record<string, unknown> = {}) =>
    rpc<string>(
      owner.client.rpc("create_candidate_with_profile", {
        p_wedding: w,
        p_kind: "venue",
        p_category: "venue",
        p_name: name,
        ...extra,
      }),
    );
  const include = (candidate: string, need: string, status: string) =>
    rpc(
      owner.client.rpc("save_candidate_inclusion", {
        p_wedding: w,
        p_candidate: candidate,
        p_need: need,
        p_expected_version: 0,
        p_status: status,
      }),
    );
  return { owner, w, venue, include };
}

/** Runs a command from a website finding's "More actions for [need]" menu (menu or phone sheet). */
async function findingCommand(page: Page, need: string, command: string) {
  await page.getByRole("button", { name: `More actions for ${need}`, exact: true }).click();
  await page
    .getByRole("menuitem", { name: command })
    .or(page.getByRole("dialog").getByRole("button", { name: command, exact: true }))
    .click();
}

test("a comparison prices a need one venue leaves open from the tagged budget cost", async ({
  page,
}) => {
  const { owner, w, venue, include } = await setup("cmp-needs");
  const hill = await venue("Hill House");
  const barn = await venue("Old Barn");
  await include(hill, "food", "included");
  await include(barn, "food", "not_offered");
  const cat = await rpc<string>(
    owner.client.rpc("create_budget_category", { p_wedding: w, p_name: "Food" }),
  );
  await rpc(
    owner.client.rpc("create_budget_item", {
      p_wedding: w,
      p_category: cat,
      p_name: "Catering",
      p_amount_minor: 900_000,
    }),
  );
  await signIn(page, owner);

  // Tag the budget cost with the need it estimates, on the budget form.
  await page.goto(`/app/${w}/plan/budget`);
  await page.getByRole("button", { name: "More actions for Catering" }).click();
  await page.getByRole("menuitem", { name: "Edit cost" }).click();
  const tray = page.getByRole("dialog", { name: "Edit cost" });
  await tray.getByLabel("What does it cover?").selectOption("food");
  await tray.getByRole("button", { name: "Save changes" }).click();
  await expect(tray).toBeHidden();

  await page.goto(`/app/${w}/discover/venues/compare?ids=${hill}&ids=${barn}`);
  const table = page.getByTestId("side-by-side-table");
  const food = table.getByRole("row", { name: /^Food/ });
  await expect(food).toContainText("Included");
  await expect(food).toContainText("Not offered");
  await expect(food).toContainText("$9,000.00 from your budget (Catering)");
  const left = table.getByRole("row", { name: /^Left to arrange/ });
  await expect(left).toContainText("Nothing on this list");
  await expect(left).toContainText("About $9,000.00");
  await expect(left).toContainText("Least left to arrange");
});

test("rental items are checked against the seating plan, with suggestions when it matters", async ({
  page,
}) => {
  const { owner, w, venue, include } = await setup("cmp-tables");
  const hall = await venue("Rosewood Hall");
  const reception = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "other" },
    }),
  );
  await rpc(
    owner.client.rpc("choose_candidate", {
      p_wedding: w,
      p_candidate: hall,
      p_expected_version: 1,
      p_events: [reception],
    }),
  );
  const layout = await rpc<string>(
    owner.client.rpc("ensure_seating_layout", { p_wedding: w, p_event_id: reception }),
  );
  for (const label of ["A", "B", "C"]) {
    await rpc(
      owner.client.rpc("add_seating_table", {
        p_wedding: w,
        p_layout: layout,
        p_label: label,
        p_capacity: 8,
      }),
    );
  }
  await include(hall, "rentals", "included");
  await signIn(page, owner);
  await page.goto(`/app/${w}/discover/${hall}?tab=included`);

  const rentals = page.getByTestId("need-rentals");
  await expect(rentals.getByTestId("suggest-tables")).toContainText(
    "Your seating plan for Reception uses 3 tables. How many tables come with it?",
  );
  await rentals.getByRole("button", { name: "Add tables to Rentals" }).click();
  const tray = page.getByRole("dialog", { name: "Add an item to Rentals" });
  await expect(tray.getByLabel(/^Item/)).toHaveValue("Tables");
  await tray.getByLabel("How many").fill("2");
  await tray.getByRole("button", { name: "Add item" }).click();
  await expect(tray).toBeHidden();

  await expect(rentals).toContainText("1 short");
  await expect(rentals.getByTestId("suggest-tables")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Worth a check" })).toContainText(
    "Your seating plan for Reception uses 3 tables; Rosewood Hall includes 2. That's 1 short.",
  );
});

test("website findings wait in To check: kept, changed or removed, and an unreadable site says so", async ({
  page,
}) => {
  const { owner, w, venue } = await setup("cmp-web");
  const hall = await venue("Lakeside Lodge", { p_contact_website: "http://127.0.0.1/" });
  await rpc(
    owner.client.rpc("add_website_inclusions", {
      p_wedding: w,
      p_candidate: hall,
      p_found: [
        { need: "getting_ready", status: "included", evidence: "A bridal suite is complimentary" },
        { need: "florals", status: "included", evidence: "Florals are included" },
        { need: "bar", status: "extra", evidence: "Bar service for an additional fee" },
      ],
    }),
  );
  await signIn(page, owner);
  await page.goto(`/app/${w}/discover/${hall}?tab=included`);
  const toCheck = page.getByTestId("to-check");
  await expect(
    toCheck.getByRole("heading", { name: "To check from their website (3)" }),
  ).toBeVisible();
  await expect(page.getByTestId("included-summary")).toHaveText(
    "Nothing confirmed as covered yet.",
  );
  const suite = page.getByTestId("need-getting_ready");
  await expect(suite).toContainText("A bridal suite is complimentary");

  // An address inside the network is never read; the message doesn't say why.
  await page.getByRole("button", { name: "Read from their website" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "We couldn't read their website." }),
  ).toBeVisible();

  // Looks right: kept as it is, out of To check, its source one tap away and not in the note.
  await page.getByRole("button", { name: "Looks right: keep Getting-ready space" }).click();
  await expect(
    toCheck.getByRole("heading", { name: "To check from their website (2)" }),
  ).toBeVisible();
  await expect(toCheck).not.toContainText("Getting-ready space");
  await expect(page.getByTestId("included-summary")).toContainText(
    "Covers 1 need, offered, not booked yet.",
  );
  await expect(suite.getByText("A bridal suite is complimentary")).toBeHidden();
  await suite.getByText("From their website").click();
  await expect(suite.getByText("A bridal suite is complimentary")).toBeVisible();
  await suite.getByRole("button", { name: "Edit Getting-ready space" }).click();
  let tray = page.getByRole("dialog", { name: "Getting-ready space at Lakeside Lodge" });
  await expect(tray.getByLabel("Note")).toHaveValue("");
  await tray.getByRole("button", { name: "Close" }).click();

  // Only Looks right shows on a finding; Change and Remove sit in its menu (ADR-052).
  await expect(page.getByRole("button", { name: "Remove Flowers" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change Flowers" })).toHaveCount(0);

  // Remove: a wrong finding is cleared and goes back to Not set yet.
  await findingCommand(page, "Flowers", "Remove");
  await expect(
    toCheck.getByRole("heading", { name: "To check from their website (1)" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Set Flowers" })).toBeVisible();

  // Change: the tray shows what the site said; saving confirms it, and To check is gone.
  await findingCommand(page, "Bar and drinks", "Change");
  tray = page.getByRole("dialog", { name: "Bar and drinks at Lakeside Lodge" });
  await expect(tray).toContainText("Bar service for an additional fee");
  await tray.getByRole("button", { name: "Confirm and save" }).click();
  await expect(tray).toBeHidden();
  await expect(toCheck).toBeHidden();
  // Its price is unknown, never $0, and the cost strip says so.
  await expect(page.getByTestId("included-costs")).toContainText("1 price unknown");
  await expect(page.getByTestId("included-costs")).not.toContainText("$0");
});

test("the needs rows fit a phone and pass axe", async ({ page }) => {
  const { owner, w, venue, include } = await setup("cmp-axe");
  const hill = await venue("Hill House");
  const barn = await venue("Old Barn");
  await include(hill, "food", "included");
  await include(barn, "bar", "extra");
  await signIn(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${w}/discover/venues/compare?ids=${hill}&ids=${barn}`);
    await expect(page.getByText("Left to arrange").filter({ visible: true }).first()).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations).toEqual([]);
    await page.screenshot({
      path: `test-results/screenshots/compare-needs-${width}.png`,
      fullPage: true,
    });
  }
});
