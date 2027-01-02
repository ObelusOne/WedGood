import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// RD-05E: the compact event workspace. Drives the real app against the local stack with synthetic
// guests only.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for event specs");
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

async function signInViaUi(page: Page, user: { email: string }, next?: string) {
  await page.goto(next ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in");
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) =>
    next ? url.pathname === next : !url.pathname.startsWith("/sign-in"),
  );
}

async function rpc<T>(
  p: PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T> {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

/** Ceremony (no guests) and Reception (3 invited, 2 attending, one seated, one agenda item). */
async function setup(label: string) {
  const owner = await appUser(label);
  // Ceremony is created first, so it lists first in the event chooser.
  const w = await createWedding(owner, { name: "Events Wedding", tz: "America/New_York" });
  const ceremony = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Ceremony", kind: "ceremony", localDate: "2027-06-12" },
    }),
  );
  const reception = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12", capacity: 100 },
    }),
  );
  const meal = await rpc<string>(
    owner.client.rpc("add_meal_option", { p_wedding: w, p_event_id: reception, p_name: "Chicken" }),
  );
  const guests: string[] = [];
  for (const name of ["Ada Example", "Bo Example", "Cy Example"]) {
    guests.push(
      await rpc<string>(owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name } })),
    );
  }
  const created = await rpc<{ o_invitation_id: string }[]>(
    owner.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: reception,
      p_groups: [{ guestIds: guests, householdId: null }],
      p_plus_one_quota: 1,
      p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
  expect(created).toHaveLength(1);
  const members = await rpc<{ id: string; guest_id: string }[]>(
    adminClient()
      .from("invitation_members")
      .select("id, guest_id")
      .eq("invitation_id", created[0]!.o_invitation_id),
  );
  const memberOf = (g: string) => members.find((m) => m.guest_id === g)!.id;
  for (const [i, g] of guests.slice(0, 2).entries()) {
    await rpc(
      owner.client.rpc("override_rsvp_response", {
        p_wedding: w,
        p_member_id: memberOf(g),
        p_status: "accepted",
        p_reason: "test",
        ...(i === 0 && { p_meal_option_id: meal }),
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
      p_label: "Table 1",
      p_capacity: 8,
    }),
  );
  await rpc(
    owner.client.rpc("assign_guest_seat", {
      p_wedding: w,
      p_layout: layout,
      p_guest: guests[0]!,
      p_table: table,
    }),
  );
  await rpc(
    owner.client.rpc("create_timeline_item", {
      p_wedding: w,
      p_event: reception,
      p_title: "Cocktail hour",
      p_starts_at: "2027-06-12T21:00:00Z",
    }),
  );
  return { owner, w, ceremony, reception };
}

async function join(owner: TestUser, w: string, role: "viewer" | "partner", label: string) {
  const user = await appUser(label);
  const raw = randomBytes(32).toString("base64url");
  await rpc(
    owner.client.rpc("create_collaborator_invite", {
      p_wedding: w,
      p_email: user.email,
      p_role: role,
      p_token_hash: sha(raw),
    }),
  );
  await rpc(user.client.rpc("redeem_collaborator_invite", { p_token_hash: sha(raw) }));
  return user;
}

const TOOLS = [
  ["", "Venue"],
  ["vendors", "Vendors"],
  ["guests", "Guests"],
  ["meals", "Meals"],
  ["seating", "Seating"],
  ["agenda", "Agenda"],
  ["budget", "Budget"],
  ["shuttles", "Shuttles"],
] as const;

// A canvas tool from 768px draws its one-line header beside the full one, so only the visible
// "Switch event" counts.
const chooser = (page: Page, id: "event-chooser" | "section-chooser") =>
  page.getByTestId(id).filter({ visible: true });
const summary = (page: Page, id: "event-chooser" | "section-chooser") =>
  chooser(page, id).locator("summary");

async function rendersAtPoint(target: Locator) {
  const box = await target.boundingBox();
  expect(box, "target has a box").not.toBeNull();
  const hit = await target.evaluate(
    (el, [x, y]) => {
      const at = document.elementFromPoint(x!, y!);
      return !!at && (at === el || el.contains(at));
    },
    [box!.x + box!.width / 2, box!.y + box!.height / 2],
  );
  expect(hit, "nothing covers the control").toBe(true);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

/** The top of the phone's bottom bar: anything above it is on the first screen. */
async function firstScreenBottom(page: Page) {
  const bar = page.getByRole("navigation", { name: "Workspace" }).filter({ visible: true }).last();
  const box = await bar.boundingBox();
  return box && box.y > 0 ? box.y : page.viewportSize()!.height;
}

async function noOverflowAndAxe(page: Page, label: string) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `${label}: no sideways scroll`,
  ).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${label}: ${v.id}`)).toEqual([]);
}

test("at 390×844 every tool opens with the event, the tool, time, replies and the panel's start in view", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const f = await setup("evw-first");
  await page.setViewportSize({ width: 390, height: 844 });
  await signInViaUi(page, f.owner);
  const eventPath = `/app/${f.w}/plan/events/${f.reception}`;

  for (const [segment, label] of TOOLS) {
    await page.goto(segment ? `${eventPath}/${segment}` : eventPath);
    await expect(page.getByRole("heading", { name: "Reception", level: 1 })).toBeInViewport();
    // "Switch event" is in the title row, beside the event it changes (ADR-080).
    await expect(summary(page, "event-chooser")).toHaveText("Switch event");
    await expect(summary(page, "section-chooser")).toHaveText(new RegExp(`Section:\\s*${label}`));
    await expect(page.getByTestId("fact-time")).toContainText("5:00 PM EDT");
    await expect(page.getByTestId("fact-rsvps")).toContainText(
      "2 attending · 1 waiting · 0 not attending",
    );
    await expect(page.getByTestId("fact-planning")).toContainText("Planning for 3 people");
    // The rest of the event's facts are folded, with a short summary.
    await expect(page.getByTestId("event-details")).not.toHaveAttribute("open", "");
    await expect(page.getByTestId("event-details").locator("summary")).toContainText(
      "Event details · No venue yet",
    );
    // The desktop tab row is not shown on a phone; nothing is clipped off to the side.
    await expect(page.getByTestId("event-tabs")).toBeHidden();
    await rendersAtPoint(summary(page, "section-chooser"));
    await rendersAtPoint(summary(page, "event-chooser"));
    const panel = await page.getByTestId("event-panel").boundingBox();
    expect(panel!.y + 40, `${label}: the panel starts on the first screen`).toBeLessThan(
      await firstScreenBottom(page),
    );
    await noOverflowAndAxe(page, `${label}@390`);
  }

  // 320: the same controls fit and reflow.
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`${eventPath}/seating`);
  await rendersAtPoint(summary(page, "section-chooser"));
  const panel = await page.getByTestId("event-panel").boundingBox();
  expect(panel!.y).toBeLessThan(await firstScreenBottom(page));
  await summary(page, "section-chooser").click();
  await noOverflowAndAxe(page, "section chooser open@320");
  await summary(page, "event-chooser").click();
  await noOverflowAndAxe(page, "event chooser open@320");
});

test("the section chooser keeps child routes and Back; the phone link returns to Events", async ({
  page,
}) => {
  const f = await setup("evw-back");
  await page.setViewportSize({ width: 390, height: 844 });
  await signInViaUi(page, f.owner);
  const eventPath = `/app/${f.w}/plan/events/${f.reception}`;
  await page.goto(eventPath);

  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(crumbs.getByRole("link", { name: "Back to Events" })).toHaveAttribute(
    "href",
    `/app/${f.w}/plan/events`,
  );

  // By keyboard: focus the chooser, open it, follow Meals.
  await summary(page, "section-chooser").focus();
  await page.keyboard.press("Enter");
  const sections = page.getByRole("navigation", { name: "Reception sections" });
  await expect(sections.getByRole("link", { name: "Venue" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await sections.getByRole("link", { name: "Meals" }).press("Enter");
  await expect(page).toHaveURL(new RegExp(`${eventPath}/meals$`));
  await expect(summary(page, "section-chooser")).toHaveText(/Section:\s*Meals/);
  // Closed again after choosing.
  await expect(chooser(page, "section-chooser")).not.toHaveAttribute("open", "");
  // A tool's phone link skips the event's Venue page and goes up to Events.
  await expect(crumbs.getByRole("link", { name: "Back to Events" })).toBeVisible();

  await summary(page, "section-chooser").click();
  await sections.getByRole("link", { name: "Seating" }).click();
  await expect(page).toHaveURL(new RegExp(`${eventPath}/seating$`));

  // Browser Back walks the tools in order.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${eventPath}/meals$`));
  await expect(summary(page, "section-chooser")).toHaveText(/Section:\s*Meals/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${eventPath}$`));
  await expect(summary(page, "section-chooser")).toHaveText(/Section:\s*Venue/);

  // On desktop the full trail still names the event and the tool.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${eventPath}/meals`);
  await expect(crumbs.getByRole("listitem")).toHaveText([
    "Home",
    "Plan",
    "Events",
    "Reception",
    "Meal plan",
  ]);
});

