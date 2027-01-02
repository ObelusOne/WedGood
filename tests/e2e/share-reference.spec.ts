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

// RD-07B: Share, packages and the coordinator handoff, driven against the real local Supabase
// stack including private storage. Synthetic data only; no message is ever sent.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for package specs");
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

async function rpc<T>(user: TestUser, fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await user.client.rpc(fn, args);
  if (r.error) throw new Error(`${fn}: ${r.error.message}`);
  return r.data as T;
}

async function join(wedding: string, role: "partner" | "editor" | "viewer", label: string) {
  const user = await appUser(label);
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,$3)", [
      wedding,
      user.id,
      role,
    ]),
  );
  return user;
}

const WIDE = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

/**
 * Synthetic wedding: a Reception with two agenda items (one carrying a contact), a $9,000 venue fee
 * estimate, and a $3,000 florist booking that is then cancelled with the settlement unknown, so the
 * financial package has to say the amount is not confirmed (RD-01A).
 */
async function fixture(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, {
    name: "Alex & Morgan (Example)",
    date: "2027-06-12",
    tz: "America/New_York",
    guests: 80,
    location: "Hudson Valley",
    budgetMinor: 2_500_000,
  });
  const event = await rpc<string>(owner, "create_event", {
    p_wedding: wedding,
    p_event: { name: "Reception", kind: "reception" },
  });
  for (const [i, title] of ["Guests arrive", "Dinner service"].entries()) {
    await rpc(owner, "create_timeline_item", {
      p_wedding: wedding,
      p_event: event,
      p_title: title,
      p_starts_at: new Date(Date.UTC(2027, 5, 12, 20, 0) + i * 3_600_000).toISOString(),
      p_responsible_label: "Coordinator",
      p_contact: i === 0 ? "Pat 555-0142" : null,
    });
  }
  const category = await rpc<string>(owner, "create_budget_category", {
    p_wedding: wedding,
    p_name: "Venue",
  });
  await rpc(owner, "create_budget_item", {
    p_wedding: wedding,
    p_category: category,
    p_name: "Venue fee",
    p_amount_minor: 900_000,
  });
  const florals = await rpc<string>(owner, "create_budget_item", {
    p_wedding: wedding,
    p_category: category,
    p_name: "Table flowers",
    p_amount_minor: 300_000,
  });
  const candidate = await rpc<string>(owner, "create_candidate", {
    p_wedding: wedding,
    p_kind: "vendor",
    p_category: "florist",
    p_name: "Bloom Studio",
  });
  const commitment = await rpc<string>(owner, "book_commitment", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_candidate_version: 1,
    p_title: "Bloom Studio",
    p_amount_minor: 300_000,
    p_allocations: [{ itemId: florals, amountMinor: 300_000 }],
    p_installments: [{ dueOn: "2027-03-01", amountMinor: 300_000, label: "Balance" }],
    p_confirmed: true,
  });
  const version = await withSuperuser(
    async (db) =>
      (await db.query("select version from public.commitments where id=$1", [commitment])).rows[0]
        .version as number,
  );
  await rpc(owner, "cancel_commitment", {
    p_wedding: wedding,
    p_commitment: commitment,
    p_expected_version: version,
    p_owed_unknown: true,
    p_reason: "Plans changed",
  });
  return { owner, wedding, event };
}

/** Preview and create one package through the real screens; returns its id. */
async function makePackage(page: Page, wedding: string, preset: string, recipient: string) {
  const q = new URLSearchParams({
    preset,
    customized: "1",
    preview: "1",
    recipient,
  });
  q.append("formats", "pdf");
  q.append("formats", "csv");
  await page.goto(`/app/${wedding}/plan/packages/new?${q.toString()}`);
  await page.getByRole("button", { name: "Create package" }).click();
  await page.waitForURL(/\/plan\/packages\/[0-9a-f-]{36}$/);
  return new URL(page.url()).pathname.split("/").at(-1) as string;
}

const sha = async (page: Page, url: string) =>
  createHash("sha256")
    .update(await (await page.request.get(url)).body())
    .digest("hex");

const snapshotText = (id: string) =>
  withSuperuser(
    async (db) =>
      (await db.query("select snapshot::text as v from public.packages where id=$1", [id])).rows[0]
        .v as string,
  );

/** The centre of an element resolves to it or a descendant, with no scrolling and inside the view. */
async function reachableWithoutScrolling(page: Page, locator: ReturnType<Page["locator"]>) {
  const box = await locator.boundingBox();
  expect(box, "has a box").not.toBeNull();
  const vp = page.viewportSize();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp!.height);
  const hit = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (el === top || el.contains(top));
  });
  expect(hit, "not covered").toBe(true);
}

