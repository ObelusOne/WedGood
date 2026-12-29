import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  type TestUser,
} from "../integration/helpers";
import { focusHiddenUnderChrome } from "./focus";
import { openView, pinLayout } from "./pick";

// RD-05A: the Guest list as a reference screen. Drives the real app against the local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for guest list specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");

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

const GUESTS: readonly { name: string; household?: string; extra?: Record<string, string> }[] = [
  {
    name: "Avery Example",
    household: "The Example Family",
    extra: {
      email: "avery@example.test",
      phone: "555-0101",
      age_group: "adult",
      dietary: "Shellfish allergy",
      notes: "Private planning note",
    },
  },
  {
    name: "Jordan Example",
    household: "The Example Family",
    extra: { email: "jordan@example.test", age_group: "adult" },
  },
  { name: "Riley Example", household: "The Example Family", extra: { age_group: "child" } },
  { name: "Sam Sample", household: "The Samples", extra: { email: "sam@example.test" } },
  { name: "Casey Sample", household: "The Samples" },
  { name: "Quinn Placeholder" },
  { name: "Morgan Placeholder" },
  { name: "Harper Archived", household: "The Samples" },
];

/**
 * A populated synthetic wedding: three households, two events (Rehearsal for some, Reception for
 * most), replies with a missing meal and a missing seat, and one archived guest.
 */
async function populated(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Rowan & Sky", tz: "America/New_York" });
  const [rehearsal, reception] = await Promise.all(
    [
      { name: "Rehearsal dinner", kind: "rehearsal", localDate: "2027-06-11" },
      { name: "Reception", kind: "reception", localDate: "2027-06-12" },
    ].map((event) =>
      rpc<string>(owner.client.rpc("create_event", { p_wedding: w, p_event: event })),
    ),
  );
  const fish = await rpc<string>(
    owner.client.rpc("add_meal_option", { p_wedding: w, p_event_id: reception!, p_name: "Fish" }),
  );
  const ids: Record<string, string> = {};
  for (const g of GUESTS) {
    ids[g.name] = await rpc<string>(
      owner.client.rpc("create_guest", {
        p_wedding: w,
        p_guest: { name: g.name, ...(g.household && { household: g.household }), ...g.extra },
      }),
    );
  }
  async function invite(event: string, names: readonly string[]) {
    const created = await rpc<{ o_invitation_id: string }[]>(
      owner.client.rpc("create_invitations", {
        p_wedding: w,
        p_event_id: event,
        p_groups: [{ guestIds: names.map((n) => ids[n]!), householdId: null }],
        p_plus_one_quota: 0,
        p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
        p_idempotency_key: `key-${randomUUID()}`,
      }),
    );
    const members = await rpc<{ id: string; guest_id: string }[]>(
      adminClient()
        .from("invitation_members")
        .select("id, guest_id")
        .eq("invitation_id", created[0]!.o_invitation_id),
    );
    return (name: string) => members.find((m) => m.guest_id === ids[name])!.id;
  }
  const atReception = await invite(reception!, [
    "Avery Example",
    "Jordan Example",
    "Riley Example",
    "Sam Sample",
    "Casey Sample",
    "Quinn Placeholder",
  ]);
  const atRehearsal = await invite(rehearsal!, ["Avery Example", "Jordan Example"]);
  const answer = (member: string, status: string, meal?: string) =>
    rpc(
      owner.client.rpc("override_rsvp_response", {
        p_wedding: w,
        p_member_id: member,
        p_status: status,
        p_reason: "test",
        ...(meal && { p_meal_option_id: meal }),
      }),
    );
  await answer(atReception("Avery Example"), "accepted", fish);
  await answer(atReception("Jordan Example"), "accepted");
  await answer(atReception("Sam Sample"), "declined");
  await answer(atRehearsal("Avery Example"), "accepted");
  const layout = await rpc<string>(
    owner.client.rpc("ensure_seating_layout", { p_wedding: w, p_event_id: reception }),
  );
  const table = await rpc<string>(
    owner.client.rpc("add_seating_table", {
      p_wedding: w,
      p_layout: layout,
      p_label: "Table 6",
      p_capacity: 8,
    }),
  );
  await rpc(
    owner.client.rpc("assign_guest_seat", {
      p_wedding: w,
      p_layout: layout,
      p_guest: ids["Avery Example"]!,
      p_table: table,
    }),
  );
  const archived = await rpc<{ version: number }>(
    adminClient().from("guests").select("version").eq("id", ids["Harper Archived"]!).single(),
  );
  await rpc(
    owner.client.rpc("set_guest_archived", {
      p_wedding: w,
      p_guest_id: ids["Harper Archived"]!,
      p_expected_version: archived.version,
      p_archived: true,
    }),
  );
  return { owner, w, rehearsal: rehearsal!, reception: reception!, ids };
}

