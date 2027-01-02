import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// GC-3 (ADR-076): the Guests dashboard. What needs attention, a row per event and the whole list
// by priority; every figure opens the page listing those people for guest managers; other members
// see counts only, and none until the couple shares totals. Drives the real app against the local
// stack. Every name is synthetic.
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

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");

/**
 * Six guests, a guest target of 100. Reception (room for 3, a Fish meal) lists Guests 1 to 4; Golf
 * outing lists nobody; Guests 5 and 6 are on no event. Guests 1 and 2 share a link with a plus-one
 * place: 1 attends without a meal, 2 declines. Guest 3's link is past its reply date, unanswered.
 */
async function fixture(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Dashboard (example)", guests: 100 });
  const ids: string[] = [];
  for (let i = 1; i <= 6; i += 1) {
    ids.push(
      await rpc<string>(
        owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name: `Dash Guest ${i}` } }),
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
  await priority(ids.slice(0, 2), "must");
  await priority([ids[2]!], "want");
  const reception = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "reception", capacity: 3 },
    }),
  );
  const golf = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Golf outing", kind: "other" },
    }),
  );
  await rpc(
    owner.client.rpc("add_meal_option", { p_wedding: w, p_event_id: reception, p_name: "Fish" }),
  );
  await rpc(
    owner.client.rpc("set_event_guests", {
      p_wedding: w,
      p_event: reception,
      p_add: ids.slice(0, 4),
      p_remove: [],
    }),
  );
  const invite = async (guests: string[], quota: number) => {
    const [row] = await rpc<{ o_invitation_id: string }[]>(
      owner.client.rpc("create_invitations", {
        p_wedding: w,
        p_event_id: reception,
        p_groups: [{ guestIds: guests, householdId: null }],
        p_plus_one_quota: quota,
        p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        p_deadline: new Date(Date.now() + 20 * 86_400_000).toISOString(),
        p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
        p_idempotency_key: `key-${randomUUID()}`,
      }),
    );
    return row!.o_invitation_id;
  };
  const shared = await invite(ids.slice(0, 2), 1);
  const late = await invite([ids[2]!], 0);
  await withSuperuser((db) =>
    db.query("update public.invitations set deadline = now() - interval '1 day' where id = $1", [
      late,
    ]),
  );
  const members = await rpc<{ id: string; guest_id: string }[]>(
    adminClient().from("invitation_members").select("id, guest_id").eq("invitation_id", shared),
  );
  for (const [i, status] of [
    [0, "accepted"],
    [1, "declined"],
  ] as const) {
    await rpc(
      owner.client.rpc("override_rsvp_response", {
        p_wedding: w,
        p_member_id: members.find((m) => m.guest_id === ids[i])!.id,
        p_status: status,
        p_reason: "test",
      }),
    );
  }
  return { owner, w, reception, golf, ids };
}

const card = (page: Page, name: string) =>
  page.getByTestId("dashboard-event").filter({ has: page.getByRole("heading", { name }) });

