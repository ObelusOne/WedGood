import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  type TestUser,
} from "../integration/helpers";

// RD-05G: wedding day. Current timing and check-in search lead, the same agenda opens from both
// entries, arrival is recorded apart from replies and a repeat tap says so. Synthetic data only;
// DAY_OF_CHECKIN=on in the E2E env.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for check-in specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const ZONE = "America/New_York";
const NAMES = ["Ada Example", "Bo Example", "Cy Example"];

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

async function rpc<T>(
  p: PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T> {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

/** Reception today (New York). Ada and Bo (one household) said yes; Cy never answered. */
async function setup(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Check-in Wedding", tz: ZONE });
  const reception = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: {
        name: "Reception",
        kind: "reception",
        localDate: new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date()),
      },
    }),
  );
  const ids: Record<string, string> = {};
  for (const name of NAMES) {
    ids[name] = await rpc<string>(
      owner.client.rpc("create_guest", {
        p_wedding: w,
        p_guest: name === "Cy Example" ? { name } : { name, household: "Example family" },
      }),
    );
  }
  await rpc(
    owner.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: reception,
      p_groups: [{ guestIds: NAMES.map((n) => ids[n]), householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
  const members = await rpc<{ id: string; guest_id: string }[]>(
    adminClient().from("invitation_members").select("id, guest_id").eq("event_id", reception),
  );
  for (const name of ["Ada Example", "Bo Example"]) {
    await rpc(
      owner.client.rpc("override_rsvp_response", {
        p_wedding: w,
        p_member_id: members.find((m) => m.guest_id === ids[name])!.id,
        p_status: "accepted",
        p_reason: "Told us in person",
      }),
    );
  }
  const vendor = await rpc<string>(
    owner.client.rpc("create_candidate", {
      p_wedding: w,
      p_kind: "vendor",
      p_category: "photographer",
      p_name: "Lens Example",
    }),
  );
  await rpc(
    owner.client.rpc("set_event_vendors", {
      p_wedding: w,
      p_event: reception,
      p_add: [vendor],
      p_remove: [],
    }),
  );
  return { owner, w, reception, ids, vendor };
}

const minutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

async function addItem(
  f: { owner: TestUser; w: string; reception: string },
  title: string,
  from: number,
  to: number | null,
) {
  await rpc(
    f.owner.client.rpc("create_timeline_item", {
      p_wedding: f.w,
      p_event: f.reception,
      p_title: title,
      p_starts_at: minutes(from),
      ...(to === null ? {} : { p_ends_at: minutes(to) }),
    }),
  );
}

async function plainAgenda(f: { owner: TestUser; w: string; reception: string }) {
  await addItem(f, "Guest arrival", -30, 30);
  await addItem(f, "Ceremony", 45, 75);
  await addItem(f, "Toast", 240, null);
}

/** Bottom edge of the phone's fixed bar, so "visible" means above it. */
async function barTop(page: Page): Promise<number> {
  return page.evaluate(() => {
    const nav = [...document.querySelectorAll("nav")].find(
      (n) => getComputedStyle(n).position === "fixed" && n.getBoundingClientRect().top > 300,
    );
    return nav ? nav.getBoundingClientRect().top : window.innerHeight;
  });
}

test("the agenda leads with current timing and check-in, and both entries show the same one", async ({
  page,
}) => {
  const f = await setup("dayof-agenda");
  await plainAgenda(f);
  await page.setViewportSize({ width: 390, height: 844 });
  await signInViaUi(page, f.owner);

  await page.goto(`/app/${f.w}/plan/day-of/${f.reception}`);
  const strip = page.getByTestId("now-strip");
  await expect(strip).toContainText("Now: Guest arrival");
  await expect(strip).toContainText("Then Ceremony at");
  await expect(strip).toContainText(/As of \d+:\d{2} [AP]M E[SD]T\./);
  await expect(page.getByText("Happening now")).toHaveCount(1);

  // Timing and the Check-in action are on the first screen, above the first agenda item and the bar.
  const checkIn = page.getByRole("link", { name: "Check-in on the day" });
  const bar = await barTop(page);
  const stripBox = (await strip.boundingBox())!;
  const checkInBox = (await checkIn.boundingBox())!;
  const firstItemBox = (await page
    .getByRole("listitem")
    .filter({ hasText: "Guest arrival" })
    .first()
    .boundingBox())!;
  expect(stripBox.y + stripBox.height).toBeLessThan(bar);
  expect(checkInBox.y + checkInBox.height).toBeLessThan(bar);
  expect(stripBox.y).toBeLessThan(checkInBox.y);
  expect(checkInBox.y).toBeLessThan(firstItemBox.y);
  expect(checkInBox.height).toBeGreaterThanOrEqual(44);
  const cx = checkInBox.x + checkInBox.width / 2;
  const cy = checkInBox.y + checkInBox.height / 2;
  expect(
    await page.evaluate(
      ([x, y]) => document.elementFromPoint(x!, y!)?.closest("a")?.textContent,
      [cx, cy],
    ),
  ).toBe("Check-in on the day");

  // The event's Agenda tab is the same agenda: same timing, same item, same check-in link.
  await page.goto(`/app/${f.w}/plan/events/${f.reception}/agenda`);
  await expect(page.getByTestId("now-strip")).toContainText("Now: Guest arrival");
  await expect(page.getByText("Happening now")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Check-in on the day" })).toBeVisible();

  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const url of [
      `/app/${f.w}/plan/day-of/${f.reception}`,
      `/app/${f.w}/plan/events/${f.reception}/agenda`,
    ]) {
      await page.goto(url);
      await expect(page.getByTestId("now-strip")).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations.map((x) => `agenda@${width}: ${x.id}`)).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `agenda@${width} overflow`).toBeLessThanOrEqual(0);
    }
  }
});

