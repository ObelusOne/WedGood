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
import { openFilters, pinLayout } from "./pick";

// UX-01: per-event answer, meal and seat on the guest list. Drives the real app against the local
// Supabase stack (see membership.spec.ts).
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for guest reply specs");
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

/** Reception: Ada attending with a meal and a seat, Bo attending with neither, Cy waiting; Dee not invited. */
async function setup(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Replies Wedding", tz: "America/New_York" });
  const reception = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12" },
    }),
  );
  const meal = await rpc<string>(
    owner.client.rpc("add_meal_option", { p_wedding: w, p_event_id: reception, p_name: "Fish" }),
  );
  const ids: Record<string, string> = {};
  for (const name of ["Ada Example", "Bo Example", "Cy Example", "Dee Example"]) {
    const extra =
      name === "Ada Example"
        ? { email: "ada@example.test", phone: "555-0100", dietary: "Shellfish allergy" }
        : {};
    ids[name] = await rpc<string>(
      owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name, ...extra } }),
    );
  }
  const invited = ["Ada Example", "Bo Example", "Cy Example"].map((n) => ids[n]!);
  const created = await rpc<{ o_invitation_id: string }[]>(
    owner.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: reception,
      p_groups: [{ guestIds: invited, householdId: null }],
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
  const memberOf = (g: string) => members.find((m) => m.guest_id === g)!.id;
  for (const [name, withMeal] of [
    ["Ada Example", true],
    ["Bo Example", false],
  ] as const) {
    await rpc(
      owner.client.rpc("override_rsvp_response", {
        p_wedding: w,
        p_member_id: memberOf(ids[name]!),
        p_status: "accepted",
        p_reason: "test",
        ...(withMeal && { p_meal_option_id: meal }),
      }),
    );
  }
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
      p_guest: ids["Ada Example"]!,
      p_table: table,
    }),
  );
  return { owner, w, reception, ids };
}