test("the couple sees what needs attention, each event's figures and the list by priority", async ({
  page,
}) => {
  const f = await fixture("dash-owner");
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.w}/guests/overview`);

  const attention = page.getByTestId("dashboard-attention");
  await expect(attention).toHaveText([
    "2 guests aren't on any event yet",
    "1 guest didn't answer by the reply date for Reception",
    "1 plus-one place not named yet for Reception",
    "1 guest attending Reception without a meal",
  ]);

  const reception = card(page, "Reception");
  await expect(reception.getByTestId("figure-on-list")).toHaveText("On the list: 4");
  await expect(reception.getByTestId("figure-with-link")).toHaveText("Have a link: 3");
  await expect(reception.getByTestId("figure-reminded")).toHaveText("Sent a reminder: 0");
  await expect(reception.getByTestId("figure-attending")).toHaveText("Attending: 1");
  await expect(reception.getByTestId("figure-declined")).toHaveText("Declined: 1");
  await expect(reception.getByTestId("figure-waiting")).toHaveText("Waiting: 1");
  // The past reply date is ignored; the shared link's is still ahead.
  await expect(reception).toContainText("Reply by");
  await expect(reception.getByTestId("dashboard-room")).toHaveText(
    "Room against the list: Too small by 1",
  );
  // Nobody listed and no capacity: unknown, never "fits".
  const golf = card(page, "Golf outing");
  await expect(golf.getByTestId("figure-on-list")).toHaveText("On the list: 0");
  await expect(golf.getByTestId("dashboard-room")).toHaveText(
    "Room against the list: No capacity entered",
  );

  // The whole list by priority, read-only here.
  await expect(page.getByTestId("tier-glance")).toHaveText(
    "Must invite 2 · + Would like 3 · + Not set 6",
  );
  await page.getByTestId("tier-summary").locator("summary").click();
  await expect(page.getByTestId("tier-summary").getByRole("button")).toHaveCount(0);

  // Each figure opens exactly those people.
  await attention.filter({ hasText: "didn't answer" }).getByRole("link").click();
  await expect(page).toHaveURL(`/app/${f.w}/guests?event=${f.reception}&reply=late`);
  await expect(page.getByTestId("guest-row")).toHaveCount(1);
  await expect(page.getByTestId("guest-row")).toContainText("Dash Guest 3");

  await page.goto(`/app/${f.w}/guests/overview`);
  await attention.filter({ hasText: "without a meal" }).getByRole("link").click();
  await expect(page).toHaveURL(`/app/${f.w}/guests?event=${f.reception}&reply=no_meal`);
  await expect(page.getByTestId("guest-row")).toHaveText([/Dash Guest 1/]);

  await page.goto(`/app/${f.w}/guests/overview`);
  await attention.filter({ hasText: "any event" }).getByRole("link").click();
  await expect(page).toHaveURL(`/app/${f.w}/guests?on=none`);
  await expect(page.getByTestId("guest-row")).toHaveCount(2);

  await page.goto(`/app/${f.w}/guests/overview`);
  await attention.filter({ hasText: "plus-one" }).getByRole("link").click();
  await expect(page).toHaveURL(`/app/${f.w}/guests/invitations?tab=event-${f.reception}`);
  await expect(page.getByRole("main")).toContainText("plus-ones 0 of 1 used");

  await page.goto(`/app/${f.w}/guests/overview`);
  await card(page, "Reception").getByTestId("figure-on-list").click();
  await expect(page).toHaveURL(`/app/${f.w}/guests?on=${f.reception}`);
  await expect(page.getByTestId("guest-row")).toHaveCount(4);

  await page.goto(`/app/${f.w}/guests/overview`);
  await card(page, "Reception").getByTestId("figure-waiting").click();
  await expect(page).toHaveURL(`/app/${f.w}/guests?event=${f.reception}&reply=waiting`);
  await expect(page.getByTestId("guest-row")).toHaveText([/Dash Guest 3/]);

  await page.goto(`/app/${f.w}/guests/overview`);
  await card(page, "Reception").getByTestId("figure-with-link").click();
  // The way back leads to the Dashboard (ADR-080).
  await expect(page).toHaveURL(`/app/${f.w}/plan/events/${f.reception}/guests?back=dashboard`);
});

test("other members see no numbers until totals are shared, then counts with no links", async ({
  page,
}) => {
  const f = await fixture("dash-editor");
  const editor = await appUser("dash-editor-e");
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role, permissions) values ($1, $2, 'editor', '{}')",
      [f.w, editor.id],
    ),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, editor);
  await page.goto(`/app/${f.w}/guests/overview`);
  await expect(page.getByText("Guest numbers are private")).toBeVisible();
  await expect(card(page, "Reception").locator("[data-testid^='figure-']")).toHaveCount(0);
  await expect(page.getByTestId("dashboard-attention")).toHaveCount(0);
  let html = await page.content();
  for (const hidden of ["on any event", "Must invite", "On the list", "Room against"]) {
    expect(html).not.toContain(hidden);
  }

  await rpc(f.owner.client.rpc("set_share_guest_totals", { p_wedding: f.w, p_enabled: true }));
  await page.reload();
  const reception = card(page, "Reception");
  await expect(reception.getByTestId("figure-attending")).toHaveText("Attending: 1");
  await expect(reception.getByTestId("figure-waiting")).toHaveText("Waiting: 1");
  // Counts only: no links to pages closed to them, and nothing that names the guest list.
  await expect(page.getByTestId("guests-dashboard").locator("a[href*='guests?']")).toHaveCount(0);
  await expect(page.getByTestId("dashboard-attention")).toHaveText([
    "1 guest didn't answer by the reply date for Reception",
    "1 plus-one place not named yet for Reception",
    "1 guest attending Reception without a meal",
  ]);
  await expect(page.getByTestId("dashboard-attention").getByRole("link")).toHaveCount(0);
  html = await page.content();
  for (const hidden of ["on any event", "Must invite", "On the list", "Room against", "reminder"]) {
    expect(html).not.toContain(hidden);
  }
});

test("a new wedding gets one next step: events first, then guests", async ({ page }) => {
  const owner = await appUser("dash-empty");
  const w = await createWedding(owner, { name: "Empty (example)" });
  await page.setViewportSize({ width: 390, height: 844 });
  await signInViaUi(page, owner);
  await page.goto(`/app/${w}/guests/overview`);
  const empty = page.getByTestId("dashboard-empty");
  await expect(empty).toContainText("No events yet");
  await empty.getByRole("link", { name: "Add your events" }).click();
  // The Events page opens its Add several events tray (and tidies the address).
  await expect(page.getByRole("dialog", { name: "Add several events" })).toBeVisible();

  await rpc(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Ceremony", kind: "ceremony" },
    }),
  );
  await page.goto(`/app/${w}/guests/overview`);
  await expect(page.getByTestId("dashboard-empty")).toHaveCount(0);
  const noGuests = page.getByTestId("dashboard-no-guests");
  await expect(noGuests).toContainText("No guests yet");
  await noGuests.getByRole("link", { name: "Start your guest list" }).click();
  await expect(page).toHaveURL(`/app/${w}/guests`);

  // Guests but no priorities: a prompt, not a chart of zeros or a headcount that only says
  // "Not set".
  await rpc(owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name: "Dash Guest A" } }));
  await page.goto(`/app/${w}/guests/overview`);
  const prompt = page.getByTestId("dashboard-no-priority");
  await expect(prompt).toContainText("No priorities set yet");
  await expect(page.getByTestId("dashboard-priority")).toHaveCount(0);
  await expect(page.getByTestId("tier-summary")).toHaveCount(0);
  await prompt.getByRole("link", { name: "Set priorities" }).click();
  await expect(page).toHaveURL(`/app/${w}/guests`);
});

test("the dashboard reflows at 320 and 390, and passes axe at every width", async ({ page }) => {
  const f = await fixture("dash-narrow");
  await signInViaUi(page, f.owner);
  for (const [width, height] of [
    [320, 800],
    [390, 844],
    [1280, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${f.w}/guests/overview`);
    await expect(page.getByTestId("guests-dashboard")).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
    await page.screenshot({
      path: `test-results/screenshots/gc3-dashboard-${width}.png`,
      fullPage: true,
    });
  }
});