test("changing the event keeps the tool and the way back to the Checklist", async ({ page }) => {
  const f = await setup("evw-switch");
  await page.setViewportSize({ width: 390, height: 844 });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.w}/plan/events/${f.reception}/meals?back=checklist%3Flayout%3Dtable`);

  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(crumbs.getByRole("link", { name: "Back to Checklist" })).toHaveAttribute(
    "href",
    `/app/${f.w}/plan?layout=table`,
  );
  await summary(page, "event-chooser").click();
  const events = page.getByRole("navigation", { name: "Events" });
  await expect(events.getByRole("link")).toHaveText([/^Ceremony\s*Jun 12, 2027$/, /^Reception/]);
  await expect(events.getByRole("link", { name: /Reception/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(chooser(page, "event-chooser")).toContainText("Other events open on Meals.");
  await noOverflowAndAxe(page, "event chooser@390");
  await events.getByRole("link", { name: /Ceremony/ }).click();

  await expect(page).toHaveURL(
    new RegExp(`/plan/events/${f.ceremony}/meals\\?back=checklist%3Flayout%3Dtable$`),
  );
  await expect(page.getByRole("heading", { name: "Ceremony", level: 1 })).toBeVisible();
  await expect(summary(page, "event-chooser")).toHaveText("Switch event");
  await expect(summary(page, "section-chooser")).toHaveText(/Section:\s*Meals/);
  await expect(crumbs.getByRole("link", { name: "Back to Checklist" })).toBeVisible();

  // The section links carry it too.
  await summary(page, "section-chooser").click();
  await page
    .getByRole("navigation", { name: "Ceremony sections" })
    .getByRole("link", { name: "Agenda" })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/plan/events/${f.ceremony}/agenda\\?back=checklist%3Flayout%3Dtable$`),
  );

  // On desktop: "Switch event" in the title row and a row of tabs, both carrying it.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByTestId("section-chooser")).toBeHidden();
  const tabs = page.getByRole("navigation", { name: "Ceremony sections" });
  expect(await tabs.getByRole("link").allInnerTexts()).toEqual(TOOLS.map(([, l]) => l));
  await tabs.getByRole("link", { name: "Seating" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/plan/events/${f.ceremony}/seating\\?back=checklist%3Flayout%3Dtable$`),
  );
  await expect(tabs.getByRole("link", { name: "Seating" })).toHaveAttribute("aria-current", "page");
  // After a tool change the list still closes with Escape (focus back on it) or a click elsewhere.
  await summary(page, "event-chooser").click();
  await expect(chooser(page, "event-chooser")).toHaveAttribute("open", "");
  await page.keyboard.press("Escape");
  await expect(chooser(page, "event-chooser")).not.toHaveAttribute("open", "");
  await expect(summary(page, "event-chooser")).toBeFocused();
  await summary(page, "event-chooser").click();
  await page.getByTestId("event-panel").click({ position: { x: 5, y: 5 } });
  await expect(chooser(page, "event-chooser")).not.toHaveAttribute("open", "");
  await summary(page, "event-chooser").click();
  await page
    .getByRole("navigation", { name: "Events" })
    .getByRole("link", { name: /Reception/ })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/plan/events/${f.reception}/seating\\?back=checklist%3Flayout%3Dtable$`),
  );
  await noOverflowAndAxe(page, "seating@1280");

  // A tampered back is dropped from the links.
  await page.goto(`/app/${f.w}/plan/events/${f.reception}?back=https%3A%2F%2Fevil.test`);
  await expect(
    page
      .getByRole("navigation", { name: "Reception sections" })
      .getByRole("link", { name: "Guests" }),
  ).toHaveAttribute("href", `/app/${f.w}/plan/events/${f.reception}/guests`);
});

