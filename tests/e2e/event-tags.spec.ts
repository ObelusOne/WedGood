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

// ADR-075 (EVT-2): events as tags on guests. Add to events and Take off an event from the guest
// list, the event filter, "No link yet" under each event with Create links, a guest's Events, and
// the final list against the event guest lists. Nothing here creates a link unless asked. Drives
// the real app against the local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) throw new Error("CI must provide the local Supabase stack");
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

async function rpc<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

async function axe(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${label}: ${v.id}`)).toEqual([]);
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const sql = <T>(text: string, params: unknown[]) =>
  withSuperuser(async (db) => (await db.query(text, params)).rows as T[]);

type Fixture = {
  owner: TestUser;
  w: string;
  ceremony: string;
  golf: string;
  ids: Record<string, string>;
};

/** The Parkers (Ann, Ben), Cy and Dee on their own; a Ceremony and a Golf outing; Ann invited. */
async function fixture(label: string): Promise<Fixture> {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Event tags wedding" });
  const event = (name: string, kind: string) =>
    rpc<string>(
      owner.client.rpc("create_event", {
        p_wedding: w,
        p_event: { name, kind, localDate: "2027-06-12" },
      }),
    );
  const ceremony = await event("Ceremony", "ceremony");
  const golf = await event("Golf outing", "other");
  const ids: Record<string, string> = {};
  for (const [name, extra] of [
    ["Ann Parker", { household: "The Parkers" }],
    ["Ben Parker", { household: "The Parkers" }],
    ["Cy Solo", {}],
    ["Dee Solo", {}],
  ] as const) {
    ids[name] = await rpc<string>(
      owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name, ...extra } }),
    );
  }
  await rpc(
    owner.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: ceremony,
      p_groups: [{ guestIds: [ids["Ann Parker"]], householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
  return { owner, w, ceremony, golf, ids };
}

const listed = (event: string) =>
  sql<{ full_name: string }>(
    `select g.full_name from public.event_guests e join public.guests g on g.id = e.guest_id
      where e.event_id = $1 order by g.full_name`,
    [event],
  ).then((rows) => rows.map((r) => r.full_name));
const links = (w: string) =>
  sql<{ n: number }>(
    "select count(*)::int as n from public.invitation_members where wedding_id = $1 and active",
    [w],
  ).then((rows) => rows[0]!.n);

const tick = (page: Page, name: string) =>
  page.getByRole("checkbox", { name: `Select ${name}`, exact: true });
const row = (page: Page, name: string) =>
  page.getByTestId("guest-row").filter({ has: page.getByRole("link", { name, exact: true }) });

test("tag guests with events from the guest list, filter by event, and take planned guests off", async ({
  page,
}) => {
  const f = await fixture("tags-bulk");
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${f.w}/guests`);
  await tick(page, "Ben Parker").check();
  await tick(page, "Cy Solo").check();
  const bar = page.getByTestId("selection-bar");
  await bar.getByRole("button", { name: "Change 2 guests" }).click();
  await page.getByRole("menuitem", { name: "Events…" }).click();
  const add = page.getByRole("dialog", { name: /^Events: 2 guests/ });
  await add.getByRole("checkbox", { name: "Ceremony" }).check();
  await add.getByRole("checkbox", { name: "Golf outing" }).check();
  await expect(add.getByTestId("bulk-preview")).toContainText(
    "2 guests will be added to Ceremony and Golf outing.",
  );
  await axe(page, "add-to-events");
  await add.getByRole("button", { name: "Add to the events (2)" }).click();
  await expect(page.getByText("Added to 2 events. No invitations were created.")).toBeVisible();
  expect(await listed(f.ceremony)).toEqual(["Ann Parker", "Ben Parker", "Cy Solo"]);
  expect(await listed(f.golf)).toEqual(["Ben Parker", "Cy Solo"]);
  expect(await links(f.w)).toBe(1);

  // Each guest shows their events: a reply where there is a link, No link yet otherwise.
  await expect(row(page, "Ann Parker")).toContainText("Ceremony: Waiting");
  await expect(row(page, "Ben Parker")).toContainText("Ceremony: No link yet");
  await expect(row(page, "Ben Parker")).toContainText("Golf outing: No link yet");
  await expect(row(page, "Dee Solo")).toContainText("Not invited to any event");

  // The event filter, and guests on no event.
  await page.goto(`/app/${f.w}/guests?on=${f.golf}`);
  await expect(page.getByText("Showing 2 guests that match.")).toBeVisible();
  await page.goto(`/app/${f.w}/guests?on=none`);
  await expect(page.getByText("Showing 1 guest that match.")).toBeVisible();
  await expect(row(page, "Dee Solo")).toBeVisible();
  // With an event chosen, a planned guest reads No link yet.
  await page.goto(`/app/${f.w}/guests?event=${f.golf}`);
  await expect(row(page, "Ben Parker")).toContainText("No link yet");

  // Taking off: Cy is planned and goes; Ann has a link and stays, pointed to the event page.
  await page.goto(`/app/${f.w}/guests`);
  // Ticks are kept between visits: Ben and Cy are still ticked from before.
  await tick(page, "Ben Parker").uncheck();
  await tick(page, "Ann Parker").check();
  await bar.getByRole("button", { name: "Change 2 guests" }).click();
  await page.getByRole("menuitem", { name: "Events…" }).click();
  const off = page.getByRole("dialog", { name: /^Events: 2 guests/ });
  // Opens on Add to; Take off is the other half of the same tray.
  await expect(off.getByRole("radio", { name: "Add to" })).toBeChecked();
  await off.getByText("Take off", { exact: true }).click(); // the radio's label
  await expect(off.getByRole("radio", { name: "Take off" })).toBeChecked();
  await off.getByLabel("Event").selectOption({ label: "Ceremony" });
  const preview = off.getByTestId("bulk-preview");
  await expect(preview).toContainText("1 guest will be taken off Ceremony.");
  await expect(preview).toContainText("Ann Parker has a link, so stays.");
  await expect(preview.getByRole("link", { name: "the Ceremony guest list" })).toHaveAttribute(
    "href",
    `/app/${f.w}/plan/events/${f.ceremony}/guests`,
  );
  await off.getByRole("button", { name: "Take off (1)" }).click();
  await expect(page.getByText("Took 1 guest off the event.")).toBeVisible();
  expect(await listed(f.ceremony)).toEqual(["Ann Parker", "Ben Parker"]);
  expect(await links(f.w)).toBe(1);
});