test("charts: totals, replies as a bar against the room, answers over time, meals, side and priority (GC-11)", async ({
  page,
}) => {
  const f = await fixture("dash-charts");
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.w}/guests/overview`);

  // At a glance: the whole list, each figure a link where a filter lists those people.
  const tiles = page.getByTestId("dashboard-tiles");
  await expect(tiles.getByTestId("tile-on-list")).toHaveText("On the list: 6");
  await expect(tiles.getByTestId("tile-wedding-party")).toHaveText("Wedding party: 0");
  await expect(tiles.getByTestId("tile-households")).toHaveText("Households: 0");
  await expect(tiles.getByTestId("tile-dietary")).toHaveText("Dietary needs noted: 0");
  await expect(tiles.getByTestId("tile-households").getByRole("link")).toHaveCount(0);

  // Replies as one bar per event: every part also printed as a figure beside its swatch, in the
  // bar's order (the figures are the key), the room marked.
  const reception = card(page, "Reception");
  await expect(
    reception.getByRole("list", { name: "Reception replies" }).getByRole("listitem"),
  ).toHaveText([/^Attending/, /^Waiting/, /^Declined/, /^No link yet/]);
  await expect(reception.getByTestId("figure-no-link")).toHaveText("No link yet: 1");
  const bar = reception.getByTestId("reply-bar");
  await expect(bar).toHaveAttribute("data-total", "4");
  await expect(bar.locator("[data-part]")).toHaveCount(4);
  await expect(bar.getByTestId("reply-bar-room")).toBeAttached();
  await expect(bar).toContainText("The line marks room for 3 guests.");

  // Answers over time, by keyboard: the readout is announced and the figures are in a table.
  const trend = reception.getByTestId("reply-trend");
  await expect(trend.getByTestId("reply-trend-summary")).toContainText(
    "2 answers for Reception so far",
  );
  await trend.getByRole("group", { name: /Answers over time for Reception/ }).focus();
  await page.keyboard.press("End");
  await expect(trend.locator("[aria-live=polite]")).toContainText("2 answers");
  await trend.getByText("Show the figures").click();
  await expect(trend.getByRole("table")).toContainText("2");

  // Meals at the event, and the list by side and by priority, each bar's number printed.
  const meals = page.getByTestId("dashboard-meals");
  await expect(meals.getByTestId("chart-bar")).toHaveText([
    /Fish\s*:?\s*0/,
    /Not chosen yet\s*:?\s*1/,
  ]);
  await expect(page.getByTestId("dashboard-sides").getByTestId("chart-bar")).toHaveText([
    /Partner one\s*:?\s*0/,
    /Partner two\s*:?\s*0/,
    /Both\s*:?\s*0/,
    /No side\s*:?\s*6/,
  ]);
  await expect(page.getByTestId("dashboard-priority").getByTestId("chart-bar")).toHaveText([
    /Must invite\s*:?\s*2/,
    /Would like\s*:?\s*1/,
    /If there's room\s*:?\s*0/,
    /Not set\s*:?\s*3/,
  ]);
  await page.getByTestId("dashboard-sides").getByRole("link", { name: "No side" }).click();
  await expect(page).toHaveURL(`/app/${f.w}/guests?side=none`);
  await expect(page.getByTestId("guest-row")).toHaveCount(6);

  // Axe and reflow with the charts at a phone width and on desktop.
  for (const [width, height] of [
    [320, 800],
    [1280, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${f.w}/guests/overview`);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((v) => `${width}: ${v.id}`)).toEqual([]);
  }

  // Hovering the line moves the crosshair and shows the day's count.
  const svg = card(page, "Reception").getByTestId("reply-trend").locator("svg");
  await svg.scrollIntoViewIfNeeded();
  const box = await svg.boundingBox();
  if (!box) throw new Error("no chart");
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await expect(card(page, "Reception").getByTestId("reply-trend")).toContainText("2 answers");
});