async function clean(page: Page, name: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((x) => `${name}: ${x.id}`)).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${name} overflow`).toBeLessThanOrEqual(0);
}

test("Share starts with who it is for and the latest copies, with downloads and the stale state in reach", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { owner, wedding, event } = await fixture("sh-first");
  await signInViaUi(page, owner);
  await makePackage(page, wedding, "caterer", "Bloom Catering");
  await makePackage(page, wedding, "financial", "Maple Planning");
  // Only the caterer copy reads the agenda, so only it is out of date.
  await rpc(owner, "create_timeline_item", {
    p_wedding: wedding,
    p_event: event,
    p_title: "Last dance",
    p_starts_at: "2027-06-13T02:00:00Z",
  });

  await page.setViewportSize(PHONE);
  await page.goto(`/app/${wedding}/share`);
  await expect(page.getByRole("heading", { name: "Make a package for" })).toBeVisible();
  const recipients = page.getByTestId("share-recipients");
  await expect(recipients.getByRole("link")).toHaveCount(6);
  const recent = page.getByTestId("recent-packages");
  // With copies already made, the newest comes first and its download is on the first screen.
  await reachableWithoutScrolling(
    page,
    recent.getByRole("link", { name: /^Download PDF/ }).first(),
  );
  await recipients.getByRole("link", { name: /^Caterer brief/ }).scrollIntoViewIfNeeded();
  await expect(recipients.getByRole("link", { name: /^Caterer brief/ })).toBeInViewport();
  await expect(recent.getByRole("listitem")).toHaveCount(2);
  const financial = recent.getByRole("listitem").filter({ hasText: "Maple Planning" });
  const caterer = recent.getByRole("listitem").filter({ hasText: "Bloom Catering" });
  await expect(financial).toContainText("Current");
  await expect(caterer).toContainText("Out of date");
  await expect(caterer.getByRole("link", { name: /^Make a fresh copy/ })).toBeVisible();
  await expect(financial.getByRole("link", { name: /^Make a fresh copy/ })).toHaveCount(0);
  await expect(caterer.getByRole("link", { name: /^Download PDF/ })).toHaveAttribute(
    "href",
    /download\?format=pdf$/,
  );
  // Handoffs stay on this page, and the recent copies lead to every package (ADR-080: no Packages
  // card repeating the menu).
  await expect(page.getByRole("heading", { name: "Coordinator handoffs" })).toBeVisible();
  await expect(page.getByRole("link", { name: "See all packages" })).toHaveAttribute(
    "href",
    `/app/${wedding}/plan/packages`,
  );
  await expect(page.getByRole("list", { name: "Share tools" })).toHaveCount(0);

  for (const size of [{ width: 320, height: 640 }, WIDE]) {
    await page.setViewportSize(size);
    await page.goto(`/app/${wedding}/share`);
    await expect(page.getByTestId("recent-packages")).toBeVisible();
    await clean(page, `share@${size.width}`);
  }

  // The chooser is a compact list of recipients with the whole row as the link.
  await page.setViewportSize(PHONE);
  await page.goto(`/app/${wedding}/plan/packages/new`);
  const rows = page.getByTestId("package-recipients").getByRole("link");
  await expect(rows).toHaveCount(6);
  await reachableWithoutScrolling(page, rows.nth(2));
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  expect(height).toBeLessThan(1500);
  await clean(page, "chooser@390");
});

test("two recipients get different packages, each stating what it leaves out", async ({ page }) => {
  test.setTimeout(120_000);
  const { owner, wedding } = await fixture("sh-two");
  await signInViaUi(page, owner);
  await page.setViewportSize(WIDE);

  // Caterer: schedule and headcount, no money anywhere.
  await page.goto(
    `/app/${wedding}/plan/packages/new?preset=caterer&customized=1&preview=1&recipient=Bloom+Catering&formats=pdf&formats=csv`,
  );
  const review = page.getByTestId("package-review");
  await expect(review.getByTestId("review-money")).toContainText("not included");
  await expect(review.getByTestId("review-included")).toContainText("Schedule");
  await expect(review.getByTestId("review-included")).not.toContainText("Budget");
  const left = review.getByTestId("review-left-out");
  await expect(left).toContainText("Not chosen:");
  await expect(left).toContainText("Budget, Bookings and payments");
  await expect(left).toContainText("Guest names, addresses and contact details");
  await expect(left).toContainText("Contact details on schedule items");
  // The exact preview shows the agenda, with the contact left out.
  await expect(page.getByText("Dinner service").first()).toBeVisible();
  await expect(page.getByText("555-0142")).toHaveCount(0);
  await expect(page.getByText("Venue fee")).toHaveCount(0);
  await expect(page.getByText(/\$\d/)).toHaveCount(0);
  // From the top of the preview the create step is one jump away.
  await page.getByRole("link", { name: "Go to Create package" }).click();
  await expect(page.getByRole("button", { name: "Create package" })).toBeInViewport();
  await page.getByRole("button", { name: "Create package" }).click();
  await page.waitForURL(/\/plan\/packages\/[0-9a-f-]{36}$/);
  const catererUrl = page.url();
  const catererId = new URL(catererUrl).pathname.split("/").at(-1) as string;
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Caterer brief");
  await expect(page.getByText("for Bloom Catering").first()).toBeVisible();
  await expect(page.getByTestId("package-review")).toContainText(
    "not included. These files state no",
  );
  // The preview, the files and the stored snapshot agree: no money in any of them.
  const csv = await (await page.request.get(`${catererUrl}/download?format=csv`)).text();
  const stored = await snapshotText(catererId);
  for (const text of [csv, stored]) {
    expect(text).toContain("Dinner service");
    expect(text).not.toContain("Venue fee");
    expect(text).not.toContain("Bloom Studio");
    expect(text).not.toMatch(/\$\d/);
    expect(text).not.toContain("555-0142");
    expect(text).not.toContain("Cancellation amount not confirmed");
  }

  // Financial: money is in, and the unknown cancellation is stated, never a bill.
  await page.goto(
    `/app/${wedding}/plan/packages/new?preset=financial&customized=1&preview=1&recipient=Maple+Planning&formats=pdf&formats=csv`,
  );
  const money = page.getByTestId("package-review");
  await expect(money.getByTestId("review-money")).toContainText(
    "included. Budget and payment records",
  );
  await expect(money.getByTestId("review-left-out")).toContainText("Schedule");
  await expect(page.getByText(/Cancellation amount not confirmed/).first()).toBeVisible();
  await expect(page.getByText("Dinner service")).toHaveCount(0);
  await page.getByRole("button", { name: "Create package" }).click();
  await page.waitForURL(/\/plan\/packages\/[0-9a-f-]{36}$/);
  const financialUrl = page.url();
  const financialId = new URL(financialUrl).pathname.split("/").at(-1) as string;
  await expect(page.getByText("for Maple Planning").first()).toBeVisible();
  const financialCsv = await (await page.request.get(`${financialUrl}/download?format=csv`)).text();
  const financialStored = await snapshotText(financialId);
  for (const text of [financialCsv, financialStored]) {
    expect(text).toContain("Cancellation amount not confirmed");
    expect(text).toContain("held for a cancelled booking");
    expect(text).not.toContain("Dinner service");
  }
  expect(financialId).not.toBe(catererId);

  // Both are listed, each for its own reader.
  await page.goto(`/app/${wedding}/plan/packages`);
  await expect(page.getByText("Bloom Catering").first()).toBeVisible();
  await expect(page.getByText("Maple Planning").first()).toBeVisible();
});

test("changing the sections updates the review before anything is made", async ({ page }) => {
  test.setTimeout(120_000);
  const { owner, wedding } = await fixture("sh-change");
  await signInViaUi(page, owner);
  await page.setViewportSize(PHONE);
  await page.goto(
    `/app/${wedding}/plan/packages/new?preset=caterer&customized=1&preview=1&recipient=Bloom+Catering&formats=pdf`,
  );
  // The review is first; the form is one tap away and keeps what was chosen.
  const details = page.getByTestId("package-details");
  await expect(page.getByTestId("package-review")).toBeVisible();
  await expect(details.getByRole("checkbox", { name: /^Budget/ })).toBeHidden();
  await reachableWithoutScrolling(page, details.getByText("Change the sections or details"));
  await details.getByText("Change the sections or details").click();
  await expect(details.getByRole("checkbox", { name: /^Budget/ })).not.toBeChecked();
  await expect(details.getByRole("checkbox", { name: /^Schedule/ })).toBeChecked();
  await details.getByRole("checkbox", { name: /^Budget/ }).check();
  await details.getByRole("button", { name: "Update preview" }).click();

  await expect(page.getByTestId("review-money")).toContainText("included. Budget and payment");
  await expect(page.getByTestId("review-included")).toContainText("Budget");
  await expect(page.getByTestId("review-left-out")).not.toContainText("Budget,");
  await expect(page.getByText("Cancellation amount not confirmed").first()).toBeVisible();
  // Nothing was made by previewing.
  const n = await withSuperuser(
    async (db) =>
      (
        await db.query("select count(*)::int as v from public.packages where wedding_id=$1", [
          wedding,
        ])
      ).rows[0].v as number,
  );
  expect(n).toBe(0);
  await clean(page, "preview@390");
});

test("a changed plan names what moved, offers a fresh copy, and leaves the old copy exactly as it was", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { owner, wedding, event } = await fixture("sh-stale");
  await signInViaUi(page, owner);
  await page.setViewportSize(PHONE);
  const oldId = await makePackage(page, wedding, "caterer", "Bloom Catering");
  const oldUrl = page.url();

  // Current: Download is on the first screen and tappable.
  await expect(page.getByTestId("package-freshness")).toContainText("still matches");
  await reachableWithoutScrolling(page, page.getByRole("link", { name: /^Download PDF/ }));
  await reachableWithoutScrolling(page, page.getByRole("link", { name: /^Download CSV/ }));
  const pdf = await sha(page, `${oldUrl}/download?format=pdf`);
  const csv = await sha(page, `${oldUrl}/download?format=csv`);
  const stored = await snapshotText(oldId);

  await rpc(owner, "create_timeline_item", {
    p_wedding: wedding,
    p_event: event,
    p_title: "Last dance",
    p_starts_at: "2027-06-13T02:00:00Z",
  });
  await page.reload();
  const freshness = page.getByTestId("package-freshness");
  await expect(freshness).toContainText("Schedule has changed.");
  await expect(freshness).toContainText("unchanged and show the plan as it was");
  await expect(page.getByText("Last dance")).toHaveCount(0);
  // Download and the path to a fresh copy are both reachable on the first screen.
  await reachableWithoutScrolling(page, page.getByRole("link", { name: /^Download PDF/ }));
  await expect(page.getByRole("link", { name: "Make a fresh copy" })).toBeVisible();
  await clean(page, "package-stale@390");

  // The fresh copy starts from the same recipient and sections, and shows the new agenda item.
  await page.getByRole("link", { name: "Make a fresh copy" }).click();
  await page.getByTestId("package-details").getByText("Change the sections or details").click();
  await expect(page.getByLabel("Prepared for")).toHaveValue("Bloom Catering");
  await expect(page.getByRole("checkbox", { name: /^Schedule/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /^Budget/ })).not.toBeChecked();
  await expect(page.getByText("Last dance").first()).toBeVisible();
  await page.getByRole("button", { name: "Create package" }).click();
  await page.waitForURL(/\/plan\/packages\/[0-9a-f-]{36}$/);
  const newId = new URL(page.url()).pathname.split("/").at(-1) as string;
  expect(newId).not.toBe(oldId);
  await expect(page.getByTestId("package-freshness")).toContainText("still matches");
  await expect(page.getByText("Last dance").first()).toBeVisible();

  // The old copy is still there, still stale, and byte for byte the same.
  expect(await sha(page, `${oldUrl}/download?format=pdf`)).toBe(pdf);
  expect(await sha(page, `${oldUrl}/download?format=csv`)).toBe(csv);
  expect(await snapshotText(oldId)).toBe(stored);
  await page.goto(oldUrl);
  await expect(page.getByTestId("package-freshness")).toContainText("Schedule has changed.");
  await expect(page.getByText("Last dance")).toHaveCount(0);

  // Both are in the list; only the older one offers a fresh copy.
  await page.goto(`/app/${wedding}/plan/packages`);
  await expect(page.getByText("Out of date")).toHaveCount(1);
  await expect(page.getByRole("link", { name: /^Make a fresh copy/ })).toHaveCount(1);
});

test("removing or demoting a partner ends their access to copies, and the owner's files are unchanged", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { owner, wedding } = await fixture("sh-revoke");
  await signInViaUi(page, owner);
  const id = await makePackage(page, wedding, "caterer", "Bloom Catering");
  const detail = `/app/${wedding}/plan/packages/${id}`;
  const before = await sha(page, `${detail}/download?format=pdf`);

  const partner = await join(wedding, "partner", "sh-partner");
  await page.context().clearCookies();
  await signInViaUi(page, partner);
  await page.goto(`/app/${wedding}/share`);
  await expect(page.getByTestId("recent-packages")).toContainText("Bloom Catering");
  expect((await page.request.get(`${detail}/download?format=pdf`)).status()).toBe(200);

  // Demoted to editor: no recipients, no recent copies, no download.
  await withSuperuser((db) =>
    db.query("update public.memberships set role='editor' where wedding_id=$1 and user_id=$2", [
      wedding,
      partner.id,
    ]),
  );
  await page.goto(`/app/${wedding}/share`);
  await expect(page.getByTestId("share-recipients")).toHaveCount(0);
  await expect(page.getByTestId("recent-packages")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Coordinator handoffs" })).toBeVisible();
  expect((await page.request.get(`${detail}/download?format=pdf`)).status()).toBe(404);
  expect((await page.goto(detail))?.status()).toBe(404);

  // Removed altogether: the workspace itself is closed to them.
  await withSuperuser((db) =>
    db.query("delete from public.memberships where wedding_id=$1 and user_id=$2", [
      wedding,
      partner.id,
    ]),
  );
  expect((await page.request.get(`${detail}/download?format=pdf`)).status()).toBe(404);
  expect((await page.goto(detail))?.status()).toBe(404);

  await page.context().clearCookies();
  await signInViaUi(page, owner);
  expect(await sha(page, `${detail}/download?format=pdf`)).toBe(before);
});

test("the coordinator handoff offers a dated copy, shows the latest one, and hides both when printed or for a viewer", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { owner, wedding, event } = await fixture("sh-handoff");
  await signInViaUi(page, owner);
  await page.setViewportSize(PHONE);

  // Wedding day still leads to the handoff.
  await page.goto(`/app/${wedding}/plan/day-of/${event}`);
  await page.getByRole("link", { name: "Printable coordinator handoff" }).click();
  await expect(page).toHaveURL(new RegExp(`/plan/day-of/${event}/handoff$`));
  await expect(page.getByText("It lists no guest names and no budget.")).toBeVisible();
  const copy = page.getByTestId("handoff-copy");
  await expect(copy).toContainText("This page is live");
  await expect(copy).toContainText("stays as it was when you made it");
  await expect(page.getByTestId("recent-packages")).toHaveCount(0);

  await page.getByRole("link", { name: "Make a coordinator package" }).click();
  await expect(page).toHaveURL(/plan\/packages\/new\?preset=coordinator/);
  await page.getByLabel("Prepared for").fill("Maple Planning");
  await page.getByRole("button", { name: "Preview package" }).click();
  await expect(page.getByTestId("review-left-out")).toContainText("Budget");
  await page.getByRole("button", { name: "Create package" }).click();
  await page.waitForURL(/\/plan\/packages\/[0-9a-f-]{36}$/);

  await page.goto(`/app/${wedding}/plan/day-of/${event}/handoff`);
  const latest = page.getByTestId("recent-packages");
  await expect(latest).toContainText("Maple Planning");
  await expect(latest).toContainText("Current");
  await expect(latest.getByRole("link", { name: /^Download PDF/ })).toBeVisible();
  await rpc(owner, "create_timeline_item", {
    p_wedding: wedding,
    p_event: event,
    p_title: "Last dance",
    p_starts_at: "2027-06-13T02:00:00Z",
  });
  await page.reload();
  await expect(latest).toContainText("Out of date");
  await expect(latest.getByRole("link", { name: /^Make a fresh copy/ })).toBeVisible();
  // The live page shows the new item; the dated copy does not.
  await expect(page.getByText("Last dance").first()).toBeVisible();

  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("handoff-copy")).toBeHidden();
  await expect(page.getByTestId("recent-packages")).toBeHidden();
  await expect(page.getByText("Dinner service").first()).toBeVisible();
  // The workspace chrome is not part of the printed handoff.
  await expect(page.getByRole("navigation", { name: "Workspace" })).toHaveCount(0);
  await page.emulateMedia({ media: "screen" });

  for (const size of [{ width: 320, height: 640 }, WIDE]) {
    await page.setViewportSize(size);
    await page.goto(`/app/${wedding}/plan/day-of/${event}/handoff`);
    await expect(page.getByTestId("handoff-copy")).toBeVisible();
    await clean(page, `handoff@${size.width}`);
  }

  // A viewer reads the handoff and is offered no copy.
  const viewer = await join(wedding, "viewer", "sh-viewer");
  await page.context().clearCookies();
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/plan/day-of/${event}/handoff`);
  await expect(page.getByText("Dinner service").first()).toBeVisible();
  await expect(page.getByTestId("handoff-copy")).toHaveCount(0);
  await expect(page.getByTestId("recent-packages")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /coordinator package/i })).toHaveCount(0);
});