test("a short room and a missing place stay in view while the details are folded", async ({
  page,
}) => {
  const f = await setup("evw-conflict");
  await withSuperuser((db) =>
    db.query("update public.events set capacity = 2 where id = $1", [f.reception]),
  );
  await signInViaUi(page, f.owner);
  for (const [width, height] of [
    [320, 640],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${f.w}/plan/events/${f.reception}/guests`);
    const conflicts = page.getByTestId("event-conflicts");
    await expect(conflicts).toHaveText("Short by 1: planning for 3, room for 2");
    await expect(conflicts).toBeInViewport();
    // No "Fits" next to a room that's short.
    await expect(page.getByTestId("fact-planning")).not.toContainText(/fits/i);
    const details = page.getByTestId("event-details");
    await expect(details.locator("summary")).toContainText("No venue yet");
    await expect(details.getByTestId("fact-venue")).toBeHidden();
    await details.locator("summary").click();
    await expect(details.getByTestId("fact-venue")).toHaveText(/Not chosen yet/);
    await expect(details.getByTestId("fact-capacity")).toHaveText(/2 \(/);
    await noOverflowAndAxe(page, `conflict@${width}`);
  }
  // A room that fits raises no conflict.
  await page.goto(`/app/${f.w}/plan/events/${f.ceremony}`);
  await expect(page.getByTestId("event-conflicts")).toHaveCount(0);
});

test("a totals-only viewer sees counts, a blocked tool explains itself, and other events fall back to Venue", async ({
  page,
}) => {
  const f = await setup("evw-viewer");
  await rpc(f.owner.client.rpc("set_share_guest_totals", { p_wedding: f.w, p_enabled: true }));
  const viewer = await join(f.owner, f.w, "viewer", "evw-viewer-member");
  await page.setViewportSize({ width: 390, height: 844 });
  await signInViaUi(page, viewer);
  const eventPath = `/app/${f.w}/plan/events/${f.reception}`;

  await page.goto(`${eventPath}/seating`);
  await expect(page.getByTestId("fact-rsvps")).toContainText("2 attending");
  await expect(page.getByRole("button", { name: "Edit event" })).toHaveCount(0);
  await expect(page.getByText(/limited to the workspace owner/)).toBeInViewport();
  await summary(page, "section-chooser").click();
  const sections = page.getByRole("navigation", { name: "Reception sections" });
  expect(await sections.getByRole("link").allInnerTexts()).toEqual(
    TOOLS.filter(([s]) => s !== "shuttles").map(([, l]) => l),
  );

  // Shuttles isn't one of their tools: a direct link explains, and other events open on Venue.
  await page.goto(`${eventPath}/shuttles`);
  await expect(page.getByText(/limited to people who manage guests/)).toBeVisible();
  await expect(summary(page, "section-chooser")).toHaveText(/Section:\s*Shuttles/);
  await summary(page, "event-chooser").click();
  await expect(chooser(page, "event-chooser")).toContainText(
    "Shuttles isn't one of your tools, so other events open on Venue.",
  );
  await expect(
    page.getByRole("navigation", { name: "Events" }).getByRole("link", { name: /Ceremony/ }),
  ).toHaveAttribute("href", `/app/${f.w}/plan/events/${f.ceremony}`);
  await noOverflowAndAxe(page, "viewer shuttles@390");
  await expect(page.locator("body")).not.toContainText("Ada Example");
});