test("pick an event to see each guest's answer, meal and seat, and filter to what needs doing", async ({
  page,
}) => {
  const { owner, w, reception } = await setup("replies-owner");
  await pinLayout(page, w, "list");
  await page.setViewportSize({ width: 320, height: 900 });
  await signInViaUi(page, owner);
  await page.goto(`/app/${w}/guests`);
  await expect(page.getByText("Showing 4 guests.")).toBeVisible();
  // No event chosen: the list is as before.
  await expect(page.getByText("Answer", { exact: true })).toHaveCount(0);

  await openFilters(page);
  await page.getByLabel("Show replies for").selectOption({ label: "Reception" });
  await page.waitForURL((u) => u.searchParams.get("event") === reception);
  // The reply buttons count this event's answers (RF-07A); "All" is every guest on the list.
  const buttons = page.getByRole("navigation", { name: "Guests by answer to Reception" });
  await expect(buttons.getByRole("link")).toHaveText([
    "All4",
    "Attending2",
    "Waiting1",
    "Declined0",
  ]);
  await expect(buttons.getByRole("link", { name: "All", exact: false }).first()).toHaveAttribute(
    "aria-current",
    "true",
  );
  const row = (name: string) => page.getByRole("listitem").filter({ hasText: name }).last();
  await expect(row("Ada Example")).toContainText("Attending");
  await expect(row("Ada Example")).toContainText("Fish");
  await expect(row("Ada Example")).toContainText("Table 6");
  // The caterer's notes sit beside the answer (private notes: owner only). Contact details are
  // in the table and on the guest's page, not the list's rows (RD-05A).
  await expect(row("Ada Example")).not.toContainText("ada@example.test");
  await expect(row("Ada Example")).toContainText("Diet: Shellfish allergy");
  await expect(row("Bo Example")).not.toContainText("Diet:");
  await expect(row("Bo Example")).toContainText("Not chosen");
  await expect(row("Bo Example")).toContainText("Not seated");
  await expect(row("Cy Example")).toContainText("Waiting");
  await expect(row("Dee Example")).toContainText("Not invited");

  await page.getByLabel("Reply").selectOption({ label: "Attending, not seated" });
  await expect(page.getByText("Showing 1 guest that match.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Bo Example" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ada Example" })).toHaveCount(0);

  // The shortcut links set the same filter.
  await page.getByLabel("Reply").selectOption({ label: "Any reply" });
  await expect(page.getByText("Showing 4 guests.")).toBeVisible();
  await page.getByRole("link", { name: "1 attending without a meal" }).click();
  await expect(page.getByText("Showing 1 guest that match.")).toBeVisible();
  await expect(page.getByLabel("Reply")).toHaveValue("no_meal");

  // Clear filters drops the reply filter but keeps the event: scope is not a filter (RD-01D).
  await page.getByRole("link", { name: "Clear filters" }).first().click();
  await expect(page.getByText("Showing 4 guests.")).toBeVisible();
  await expect(page.getByLabel("Show replies for")).toHaveValue(reception);
  await expect(page.getByLabel("Reply")).toHaveValue("");
});

test("a viewer never sees reply columns, even with the event in the address", async ({ page }) => {
  const { w, reception } = await setup("replies-viewer");
  await pinLayout(page, w, "list");
  const viewer = await appUser("replies-viewer-user");
  await rpc(
    adminClient().from("memberships").insert({ wedding_id: w, user_id: viewer.id, role: "viewer" }),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${w}/guests?event=${reception}&reply=yes`);
  await expect(page.getByText(/limited to the workspace owner and partner/)).toBeVisible();
  await expect(page.getByText("Ada Example")).toHaveCount(0);
  await expect(page.getByText("Answer", { exact: true })).toHaveCount(0);
});

test("the reply view passes axe and reflows at 320, 390 and 1280", async ({ page }) => {
  const { owner, w, reception } = await setup("replies-a11y");
  await pinLayout(page, w, "list");
  await signInViaUi(page, owner);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${w}/guests?event=${reception}`);
    await expect(
      page.getByRole("navigation", { name: "Guests by answer to Reception" }),
    ).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((x) => `guest-replies@${width}: ${x.id}`)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `guest-replies@${width} overflow`).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: `test-results/screenshots/${width}/guest-replies.png`,
      fullPage: true,
    });
  }
});