test("an event's guest list shows No invitation yet, prepares them, and a guest's page lists events", async ({
  page,
}) => {
  const f = await fixture("tags-event");
  await rpc(
    f.owner.client.rpc("add_event_guests", {
      p_wedding: f.w,
      p_events: [f.ceremony, f.golf],
      p_guests: [f.ids["Ben Parker"], f.ids["Cy Solo"]],
    }),
  );
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${f.w}/plan/events/${f.ceremony}/guests`);
  await expect(page.getByTestId("event-list-counts")).toHaveText(
    "3 guests on the list · 1 with a link · 0 replied",
  );
  const planned = page.getByTestId("planned-guests");
  await expect(planned).toContainText("Ben Parker");
  await expect(planned).toContainText("Cy Solo");
  await axe(page, "event-list");

  // Prepare invitations (ADR-078) opens with the Ceremony chosen; Ben and Cy are ticked.
  await page.getByRole("link", { name: /^Prepare invitations for 2 guests/ }).click();
  await expect(page.getByRole("checkbox", { name: /Ceremony/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Golf outing/ })).not.toBeChecked();
  await page.getByRole("button", { name: "Next: Check who is invited" }).click();
  await page.getByRole("button", { name: /^Prepare invitations for/ }).click();
  await expect(page.getByTestId("prepared-result")).toBeVisible();
  expect(await links(f.w)).toBe(3);
  await page.goto(`/app/${f.w}/plan/events/${f.ceremony}/guests`);
  await expect(page.getByTestId("planned-guests")).toHaveCount(0);
  await expect(page.getByTestId("event-list-counts")).toHaveText(
    "3 guests on the list · 1 with a link · 0 replied · 2 not sent yet",
  );

  // On the Golf outing, a planned guest can be taken off right there.
  await page.goto(`/app/${f.w}/plan/events/${f.golf}/guests`);
  await page.getByRole("button", { name: "Take off Cy Solo, from the Golf outing list" }).click();
  await expect(page.getByText("Cy Solo is off the Golf outing list.")).toBeVisible();
  expect(await listed(f.golf)).toEqual(["Ben Parker"]);

  // Ben's page lists his events.
  await page.goto(`/app/${f.w}/guests/${f.ids["Ben Parker"]}`);
  const events = page.getByTestId("guest-events");
  await expect(events).toContainText("Ceremony");
  await expect(events).toContainText("Not sent yet");
  await expect(events).toContainText("Golf outing");
  await expect(events).toContainText("No link yet");
  await axe(page, "guest-page-events");

  // Both ways (ADR-077 amendment): Change events opens Edit guest at its boxes. Unticking the
  // Ceremony shows the event's own removal preview, and Save removes Ben there; the Ceremony's list
  // shows it. Ticking it again puts him back as planned, with no link.
  await page.getByRole("button", { name: "Change events" }).click();
  const edit = page.getByRole("dialog", { name: "Edit guest" });
  const ceremony = edit.getByRole("checkbox", { name: /^Ceremony/ });
  await expect(ceremony).toBeFocused();
  await expect(ceremony).toBeChecked();
  await ceremony.uncheck();
  await expect(
    edit.getByTestId("event-removal").getByText("What changes at Ceremony"),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/1280/guest-page-event-removal.png" });
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  expect(await listed(f.ceremony)).not.toContain("Ben Parker");
  await expect(events).not.toContainText("Ceremony");
  await page.goto(`/app/${f.w}/plan/events/${f.ceremony}/guests`);
  await expect(page.getByTestId("event-list-counts")).toHaveText(
    "2 guests on the list · 1 with a link · 0 replied · 1 not sent yet",
  );
  await page.goto(`/app/${f.w}/guests/${f.ids["Ben Parker"]}`);
  await page.getByRole("button", { name: "Change events" }).click();
  await edit.getByRole("checkbox", { name: /^Ceremony/ }).check();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  expect(await listed(f.ceremony)).toContain("Ben Parker");
  await page.goto(`/app/${f.w}/plan/events/${f.ceremony}/guests`);
  await expect(page.getByTestId("planned-guests")).toContainText("Ben Parker");
  expect(await links(f.w)).toBe(2); // Ann and Cy keep theirs; adding Ben back made none
});

test("event tags fit a phone", async ({ page }) => {
  const f = await fixture("tags-phone");
  await rpc(
    f.owner.client.rpc("add_event_guests", {
      p_wedding: f.w,
      p_events: [f.golf],
      p_guests: [f.ids["Ben Parker"], f.ids["Cy Solo"]],
    }),
  );
  await signInViaUi(page, f.owner);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of [
      `plan/events/${f.golf}/guests`,
      `guests/${f.ids["Ben Parker"]}`,
      "guests",
    ]) {
      await page.goto(`/app/${f.w}/${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await overflow(page), `${path}@${width}`).toBeLessThanOrEqual(0);
    }
  }
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(`/app/${f.w}/plan/events/${f.golf}/guests`);
  await axe(page, "event-list@320");
});
