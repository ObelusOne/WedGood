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

// PATH-1 (ADR-074 and its amendment): Home's journey reads The basics → Your events → Your guest
// list → Your venue and date → Your vendors → Invitations and replies → The days → Paying along
// the way, each step from real data, and Next up follows the first step not done. Drives the real
// app against the local stack.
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

const LABELS = [
  "The basics",
  "Your events",
  "Your guest list",
  "Your venue and date",
  "Your vendors",
  "Invitations and replies",
  "The days",
  "Paying along the way",
];

const nextUp = (page: Page) => page.getByRole("region", { name: "Next up" });

async function openSteps(page: Page) {
  const journey = page.getByTestId("home-journey");
  await journey.getByText("All steps").click();
  return {
    journey,
    // A step's text starts with its number (or a tick) and its label; other steps' summaries can
    // mention a label ("fits your guest list").
    step: (label: string) =>
      journey.getByRole("listitem").filter({ hasText: new RegExp(`^\\d*${label}`) }),
  };
}

/** A budget and a guest target of 4, no date, and a checklist, so setup doesn't lead. */
async function fixture(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Path Wedding", guests: 4, budgetMinor: 2_000_000 });
  await rpc(
    owner.client.rpc("generate_checklist", {
      p_wedding: w,
      p_items: [
        {
          key: "menu-tasting",
          title: "Book a menu tasting",
          phase: "three-to-six",
          offsetDays: -120,
        },
      ],
    }),
  );
  return { owner, w };
}

test("events and the guest list come before the venue, and Next up follows the first step not done", async ({
  page,
}) => {
  const { owner, w } = await fixture("path1-order");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/app/${w}`);

  // The basics are set (budget and a rough count, no date needed), so the events are next.
  const journey = page.getByTestId("home-journey");
  await expect(journey.getByTestId("journey-count")).toHaveText("1 of 8 steps done");
  await expect(journey).toContainText("Now: Your events");
  const lead = nextUp(page).getByTestId("next-up-lead");
  await expect(lead).toContainText("Your events");
  await expect(lead.getByRole("link", { name: "Add your events" })).toHaveAttribute(
    "href",
    `/app/${w}/plan/events?several=1`,
  );
  const follow = nextUp(page).getByTestId("next-up-follow-up");
  await expect(follow.nth(0)).toContainText("Start your guest list");
  await expect(follow.nth(1)).toContainText("Save a venue you love");
  await expect(nextUp(page)).not.toContainText("Pick your wedding date");

  const { step } = await openSteps(page);
  const items = journey.getByRole("listitem");
  await expect(items).toHaveCount(8);
  for (const [n, label] of LABELS.entries()) await expect(items.nth(n)).toContainText(label);
  await expect(step("The basics")).toContainText("Budget and guest count are set.");
  await expect(step("Your events")).toHaveAttribute("aria-current", "step");
  await expect(step("Your venue and date")).toContainText(
    "Find a place that fits your guest list and budget.",
  );
  await expect(journey).not.toContainText("comes first");

  // An event: the guest list is next.
  const event = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "reception" },
    }),
  );
  await page.reload();
  await expect(journey).toContainText("Now: Your guest list");
  await expect(lead).toContainText("Start your guest list");
  await expect(lead.getByRole("link", { name: "Add guests" })).toBeVisible();

  // Six people on the list against a target of four: a working headcount, so the venue and date
  // are next, and the date is asked for with them.
  const ids: string[] = [];
  for (const name of ["Ann", "Ben", "Cal", "Dee", "Eve", "Fay"])
    ids.push(
      await rpc<string>(
        owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name: `${name} Path` } }),
      ),
    );
  await page.reload();
  await expect(journey).toContainText("Now: Your venue and date");
  await expect(lead).toContainText("Save a venue you love");
  await expect(nextUp(page)).toContainText("Pick your wedding date");
  await openSteps(page);
  await expect(step("Your guest list")).toContainText(", done");
  await expect(step("Your guest list")).toContainText(
    "6 guests on your list, 2 more than your target of 4.",
  );
  // Over the target with nobody sorted by priority: the step asks for priorities (ADR-076).
  await step("Your guest list").getByRole("link", { name: "Set priorities" }).click();
  await expect(page).toHaveURL(`/app/${w}/guests`);
  await expect(page.getByTestId("tier-glance")).toHaveText("none set yet");

  // Two guests on the Reception and one with a priority: the step asks who comes to which event.
  await rpc(
    owner.client.rpc("set_event_guests", {
      p_wedding: w,
      p_event: event,
      p_add: ids.slice(0, 2),
      p_remove: [],
    }),
  );
  const [first] = await withSuperuser(
    async (db) =>
      (await db.query("select id, version from public.guests where id = $1", [ids[0]])).rows,
  );
  await rpc(
    owner.client.rpc("bulk_update_guests", {
      p_wedding: w,
      p_items: [first],
      p_action: "priority",
      p_value: "must",
    }),
  );
  await page.goto(`/app/${w}`);
  await openSteps(page);
  await expect(step("Your guest list")).toContainText(
    "6 guests on your list, 2 more than your target of 4. 4 aren't on any event yet.",
  );
  await step("Your guest list").getByRole("link", { name: "Add guests to events" }).click();
  await expect(page).toHaveURL(`/app/${w}/guests?on=none`);
  await expect(page.getByRole("main")).toContainText("On no event");

  // The same Home at both widths: no overflow, axe clean, the strip first.
  for (const [width, height] of [
    [320, 640],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${w}`);
    await expect(journey.getByRole("heading", { name: "Your planning" })).toBeInViewport();
    await expect(journey).toContainText("Now: Your venue and date");
    await openSteps(page);
    await expect(items).toHaveCount(8);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
    await page.screenshot({
      path: `test-results/screenshots/path1-home-${width}.png`,
      fullPage: true,
    });
  }
});

test("a member who can't see guests gets the journey without either guest step", async ({
  page,
}) => {
  const { owner, w } = await fixture("path1-viewer");
  await rpc(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Ceremony", kind: "ceremony" },
    }),
  );
  await rpc(owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name: "Gus Path" } }));
  const viewer = await appUser("path1-viewer-v");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      w,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}`);
  const journey = page.getByTestId("home-journey");
  // With the basics and events done, the venue is next for them.
  await expect(journey).toContainText("Now: Your venue and date");
  await journey.getByText("All steps").click();
  const items = journey.getByRole("listitem");
  await expect(items).toHaveCount(6);
  for (const [n, label] of LABELS.filter(
    (l) => l !== "Your guest list" && l !== "Invitations and replies",
  ).entries())
    await expect(items.nth(n)).toContainText(label);
  await expect(items.filter({ hasText: /^\d*Your guest list/ })).toHaveCount(0);
  await expect(items.filter({ hasText: /^\d*Invitations and replies/ })).toHaveCount(0);
});