const row = (page: Page, name: string) =>
  page.getByTestId("guest-row").filter({ has: page.getByRole("link", { name, exact: true }) });

/** Where the page stops being usable: the top of the phone's bottom bar, else the window. */
async function usableBottom(page: Page) {
  return page.evaluate(() => {
    const bar = [...document.querySelectorAll("nav")].find(
      (n) => getComputedStyle(n).position === "fixed" && n.getBoundingClientRect().height > 0,
    );
    return bar ? bar.getBoundingClientRect().top : window.innerHeight;
  });
}

/** The control's centre resolves to the control itself (nothing covers it). */
async function hitTest(locator: Locator) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) throw new Error("no box");
  const hit = await locator.evaluate(
    (el, [x, y]) => {
      const top = document.elementFromPoint(x!, y!);
      return !!top && (top === el || el.contains(top));
    },
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  expect(hit, "control is covered").toBe(true);
  expect(box.height).toBeGreaterThanOrEqual(44);
}

async function axe(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${label}: ${v.id}`)).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label} overflow`).toBeLessThanOrEqual(0);
}

test("first screen: names, scope, search and actions at 320, 390 and 1280", async ({ page }) => {
  const { owner, w } = await populated("gl-first");
  // The List is what this test measures; without a choice a laptop shows the Table (RF-07A).
  await pinLayout(page, w, "list");
  await signInViaUi(page, owner);
  for (const [width, height, rows] of [
    [320, 640, 1],
    [390, 844, 3],
    [1280, 800, 3],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${w}/guests`);
    const label = `guest-list@${width}`;
    await expect(page.getByRole("heading", { level: 1, name: "Guest list" })).toBeInViewport();
    await page.screenshot({ path: `test-results/screenshots/${width}/guest-list-first.png` });
    // Whole rows above the bottom bar, names readable, the household heading before them.
    const bottom = await usableBottom(page);
    const inView = await page
      .getByTestId("guest-row")
      .evaluateAll(
        (els, b) => els.filter((e) => e.getBoundingClientRect().bottom <= b).length,
        bottom,
      );
    expect(inView, `${label} rows on the first screen`).toBeGreaterThanOrEqual(rows);
    await expect(page.getByRole("heading", { name: "The Example Family" })).toBeInViewport();
    await expect(row(page, "Avery Example")).toContainText("Rehearsal dinner: Attending");
    // Add, page actions, search, scope and Filters are all in reach and not covered.
    await hitTest(page.getByRole("button", { name: "Add new" }));
    await hitTest(page.getByRole("button", { name: "Guest list actions" }));
    await hitTest(page.getByLabel("Search by name or email"));
    await hitTest(page.getByLabel("Show replies for"));
    await hitTest(page.getByRole("button", { name: "Filters" }));
    for (const el of [
      page.getByRole("button", { name: "Add new" }),
      page.getByRole("button", { name: "Filters" }),
    ]) {
      expect((await el.boundingBox())!.y + 44, `${label} control above the bar`).toBeLessThan(
        bottom,
      );
    }
    // Import is in Add new and download in the page menu; nothing else on the page offers them.
    await expect(page.getByRole("link", { name: "Download the list as CSV" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Import a spreadsheet" })).toHaveCount(0);
    await axe(page, label);
    await page.screenshot({ path: `test-results/screenshots/${width}/guest-list-reference.png` });
  }
});

test("Add new and page actions: add, import and CSV download by keyboard on desktop and by sheet on a phone", async ({
  page,
}) => {
  const { owner, w } = await populated("gl-actions");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${w}/guests`);
  // Add new (ADR-071): a guest, a household or a spreadsheet, by keyboard.
  const add = page.getByRole("button", { name: "Add new" });
  await add.focus();
  await page.keyboard.press("Enter");
  const addMenu = page.getByRole("menu", { name: "Add new" });
  await expect(addMenu.getByRole("menuitem")).toHaveText([
    "Add a guest",
    "Add a household",
    "Import a spreadsheet",
  ]);
  await expect(addMenu.getByRole("menuitem", { name: "Add a guest" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(addMenu).toHaveCount(0);
  await expect(add).toBeFocused();

  // The page menu keeps only the download.
  const trigger = page.getByRole("button", { name: "Guest list actions" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Actions for Guest list" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Download the list as CSV"]);
  await expect(menu.getByRole("menuitem", { name: "Download the list as CSV" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download the list as CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("guest-list.csv");
  await expect(page.getByRole("menu")).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/guests`);
  await page.getByRole("button", { name: "Guest list actions" }).click();
  const sheet = page.getByRole("dialog", { name: "Guest list" });
  await expect(sheet.getByRole("link")).toHaveText(["Download the list as CSV"]);
  await axe(page, "guest-list-actions-sheet@390");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Add new" }).click();
  await page.getByRole("menuitem", { name: "Import a spreadsheet" }).click();
  await page.waitForURL(`**/app/${w}/guests/import`);
});

test("a new list keeps import in view and offers no download", async ({ page }) => {
  const owner = await appUser("gl-empty");
  const w = await createWedding(owner, { name: "Empty List" });
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/app/${w}/guests`);
  const empty = page.getByTestId("guest-empty");
  await expect(empty.getByRole("link", { name: "Import a spreadsheet" })).toBeInViewport();
  // Nothing to download, so there is no page menu; Add new still offers import.
  await expect(page.getByRole("button", { name: "Guest list actions" })).toHaveCount(0);
  await page.getByRole("button", { name: "Add new" }).click();
  await expect(page.getByRole("menuitem", { name: "Import a spreadsheet" })).toBeVisible();
});

test("replies for every event, then one event's answers and exceptions; private notes stay on the guest", async ({
  page,
}) => {
  const { owner, w, reception } = await populated("gl-replies");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/guests`);
  // Every event: each guest's answer per event, households as headings.
  await expect(page.getByRole("heading", { name: "The Samples" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Individual guests" })).toBeVisible();
  await expect(row(page, "Avery Example")).toContainText("Rehearsal dinner: Attending");
  await expect(row(page, "Avery Example")).toContainText("Reception: Attending");
  await expect(row(page, "Jordan Example")).toContainText("Rehearsal dinner: Waiting");
  await expect(row(page, "Morgan Placeholder")).toContainText("Not invited to any event");
  await expect(
    page.getByRole("navigation", { name: "Guests by answer" }).getByRole("link"),
  ).toHaveText([/^All/, "Attending2", "Waiting4", /^Declined/]);
  // The list keeps to names and replies. The table leaves contact details out until they are
  // ticked under View › Columns (ADR-077); they are always on the guest's page.
  await expect(row(page, "Avery Example")).not.toContainText("avery@example.test");
  await page.goto(`/app/${w}/guests?layout=table`);
  const table = page.getByRole("table", { name: "Your guests" });
  await expect(table.getByRole("cell", { name: "avery@example.test" })).toHaveCount(0);
  await openView(page);
  const columns = page.getByTestId("column-chooser");
  await columns.getByRole("checkbox", { name: "Email" }).check();
  await columns.getByRole("checkbox", { name: "Phone" }).check();
  await expect(table.getByRole("cell", { name: "avery@example.test" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "555-0101" })).toBeVisible();
  await columns.getByRole("button", { name: "Reset columns" }).click();
  await expect(table.getByRole("cell", { name: "avery@example.test" })).toHaveCount(0);

  await page.goto(`/app/${w}/guests`);
  await page.getByLabel("Show replies for").selectOption({ label: "Reception" });
  await page.waitForURL((u) => u.searchParams.get("event") === reception);
  await expect(row(page, "Avery Example")).toContainText("Attending");
  await expect(row(page, "Avery Example")).toContainText("Fish");
  await expect(row(page, "Avery Example")).toContainText("Table 6");
  // The caterer's dietary note is a meal exception for an authorized member; private notes are not.
  await expect(row(page, "Avery Example")).toContainText("Diet: Shellfish allergy");
  await expect(page.getByText("Private planning note")).toHaveCount(0);
  await expect(row(page, "Jordan Example")).toContainText("Not chosen");
  await expect(row(page, "Jordan Example")).toContainText("Not seated");
  // Not attending: no meal or seat placeholders.
  await expect(row(page, "Sam Sample")).toContainText("Not attending");
  await expect(row(page, "Sam Sample")).not.toContainText("Meal");
  await expect(row(page, "Morgan Placeholder")).toContainText("Not invited");
  await axe(page, "guest-list-event@390");
  // Each exception is its own target, even where the links wrap onto two lines.
  await page.setViewportSize({ width: 320, height: 640 });
  for (const name of ["1 attending without a meal", "1 attending, not seated"]) {
    await hitTest(page.getByRole("link", { name }));
  }

  await page.getByRole("link", { name: "1 attending, not seated" }).click();
  await page.waitForURL((u) => u.searchParams.get("reply") === "not_seated");
  await expect(page.getByText("Showing 1 guest that match.")).toBeVisible();
  await expect(page.getByTestId("guest-row")).toHaveCount(1);
  await expect(row(page, "Jordan Example")).toBeVisible();
  // The shortcut for the filter already applied is not offered again.
  await expect(page.getByRole("link", { name: "1 attending, not seated" })).toHaveCount(0);
});

test("a guest's page returns to the filtered list and the same row, including archived guests", async ({
  page,
}) => {
  const { owner, w, reception, ids } = await populated("gl-return");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/guests?q=Example&event=${reception}&layout=list`);
  // Names and emails match: the three Examples and sam@example.test.
  await expect(page.getByTestId("guest-row")).toHaveCount(4);
  await row(page, "Riley Example").getByRole("link").click();
  await page.waitForURL(`**/guests/${ids["Riley Example"]}?back=*`);
  await expect(page.getByRole("heading", { level: 1, name: "Riley Example" })).toBeVisible();
  // One way up on a phone, from the page itself: no second shell link stacked above it.
  const back = page.getByRole("link", { name: "Back to Guest list" });
  await expect(back).toHaveCount(1);
  await hitTest(back);
  await back.click();
  await page.waitForURL(
    (u) =>
      u.pathname === `/app/${w}/guests` &&
      u.searchParams.get("q") === "Example" &&
      u.searchParams.get("event") === reception &&
      u.searchParams.get("layout") === "list" &&
      u.hash === `#guest-${ids["Riley Example"]}`,
  );
  await expect(page.getByLabel("Search by name or email")).toHaveValue("Example");
  await expect(page.getByLabel("Show replies for")).toHaveValue(reception);
  await expect(row(page, "Riley Example").getByRole("link")).toBeFocused();
  await expect(row(page, "Riley Example")).toBeInViewport();

  // Desktop: the trail names the guest; protected notes are on this page for the owner.
  await page.setViewportSize({ width: 1280, height: 800 });
  await row(page, "Avery Example").getByRole("link").click();
  await page.waitForURL(`**/guests/${ids["Avery Example"]}?back=*`);
  const trail = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(trail.getByRole("link")).toHaveText(["Home", "Guest list"]);
  await expect(trail.locator("[aria-current=page]")).toHaveText("Avery Example");
  await expect(page.getByText("Private planning note")).toBeVisible();
  // Housemates keep the same way back.
  await page.getByRole("link", { name: "Jordan Example" }).click();
  await page.waitForURL(`**/guests/${ids["Jordan Example"]}?back=*`);
  await trail.getByRole("link", { name: "Guest list" }).click();
  await page.waitForURL((u) => u.hash === `#guest-${ids["Jordan Example"]}`);
  expect(new URL(page.url()).searchParams.get("q")).toBe("Example");
  await expect(row(page, "Jordan Example").getByRole("link")).toBeFocused();

  // Archived guests: the archived view is kept.
  await page.goto(`/app/${w}/guests?view=archived`);
  await row(page, "Harper Archived").getByRole("link").click();
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Guest list" })
    .click();
  await page.waitForURL((u) => u.searchParams.get("view") === "archived");
  await expect(page.getByRole("heading", { name: "Archived guests" })).toBeVisible();
  await expect(row(page, "Harper Archived").getByRole("link")).toBeFocused();

  // A tampered address can only lead back to this wedding's guest list.
  const avery = ids["Avery Example"]!;
  await page.goto(
    `/app/${w}/guests/${avery}?back=${encodeURIComponent("next=https://evil.test&q=Avery")}`,
  );
  await expect(
    page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Guest list" }),
  ).toHaveAttribute("href", `/app/${w}/guests?q=Avery#guest-${avery}`);
});

test("no guest permission: a viewer gets the access note; a guests-only editor gets no private notes", async ({
  page,
  browser,
}) => {
  const { w, reception, ids } = await populated("gl-access");
  const viewer = await appUser("gl-viewer");
  await rpc(
    adminClient().from("memberships").insert({ wedding_id: w, user_id: viewer.id, role: "viewer" }),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${w}/guests?event=${reception}`);
  await expect(page.getByText(/limited to the workspace owner and partner/)).toBeVisible();
  await expect(page.getByText("Avery Example")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Guest list actions" })).toHaveCount(0);
  const denied = await page.goto(`/app/${w}/guests/${ids["Avery Example"]}`);
  expect(denied?.status()).toBe(404);
  await expect(page.getByText("Private planning note")).toHaveCount(0);

  const editor = await appUser("gl-editor");
  await rpc(
    adminClient()
      .from("memberships")
      .insert({ wedding_id: w, user_id: editor.id, role: "editor", permissions: { guests: true } }),
  );
  const ctx = await browser.newContext();
  const ep = await ctx.newPage();
  await signInViaUi(ep, editor);
  await ep.goto(`/app/${w}/guests?event=${reception}`);
  await expect(row(ep, "Avery Example")).toContainText("Fish");
  await expect(ep.getByText("Diet:")).toHaveCount(0);
  await ep.goto(`/app/${w}/guests/${ids["Avery Example"]}`);
  await expect(ep.getByRole("heading", { level: 1, name: "Avery Example" })).toBeVisible();
  await expect(ep.getByText("Private planning note")).toHaveCount(0);
  await expect(ep.getByText("Shellfish allergy")).toHaveCount(0);
  await ctx.close();
});

// RF-07A: with no chosen layout, a laptop shows the Table and a phone the List.
const PHONE_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

test("with no layout chosen, a laptop shows the Table and a phone the List", async ({
  page,
  browser,
}) => {
  const { owner, w } = await populated("gl-screen");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${w}/guests`);
  await expect(page.getByTestId("guest-collection")).toHaveAttribute("data-view", "table");
  await expect(page.getByRole("table")).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/1280/guest-list-table-default.png" });
  // The address does not change, so nobody is told they chose it.
  expect(new URL(page.url()).searchParams.has("layout")).toBe(false);
  // Table rows are about 48px, and their targets stay at 44px (RF-07A).
  const rows = page.getByRole("table").getByTestId("guest-row");
  const heights = await rows.evaluateAll((els) =>
    els.map((e) => Math.round(e.getBoundingClientRect().height)),
  );
  expect(heights.length).toBeGreaterThan(3);
  for (const h of heights) {
    expect(h).toBeGreaterThanOrEqual(44);
    expect(h).toBeLessThanOrEqual(56);
  }

  // The same browser narrowed to a phone: the page redraws as a List, still with no ?layout=.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("guest-collection")).toHaveAttribute("data-view", "list");
  expect(new URL(page.url()).searchParams.has("layout")).toBe(false);
  // The browser has now told the server its screen, so the next visit is drawn right first time.
  await page.reload();
  await expect(page.getByTestId("guest-collection")).toHaveAttribute("data-view", "list");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByTestId("guest-collection")).toHaveAttribute("data-view", "table");

  // A person's own choice wins on every screen and needs no screen at all.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/guests?layout=table`);
  await expect(page.getByTestId("guest-collection")).toHaveAttribute("data-view", "table");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${w}/guests?layout=list`);
  await expect(page.getByTestId("guest-collection")).toHaveAttribute("data-view", "list");
  // A saved default beats the screen too.
  await pinLayout(page, w, "grid");
  await page.goto(`/app/${w}/guests`);
  await expect(page.getByTestId("guest-collection")).toHaveAttribute("data-view", "grid");

  // A phone's own agent is drawn as a List on the very first response, with nothing to correct.
  const phone = await browser.newContext({
    userAgent: PHONE_AGENT,
    viewport: { width: 390, height: 844 },
  });
  const mobile = await phone.newPage();
  await signInViaUi(mobile, owner);
  const response = await mobile.goto(`/app/${w}/guests`);
  expect(await response?.text()).toContain('data-view="list"');
  await expect(mobile.getByTestId("guest-collection")).toHaveAttribute("data-view", "list");
  await phone.close();
});

test("a household's guests share one avatar colour, from a fixed palette", async ({ page }) => {
  const { owner, w } = await populated("gl-colours");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${w}/guests?layout=list`);
  const avatar = (name: string) =>
    row(page, name).locator('[aria-hidden="true"].rounded-full').first();
  const colours = async (name: string) =>
    avatar(name).evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, fg: s.color, cls: el.className };
    });
  await page.screenshot({ path: "test-results/screenshots/1280/guest-list-household-colours.png" });
  const avery = await colours("Avery Example");
  const jordan = await colours("Jordan Example");
  const riley = await colours("Riley Example");
  expect(avery.cls).toMatch(/bg-household-[1-6]-bg/);
  expect(jordan.bg).toBe(avery.bg);
  expect(riley.bg).toBe(avery.bg);
  expect(jordan.fg).toBe(avery.fg);
  const sam = await colours("Sam Sample");
  // Neighbouring households never share a colour.
  expect(sam.bg).not.toBe(avery.bg);
  expect((await colours("Casey Sample")).bg).toBe(sam.bg);
  // Someone with no household keeps the plain eucalyptus avatar, not a household colour.
  const quinn = await colours("Quinn Placeholder");
  expect(quinn.cls).not.toMatch(/bg-household/);
  // The name sits beside the avatar: colour is never the only cue.
  await expect(
    row(page, "Avery Example").getByRole("link", { name: "Avery Example" }),
  ).toBeVisible();
  // Light and dark both read: the avatar's text passes axe in each theme.
  for (const scheme of ["light", "dark"] as const) {
    await page.evaluate((s) => localStorage.setItem("wg-theme", s), scheme);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
    await axe(page, `household colours ${scheme}`);
  }
});

// RF-08B: the browser scrolls a focused control clear of the sticky masthead and the fixed phone
// bar (scroll padding in globals.css), on a phone and at 200% zoom of a 1280×800 window.
test("tabbing down the guest list never hides a control under the masthead or phone bar", async ({
  page,
}) => {
  const { owner, w } = await populated("gl-focus");
  await signInViaUi(page, owner);
  for (const view of ["list", "table"] as const) {
    await pinLayout(page, w, view);
    for (const size of [
      { width: 390, height: 844 },
      { width: 640, height: 400 },
    ]) {
      await page.setViewportSize(size);
      await page.goto(`/app/${w}/guests`);
      expect(await focusHiddenUnderChrome(page), `${view} ${size.width}×${size.height}`).toEqual(
        [],
      );
    }
  }
});
