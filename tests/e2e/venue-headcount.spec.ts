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

// ADR-076 (amending PATH-3): a venue an event is held at is checked against the largest of those
// events' guest lists, any other venue against the guest target, and the check says which; the
// venue page shows each event's list and each priority level; side by side checks every venue
// against the same target; members who can't see the guest list keep the target and see no lists
// or counts. Drives the real app against the local stack. Every name is synthetic.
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
 * Ten guests and a guest target of 100. Two events with unusual names, so a page that leaks their
 * counts is easy to catch: "Quokka dinner" lists six guests, "Zebra party" all ten. Four guests are
 * Must invite and three Would like. Venues seat 8, 12 and nothing; no event is held anywhere yet.
 */
async function fixture(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Headcount (example)", guests: 100 });
  const ids: string[] = [];
  for (let i = 1; i <= 10; i += 1) {
    ids.push(
      await rpc<string>(
        owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name: `Guest ${i}` } }),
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
  const event = async (name: string, guests: string[]) => {
    const id = await rpc<string>(
      owner.client.rpc("create_event", { p_wedding: w, p_event: { name, kind: "other" } }),
    );
    await rpc(
      owner.client.rpc("set_event_guests", {
        p_wedding: w,
        p_event: id,
        p_add: guests,
        p_remove: [],
      }),
    );
    return id;
  };
  const quokka = await event("Quokka dinner", ids.slice(0, 6));
  const zebra = await event("Zebra party", ids);
  const venue = (name: string, seated: number | null) =>
    rpc<string>(
      owner.client.rpc("create_candidate", {
        p_wedding: w,
        p_kind: "venue",
        p_category: "venue",
        p_name: name,
        ...(seated !== null && { p_seated_capacity: seated }),
      }),
    );
  const small = await venue("Small Barn", 8);
  const roomy = await venue("Roomy Hall", 12);
  const unknown = await venue("Mystery Manor", null);
  /** Holds an event at a venue, through the same call the event page uses. */
  const holdAt = async (eventId: string, candidate: string) => {
    const rows = await withSuperuser(
      async (db) =>
        (
          await db.query("select version from public.event_locations where event_id = $1", [
            eventId,
          ])
        ).rows,
    );
    await rpc(
      owner.client.rpc("set_event_location", {
        p_wedding: w,
        p_event: eventId,
        p_expected_version: rows[0]?.version ?? 0,
        p_candidate: candidate,
        p_update_agenda: false,
      }),
    );
  };
  return { owner, w, quokka, zebra, small, roomy, unknown, holdAt };
}

test("a venue no event is held at is checked against the guest target, with every list's fit shown", async ({
  page,
}) => {
  const f = await fixture("hc-target");
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, f.owner);

  await page.goto(`/app/${f.w}/discover/${f.small}`);
  await expect(page.getByTestId("how-it-compares")).toContainText("Fit: Below guest target");
  await expect(page.getByText("Seats 8, fewer than your 100 guests")).toBeVisible();

  await page.goto(`/app/${f.w}/discover/${f.small}?tab=spaces`);
  await expect(page.getByTestId("seats-headcount")).toHaveText(
    "Seats 92 fewer than your 100 guests.",
  );
  const fits = page.getByTestId("guest-list-fits");
  await expect(fits.getByRole("heading", { name: "Your guest lists" })).toBeVisible();
  const items = fits.getByTestId("guest-list-fit");
  // Each event's list in event order, then the whole list by priority, each added in turn.
  await expect(items).toHaveCount(5);
  await expect(items.nth(0)).toContainText("Quokka dinner · 6 guests");
  await expect(items.nth(0)).toContainText("Fits, 2 to spare");
  await expect(items.nth(1)).toContainText("Zebra party · 10 guests");
  await expect(items.nth(1)).toContainText("Too small by 2");
  await expect(items.nth(2)).toContainText("Must invite · 4 guests");
  await expect(items.nth(3)).toContainText("+ Would like · 7 guests");
  await expect(items.nth(3)).toContainText("Fits, 1 to spare");
  await expect(items.nth(4)).toContainText("+ Not set · 10 guests");
  await expect(fits).not.toContainText("(held here)");
});