test("with no event chosen, each guest shows their answer to every event and the Reply filter works", async ({
  page,
}) => {
  const { owner, w, reception, ids } = await setup("replies-all");
  await pinLayout(page, w, "list");
  const ceremony = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Ceremony", kind: "ceremony", localDate: "2027-06-12" },
    }),
  );
  const eve = await rpc<string>(
    owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name: "Eve Example" } }),
  );
  const invite = async (guestIds: string[]) => {
    const created = await rpc<{ o_invitation_id: string }[]>(
      owner.client.rpc("create_invitations", {
        p_wedding: w,
        p_event_id: ceremony,
        p_groups: [{ guestIds, householdId: null }],
        p_plus_one_quota: 0,
        p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
        p_idempotency_key: `key-${randomUUID()}`,
      }),
    );
    return rpc<{ id: string; guest_id: string }[]>(
      adminClient()
        .from("invitation_members")
        .select("id, guest_id")
        .eq("invitation_id", created[0]!.o_invitation_id),
    );
  };
  // Ceremony: Cy and Eve decline (so Cy is waiting for the Reception, Eve declined everything).
  const members = await invite([ids["Cy Example"]!, eve]);
  for (const m of members) {
    await rpc(
      owner.client.rpc("override_rsvp_response", {
        p_wedding: w,
        p_member_id: m.id,
        p_status: "declined",
        p_reason: "test",
      }),
    );
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, owner);
  await page.goto(`/app/${w}/guests`);
  await expect(page.getByText("Showing 5 guests.")).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Guests by answer" }).getByRole("link"),
  ).toHaveText(["All5", "Attending2", "Waiting1", "Declined1"]);
  const row = (name: string) =>
    page.getByTestId("guest-row").filter({ has: page.getByRole("link", { name }) });
  await expect(row("Ada Example")).toContainText("Reception: Attending");
  await expect(row("Ada Example")).not.toContainText("ada@example.test");
  await expect(row("Cy Example")).toContainText("Ceremony: Not attending");
  await expect(row("Cy Example")).toContainText("Reception: Waiting");
  await expect(row("Dee Example")).toContainText("Not invited to any event");
  // The table header names the columns that apply with no event chosen.
  await expect(page.getByText("Replies by event", { exact: true }).first()).toBeVisible();

  await openFilters(page);
  const reply = page.getByLabel("Reply");
  await expect(reply.locator("option")).toHaveText([
    "Any reply",
    "Attending an event",
    "Waiting on an answer",
    "Not attending any event",
    "Not invited to any event",
  ]);
  const cases: [string, string[]][] = [
    ["Attending an event", ["Ada Example", "Bo Example"]],
    ["Waiting on an answer", ["Cy Example"]],
    ["Not attending any event", ["Eve Example"]],
    ["Not invited to any event", ["Dee Example"]],
  ];
  for (const [label, names] of cases) {
    await reply.selectOption({ label });
    await expect(page.getByTestId("guest-row")).toHaveCount(names.length);
    for (const n of names) await expect(page.getByRole("link", { name: n })).toBeVisible();
    await expect(page).toHaveURL(/reply=/);
    expect(new URL(page.url()).searchParams.has("event")).toBe(false);
  }

  // Choosing an event swaps in that event's filters; a filter that fits both survives.
  await reply.selectOption({ label: "Waiting on an answer" });
  await page.getByLabel("Show replies for").selectOption({ label: "Reception" });
  await page.waitForURL((u) => u.searchParams.get("event") === reception);
  await expect(reply).toHaveValue("waiting");
  await expect(page.getByTestId("guest-row")).toHaveCount(1);
  await reply.selectOption({ label: "Attending, not seated" });
  await page.getByLabel("Show replies for").selectOption({ label: "All events" });
  await expect(reply).toHaveValue("");
  await expect(page.getByTestId("guest-row")).toHaveCount(5);

  // Answers from a stale or hand-edited address that make no sense here are ignored.
  await page.goto(`/app/${w}/guests?reply=no_meal`);
  await expect(page.getByText("Showing 5 guests.")).toBeVisible();
});