test("timing is honest before the day, in a gap, after the last item and with no agenda", async ({
  page,
}) => {
  const f = await setup("dayof-states");
  await signInViaUi(page, f.owner);
  const url = `/app/${f.w}/plan/day-of/${f.reception}`;

  await page.goto(url);
  await expect(page.getByTestId("now-strip")).toContainText("No agenda yet");

  await addItem(f, "Ceremony", 90, 120);
  await page.goto(url);
  await expect(page.getByTestId("now-strip")).toContainText("Up next: Ceremony at");
  await expect(page.getByTestId("now-strip")).toContainText("in 1 hour 30 minutes");
  await expect(page.getByText("Happening now")).toHaveCount(0);

  await addItem(f, "Setup", -180, -120);
  await page.goto(url);
  await expect(page.getByTestId("now-strip")).toContainText("Nothing is underway right now");

  // A cancelled item is never "now".
  await rpc(
    f.owner.client.rpc("create_timeline_item", {
      p_wedding: f.w,
      p_event: f.reception,
      p_title: "Cancelled photos",
      p_starts_at: minutes(-10),
      p_ends_at: minutes(20),
      p_status: "cancelled",
    }),
  );
  await page.goto(url);
  await expect(page.getByTestId("now-strip")).not.toContainText("Cancelled photos");
  await expect(page.getByText("Happening now")).toHaveCount(0);
});

