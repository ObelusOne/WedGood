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

// GC-1 (ADR-076): the guest list's headcount by priority, following its filters, with the room at
// a chosen event, and "Use as guest target" for the couple only. GC-2: draft lists are retired, so
// their old links land on the guest list and nothing offers them. Drives the real app against the
// local stack. Every name is synthetic.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) throw new Error("CI must provide the local Supabase stack");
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

async function rpc<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * Ten guests and a guest target of 100: four Must invite, three Would like, three not set. A
 * Reception with room for 6 lists the first eight guests.
 */
async function fixture(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Tiers (example)", guests: 100 });
  const ids: string[] = [];
  for (let i = 1; i <= 10; i += 1) {
    ids.push(
      await rpc<string>(
        owner.client.rpc("create_guest", {
          p_wedding: w,
          p_guest: { name: `Tier Guest ${i}`, age_group: i === 1 ? "child" : "adult" },
        }),
      ),
    );
  }
  const priority = async (guests: string[], value: string) => {
    const rows = await withSuperuser(
      async (db) =>
        (await db.query("select id, version from public.guests where id = any($1)", [guests])).rows,
    );
    await rpc(
      owner.client.rpc("bulk_update_guests", {
        p_wedding: w,
        p_items: rows,
        p_action: "priority",
        p_value: value,
      }),
    );
  };
  await priority(ids.slice(0, 4), "must");
  await priority(ids.slice(4, 7), "want");
  const reception = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "reception", capacity: 6 },
    }),
  );
  await rpc(
    owner.client.rpc("set_event_guests", {
      p_wedding: w,
      p_event: reception,
      p_add: ids.slice(0, 8),
      p_remove: [],
    }),
  );
  return { owner, w, reception };
}

// Drawn above the list from the small breakpoint up and after it on phones; one shows at a time.
const summary = (page: Page) =>
  page.getByTestId(/^tier-summary(-after)?$/).filter({ visible: true });

async function openSummary(page: Page) {
  await summary(page).locator("summary").click();
  await expect(summary(page).getByTestId("tier-level").first()).toBeVisible();
}