test("a venue an event is held at is checked against that event's list, and says so", async ({
  page,
}) => {
  const f = await fixture("hc-event");
  await f.holdAt(f.quokka, f.small);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, f.owner);

  // Six guests fit a barn of 8: no alert, a fit line that is met, and the event's list is named.
  await page.goto(`/app/${f.w}/discover/${f.small}?tab=spaces`);
  await expect(page.getByTestId("seats-headcount")).toHaveText(
    "Seats the 6 on the guest list for Quokka dinner.",
  );
  await expect(page.getByTestId("guest-list-fit").nth(0)).toContainText(
    "Quokka dinner (held here) · 6 guests",
  );
  await page.goto(`/app/${f.w}/discover/${f.small}`);
  await expect(page.getByText(/fewer than/)).toHaveCount(0);
  await expect(page.getByTestId("how-it-compares")).toContainText("Fit: Meets 1 of 1 check");

  // Holding the larger event there too makes the same barn too small: the largest list wins.
  await f.holdAt(f.zebra, f.small);
  await page.goto(`/app/${f.w}/discover/${f.small}`);
  await expect(
    page.getByText("Seats 8, fewer than the 10 on the guest list for Zebra party"),
  ).toBeVisible();
  await expect(page.getByTestId("how-it-compares")).toContainText("Fit: Below event's list");
  await page.goto(`/app/${f.w}/discover/${f.small}?tab=spaces`);
  await expect(page.getByTestId("seats-headcount")).toHaveText(
    "Seats 2 fewer than the 10 on the guest list for Zebra party.",
  );

  // The venue list says it too; the other venues stay on the guest target.
  await page.goto(`/app/${f.w}/discover/venues`);
  // The row is drawn for each layout, one of them hidden.
  await expect(page.getByText("Below event's list").filter({ visible: true })).toHaveCount(1);
});

test("a venue with no capacity entered is not known to fit any list", async ({ page }) => {
  const f = await fixture("hc-unknown");
  await f.holdAt(f.quokka, f.unknown);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.w}/discover/${f.unknown}?tab=spaces`);
  const items = page.getByTestId("guest-list-fit");
  await expect(items).toHaveCount(5);
  for (let i = 0; i < 5; i += 1) await expect(items.nth(i)).toContainText("No capacity entered");
  await expect(page.getByText(/Fits, /)).toHaveCount(0);
  await page.goto(`/app/${f.w}/discover/${f.unknown}`);
  await expect(page.getByText(/fewer than/)).toHaveCount(0);
});

test("side by side checks every venue against the same target and shows every list for each", async ({
  page,
}) => {
  const f = await fixture("hc-compare");
  // Even with an event held at one of them, the comparison stays on the guest target.
  await f.holdAt(f.zebra, f.small);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.w}/discover/venues/compare?ids=${f.small},${f.roomy}`);

  await expect(page.getByText("short of your target").first()).toBeVisible();
  await expect(page.getByRole("row", { name: /Seated dinner/ })).toContainText(
    "Your guest target is 100.",
  );
  const lists = page.getByRole("row", { name: /Your guest lists/ });
  await expect(lists).toBeVisible();
  const cells = lists.getByTestId("list-fits");
  await expect(cells).toHaveCount(2);
  // Zebra (10) against 8 seats is too small; against 12 it fits with 2 to spare.
  await expect(cells.nth(0)).toContainText("Zebra party (held here)");
  await expect(cells.nth(0)).toContainText("Too small by 2");
  await expect(cells.nth(1)).not.toContainText("(held here)");
  await expect(cells.nth(1)).toContainText("Fits, 2 to spare");
  await expect(cells.nth(1)).toContainText("Must invite");
});

test("members who can't see the guest list keep the target and see no lists or counts", async ({
  page,
}) => {
  const f = await fixture("hc-hidden");
  await f.holdAt(f.zebra, f.small);
  const viewer = await appUser("hc-hidden-viewer");
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role, permissions) values ($1, $2, 'editor', '{}')",
      [f.w, viewer.id],
    ),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, viewer);

  const seen: string[] = [];
  for (const path of [
    `/app/${f.w}/discover/${f.small}`,
    `/app/${f.w}/discover/${f.small}?tab=spaces`,
    `/app/${f.w}/discover/venues`,
    `/app/${f.w}/discover/venues/compare?ids=${f.small},${f.roomy}`,
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    seen.push(await page.content());
    await expect(page.getByTestId("guest-list-fits")).toHaveCount(0);
    await expect(page.getByRole("row", { name: /Your guest lists/ })).toHaveCount(0);
  }
  for (const html of seen) {
    expect(html).not.toContain("the guest list for");
    expect(html).not.toContain("Must invite");
    expect(html).not.toContain("by priority");
    expect(html).not.toContain("Below event");
  }

  // They are checked against the guest target, in its own words, even at the venue an event is at.
  await page.goto(`/app/${f.w}/discover/${f.small}`);
  await expect(page.getByTestId("how-it-compares")).toContainText("Fit: Below guest target");
  await expect(page.getByText("Seats 8, fewer than your 100 guests")).toBeVisible();
  await page.goto(`/app/${f.w}/discover/venues/compare?ids=${f.small},${f.roomy}`);
  await expect(page.getByText("short of your target").first()).toBeVisible();
});

test("the lists block reflows at 320px and passes axe", async ({ page }) => {
  const f = await fixture("hc-narrow");
  await f.holdAt(f.quokka, f.small);
  await page.setViewportSize({ width: 320, height: 800 });
  await signInViaUi(page, f.owner);
  for (const path of [
    `/app/${f.w}/discover/${f.small}?tab=spaces`,
    `/app/${f.w}/discover/venues/compare?ids=${f.small},${f.roomy}`,
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
  }
  await page.goto(`/app/${f.w}/discover/${f.small}?tab=spaces`);
  await page.screenshot({
    path: "test-results/screenshots/320/venue-guest-lists.png",
    fullPage: true,
  });
});