test("the all-events view passes axe and reflows at 320, 390 and 1280", async ({ page }) => {
  const { owner, w } = await setup("replies-all-a11y");
  await pinLayout(page, w, "list");
  await signInViaUi(page, owner);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${w}/guests?reply=yes`);
    await expect(page.getByRole("navigation", { name: "Guests by answer" })).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((x) => `guest-all-events@${width}: ${x.id}`)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `guest-all-events@${width} overflow`).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: `test-results/screenshots/${width}/guest-all-events.png`,
      fullPage: true,
    });
  }
});

// RF-07A: All, Attending, Waiting and Declined as buttons with counts.
test("reply buttons count each answer, filter by link and keep the rest of the view", async ({
  page,
}) => {
  const { owner, w, reception } = await setup("replies-buttons");
  await pinLayout(page, w, "list");
  await signInViaUi(page, owner);
  await page.goto(`/app/${w}/guests?event=${reception}&q=example`);
  const buttons = page.getByRole("navigation", { name: "Guests by answer to Reception" });
  await expect(buttons.getByRole("link")).toHaveText([
    "All4",
    "Attending2",
    "Waiting1",
    "Declined0",
  ]);
  await expect(buttons.getByRole("link", { name: /^All/ })).toHaveAttribute("aria-current", "true");

  // Choosing one is a link: it keeps the search and the event, marks itself and narrows the list.
  await buttons.getByRole("link", { name: /^Waiting/ }).click();
  await page.waitForURL((u) => u.searchParams.get("reply") === "waiting");
  const url = new URL(page.url());
  expect(url.searchParams.get("q")).toBe("example");
  expect(url.searchParams.get("event")).toBe(reception);
  expect(url.searchParams.get("layout")).toBeNull();
  await expect(buttons.getByRole("link", { name: /^Waiting/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(buttons.getByRole("link", { name: /^All/ })).not.toHaveAttribute("aria-current");
  await expect(page.getByTestId("guest-row")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Cy Example" })).toBeVisible();
  // The counts describe the whole list, so they do not shrink as the list is narrowed.
  await expect(buttons.getByRole("link")).toHaveText([
    "All4",
    "Attending2",
    "Waiting1",
    "Declined0",
  ]);
  // The chip and the Reply field in Filters agree with the button.
  await openFilters(page);
  await expect(page.getByLabel("Reply")).toHaveValue("waiting");

  await buttons.getByRole("link", { name: /^Attending/ }).click();
  await expect(page.getByTestId("guest-row")).toHaveCount(2);
  await buttons.getByRole("link", { name: /^Declined/ }).click();
  await expect(page.getByText("No guests match.")).toBeVisible();
  // All drops the reply filter and keeps everything else.
  await buttons.getByRole("link", { name: /^All/ }).click();
  await page.waitForURL((u) => !u.searchParams.has("reply"));
  await expect(page.getByTestId("guest-row")).toHaveCount(4);
  expect(new URL(page.url()).searchParams.get("q")).toBe("example");
});

test("reply buttons: each target is 44px, they fit at 320px and pass axe at three sizes", async ({
  page,
}) => {
  const { owner, w, reception } = await setup("replies-buttons-a11y");
  await pinLayout(page, w, "list");
  await signInViaUi(page, owner);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${w}/guests?event=${reception}`);
    const links = page
      .getByRole("navigation", { name: "Guests by answer to Reception" })
      .getByRole("link");
    await expect(links).toHaveCount(4);
    for (const link of await links.all()) {
      const box = (await link.boundingBox())!;
      expect(box.height, `reply button height at ${width}`).toBeGreaterThanOrEqual(44);
    }
    // One row on a phone, so the first records stay in reach.
    const tops = await links.evaluateAll((els) =>
      els.map((e) => Math.round(e.getBoundingClientRect().top)),
    );
    expect(new Set(tops).size, `reply buttons share a row at ${width}`).toBe(1);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((x) => `reply-buttons@${width}: ${x.id}`)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `reply buttons overflow at ${width}`).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: `test-results/screenshots/${width}/guest-reply-buttons.png`,
    });
  }
});

test("a guest with no event chosen: the buttons count answers across events", async ({ page }) => {
  const { owner, w } = await setup("replies-buttons-all");
  await pinLayout(page, w, "list");
  await signInViaUi(page, owner);
  await page.goto(`/app/${w}/guests`);
  const buttons = page.getByRole("navigation", { name: "Guests by answer" });
  await expect(buttons.getByRole("link")).toHaveText([
    "All4",
    "Attending2",
    "Waiting1",
    "Declined0",
  ]);
  await buttons.getByRole("link", { name: /^Attending/ }).click();
  await page.waitForURL((u) => u.searchParams.get("reply") === "yes");
  await expect(page.getByTestId("guest-row")).toHaveCount(2);
});

test("reply buttons are not offered without replies to show", async ({ page }) => {
  const owner = await appUser("replies-buttons-none");
  const w = await createWedding(owner, { name: "No events" });
  await rpc(owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name: "Ada Example" } }));
  await signInViaUi(page, owner);
  await page.goto(`/app/${w}/guests`);
  await expect(page.getByRole("link", { name: "Ada Example" })).toBeVisible();
  await expect(page.getByTestId("reply-buttons")).toHaveCount(0);
});