test("counts the list at each priority level and follows the filters", async ({ page }) => {
  const f = await fixture("tiers-levels");
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.w}/guests`);

  // Closed, the summary still says the numbers at a glance.
  await expect(page.getByTestId("tier-glance")).toHaveText(
    "Must invite 4 · + Would like 7 · + Not set 10",
  );
  await openSummary(page);
  const levels = summary(page).getByTestId("tier-level");
  await expect(levels).toHaveCount(3);
  await expect(levels.nth(0)).toContainText("Must invite 4 guests");
  await expect(levels.nth(0)).toContainText("3 adults · 1 child");
  await expect(levels.nth(0)).toContainText("96 under your target of 100");
  await expect(levels.nth(2)).toContainText("+ Not set 10 guests");
  await expect(summary(page)).toContainText("Counting everyone on the list");
  // No event chosen: no room is claimed, and the summary says how to see one.
  await expect(summary(page).getByTestId("tier-room")).toHaveCount(0);

  // On the Reception's list: eight guests, against a room for six.
  await page.goto(`/app/${f.w}/guests?on=${f.reception}`);
  await expect(page.getByTestId("tier-glance")).toHaveText(
    "Must invite 4 · + Would like 7 · + Not set 8",
  );
  await openSummary(page);
  await expect(summary(page)).toContainText("Counting the guests your filters show");
  const rooms = summary(page).getByTestId("tier-room");
  await expect(rooms).toHaveCount(3);
  await expect(rooms.nth(0)).toHaveText("Reception: Fits, 2 to spare");
  await expect(rooms.nth(1)).toHaveText("Reception: Too small by 1");
  await expect(rooms.nth(2)).toHaveText("Reception: Too small by 2");
});

test("the couple can use a level as the guest target; a guest-list helper cannot", async ({
  page,
}) => {
  const f = await fixture("tiers-target");
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.w}/guests`);
  await openSummary(page);
  await summary(page).getByRole("button", { name: "Use 7 as guest target" }).click();
  await expect(summary(page).getByRole("status")).toHaveText("Your guest target is now 7.");
  const [row] = await withSuperuser(
    async (db) =>
      (await db.query("select target_guest_count from public.weddings where id = $1", [f.w])).rows,
  );
  expect(row.target_guest_count).toBe(7);
  await page.reload();
  await openSummary(page);
  const levels = summary(page).getByTestId("tier-level");
  await expect(levels.nth(1)).toContainText("Matches your guest target");
  // The level that already matches offers nothing; the others still do.
  await expect(levels.nth(1).getByRole("button")).toHaveCount(0);
  // Choosing another level moves the target there; no stale confirmation is left behind.
  await levels.nth(0).getByRole("button", { name: "Use 4 as guest target" }).click();
  await expect(levels.nth(0).getByRole("status")).toHaveText("Your guest target is now 4.");
  await expect(levels.nth(1)).toContainText("3 over your target of 4");
  await expect(levels.nth(1).getByRole("status")).toHaveCount(0);
  await expect(levels.nth(1).getByRole("button", { name: "Use 7 as guest target" })).toBeVisible();

  // An editor granted the guest list sees the figures but can't change the wedding's settings.
  const helper = await appUser("tiers-helper");
  const membership = await withSuperuser(
    async (db) =>
      (
        await db.query(
          "insert into public.memberships (wedding_id, user_id, role) values ($1, $2, 'editor') returning id",
          [f.w, helper.id],
        )
      ).rows[0].id as string,
  );
  const members = await rpc<Array<{ membership_id: string; version: number }>>(
    f.owner.client.rpc("list_members", { p_wedding: f.w }),
  );
  await rpc(
    f.owner.client.rpc("set_editor_grants", {
      p_membership: membership,
      p_areas: ["guests"],
      p_expected_version: members.find((m) => m.membership_id === membership)?.version,
    }),
  );
  await page.context().clearCookies();
  await signInViaUi(page, helper);
  await page.goto(`/app/${f.w}/guests`);
  await openSummary(page);
  await expect(summary(page).getByTestId("tier-level")).toHaveCount(3);
  await expect(summary(page).getByRole("button")).toHaveCount(0);
});

test("the summary reflows at 320px and passes axe, open and closed", async ({ page }) => {
  const f = await fixture("tiers-narrow");
  for (const [width, height] of [
    [320, 800],
    [1280, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    if (width === 320) await signInViaUi(page, f.owner);
    await page.goto(`/app/${f.w}/guests?on=${f.reception}`);
    await expect(summary(page)).toBeVisible();
    for (const open of [false, true]) {
      if (open) await openSummary(page);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations.map((v) => v.id)).toEqual([]);
    }
    await page.screenshot({
      path: `test-results/screenshots/gc1-tiers-${width}.png`,
      fullPage: true,
    });
  }
});

test("retired draft list links land on the guest list, and nothing offers draft lists", async ({
  page,
}) => {
  const f = await fixture("tiers-retired");
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, f.owner);
  for (const old of [
    "guests/drafts",
    `guests/drafts/${randomUUID()}`,
    `guests/drafts/compare?a=${randomUUID()}&b=all`,
  ]) {
    await page.goto(`/app/${f.w}/${old}`);
    await expect(page).toHaveURL(`/app/${f.w}/guests`);
    await expect(page.getByRole("heading", { level: 1, name: "Guest list" })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Draft lists" })).toHaveCount(0);
  // The selection bar's Change menu no longer offers draft lists.
  await page.getByRole("checkbox", { name: "Tier Guest 2" }).check();
  await page.getByRole("button", { name: /^Change / }).click();
  await expect(page.getByRole("menuitem", { name: "Events…" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /draft list/i })).toHaveCount(0);
});