test("check-in puts timing and search first and keeps a clear recorded state", async ({ page }) => {
  const f = await setup("dayof-checkin");
  await plainAgenda(f);
  await signInViaUi(page, f.owner);

  for (const [width, height] of [
    [390, 844],
    [320, 640],
  ] as [number, number][]) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${f.w}/plan/day-of/${f.reception}/check-in`);
    await expect(page.getByTestId("now-strip")).toContainText("Now: Guest arrival");
    const search = page.getByLabel("Find a guest");
    const box = (await search.boundingBox())!;
    expect(box.y + box.height, `search above the bar at ${width}`).toBeLessThan(await barTop(page));
    await expect(page.getByTestId("checkin-guest-summary")).toHaveText(
      "0 of 2 expected guests have arrived.",
    );
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${f.w}/plan/day-of/${f.reception}/check-in`);
  const rows = page.getByTestId("checkin-guest");
  // Arrival and reply are separate facts on every row.
  await expect(rows.filter({ hasText: "Ada Example" })).toContainText("Not arrived");
  await expect(rows.filter({ hasText: "Ada Example" })).toContainText("Said yes");

  // A guest who never answered is found by search and labelled as such.
  await page.getByLabel("Find a guest").fill("cy");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Not arrived");
  await expect(rows.first()).toContainText("Hasn't answered");

  // No results.
  await page.getByLabel("Find a guest").fill("zzzz");
  await expect(page.getByText("No one invited matches that search.")).toBeVisible();
  await page.getByLabel("Find a guest").fill("");

  // The row leaves "Still expected" once recorded, but the outcome stays on the page.
  await rows
    .filter({ hasText: "Ada Example" })
    .getByRole("button", { name: "Check in Ada Example" })
    .click();
  await expect(page.getByTestId("checkin-recorded")).toHaveText("Ada Example: Checked in 1 guest.");
  await expect(rows.filter({ hasText: "Ada Example" })).toHaveCount(0);
  await expect(page.getByTestId("checkin-guest-summary")).toHaveText(
    "1 of 2 expected guests have arrived.",
  );
  await page.getByRole("button", { name: "Arrived", exact: true }).click();
  await expect(rows.filter({ hasText: "Ada Example" })).toContainText(/Arrived \d+:\d{2} [AP]M/);

  // Repeat from a stale page: someone else already checked Bo in, so say so, don't claim a new arrival.
  await page.getByRole("button", { name: "Still expected" }).click();
  await rpc(
    f.owner.client.rpc("check_in_guests", {
      p_wedding: f.w,
      p_event: f.reception,
      p_guests: [f.ids["Bo Example"]],
    }),
  );
  await rows
    .filter({ hasText: "Bo Example" })
    .getByRole("button", { name: "Check in Bo Example" })
    .click();
  await expect(page.getByTestId("checkin-recorded")).toHaveText("Bo Example: Already checked in.");
  await expect(page.getByTestId("checkin-guest-summary")).toHaveText(
    "2 of 2 expected guests have arrived.",
  );

  // Undo from Arrived is recorded the same way.
  await page.getByRole("button", { name: "Arrived", exact: true }).click();
  await rows
    .filter({ hasText: "Ada Example" })
    .getByRole("button", { name: "Undo check-in for Ada Example" })
    .click();
  await expect(page.getByTestId("checkin-recorded")).toHaveText("Ada Example: Check-in undone.");
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((x) => x.id)).toEqual([]);
});

test("a viewer sees timing but no guests, and cannot check anyone in", async ({ page }) => {
  const f = await setup("dayof-viewer");
  await plainAgenda(f);
  const viewer = await appUser("dayof-viewer-user");
  await rpc(
    adminClient()
      .from("memberships")
      .insert({ wedding_id: f.w, user_id: viewer.id, role: "viewer", permissions: {} }),
  );
  await signInViaUi(page, viewer);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${f.w}/plan/day-of/${f.reception}/check-in`);
  await expect(page.getByTestId("now-strip")).toContainText("Now: Guest arrival");
  await expect(page.getByText("limited to people who manage guests")).toBeVisible();
  await expect(page.getByLabel("Find a guest")).toHaveCount(0);
  await expect(page.getByTestId("checkin-guest")).toHaveCount(0);
  await page.goto(`/app/${f.w}/plan/day-of/${f.reception}`);
  await expect(page.getByText("Add to the agenda")).toHaveCount(0);
});
