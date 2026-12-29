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

// GC-4 (ADR-076): Invitations & replies, one event at a time. Who on the event's list still needs
// a link (created here, shown once, nothing sent), the replies, and the event's emails to prepare
// and approve (owner only, captured locally in test mode). Old Guest emails links keep their event.
// Drives the real app against the local stack. Every name is synthetic.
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
 * Reception with Ann and Ben Parker (one household) and Cy Solo on its list, each with an email.
 * Only Ann has a link so far. A Brunch nobody is on.
 */
async function fixture(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Replies (example)" });
  const ids: Record<string, string> = {};
  for (const [name, extra] of [
    ["Ann Parker", { household: "The Parkers", email: "ann@example.test" }],
    ["Ben Parker", { household: "The Parkers", email: "ben@example.test" }],
    ["Cy Solo", { email: "cy@example.test" }],
  ] as const) {
    ids[name] = await rpc<string>(
      owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name, ...extra } }),
    );
  }
  const reception = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "reception" },
    }),
  );
  await rpc(
    owner.client.rpc("create_event", { p_wedding: w, p_event: { name: "Brunch", kind: "other" } }),
  );
  await rpc(
    owner.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: reception,
      p_groups: [{ guestIds: [ids["Ann Parker"]], householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      p_deadline: new Date(Date.now() + 20 * 86_400_000).toISOString(),
      p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
  await rpc(
    owner.client.rpc("set_event_guests", {
      p_wedding: w,
      p_event: reception,
      p_add: [ids["Ben Parker"], ids["Cy Solo"]],
      p_remove: [],
    }),
  );
  return { owner, w, reception, ids };
}

const liveLinks = async (w: string) =>
  (
    await withSuperuser((db) =>
      db.query(
        "select count(*)::int as n from public.invitations where wedding_id = $1 and revoked_at is null",
        [w],
      ),
    )
  ).rows[0].n as number;

async function axeClean(page: Page, label: string) {
  expect(await overflow(page), `${label} overflow`).toBeLessThanOrEqual(0);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${label}: ${v.id}`)).toEqual([]);
}

test("one event's page prepares invitations for everyone on its list who needs one", async ({
  page,
}) => {
  const f = await fixture("replies-links");
  await signInViaUi(page, f.owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    // `?event=` opens that event, as the dashboard's links do.
    await page.goto(`/app/${f.w}/guests/invitations?event=${f.reception}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Invitations & replies" }),
    ).toBeVisible();
    const needs = page.getByTestId("needs-link");
    await expect(needs.getByRole("heading", { name: "Needs an invitation (2)" })).toBeVisible();
    await expect(needs).toContainText("Ben Parker");
    await expect(needs).toContainText("Cy Solo");
    await expect(needs).not.toContainText("Ann Parker");
    await axeClean(page, `needs-link@${width}`);
    await page.screenshot({
      path: `test-results/screenshots/gc4-replies-${width}.png`,
      fullPage: true,
    });
  }

  // ADR-078: the one action opens Prepare invitations with the Reception chosen.
  await page.getByRole("link", { name: /^Prepare invitations for 2 guests/ }).click();
  await expect(page.getByRole("checkbox", { name: /Reception/ })).toBeChecked();
  await page.getByRole("button", { name: "Next: Check who is invited" }).click();
  await expect(page.getByRole("checkbox", { name: /The Parkers/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Cy Solo/ })).toBeChecked();
  await page.getByRole("button", { name: /^Prepare invitations for/ }).click();
  await expect(page.getByTestId("prepared-result")).toBeVisible();
  // Two invitations prepared (Ann's from before makes three), and neither has a link yet.
  expect(await liveLinks(f.w)).toBe(3);
  await page.goto(`/app/${f.w}/guests/invitations?event=${f.reception}`);
  const needs = page.getByTestId("needs-link");
  await expect(needs.getByRole("heading", { name: "Needs an invitation (0)" })).toBeVisible();
  await expect(needs).toContainText("Everyone on the Reception guest list has an invitation.");
  await expect(page.getByRole("heading", { level: 3, name: "Invitations (3)" })).toBeVisible();

  // An event nobody is on shows no Needs an invitation section at all.
  await page.getByRole("link", { name: "Brunch" }).click();
  await expect(page.getByTestId("needs-link")).toHaveCount(0);
});

test("the same page prepares the event's reminders and the owner approves one, by keyboard", async ({
  page,
}) => {
  const f = await fixture("replies-mail");
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/app/${f.w}/guests/invitations?tab=event-${f.reception}`);

  // The event card's email line jumps down to this event's Emails.
  const jump = page.getByRole("link", {
    name: "Prepare reply confirmations and reminders for Reception",
  });
  await jump.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#emails$/);
  const emails = page.getByRole("region", { name: "Emails", exact: true });
  await expect(emails.getByTestId("guest-mail-status")).toContainText("Test mode");
  // Only Ann has a working link, so one reminder.
  await expect(emails.getByTestId("recipients")).toContainText(
    "1 address for guests still waiting to reply.",
  );
  await emails.getByRole("button", { name: "Prepare reminders for Reception" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Prepared 1 reminder to review/)).toBeVisible();
  await expect(emails.getByRole("heading", { level: 4, name: "To review (1)" })).toBeVisible();
  const ann = emails.getByRole("listitem").filter({ hasText: "Reply reminder to Ann Parker" });
  await ann.getByText("Read the email").click();
  await expect(ann).toContainText("ann@example.test");
  await ann.getByRole("button", { name: "Approve and send to Ann Parker" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Captured by the local test sink. It was not delivered to anyone."),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: /Sent and discarded/ })).toContainText(
    "Captured locally",
  );

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await axeClean(page, `emails@${width}`);
  }
});

test("old Guest emails links keep their event, and a partner prepares but can't approve", async ({
  page,
}) => {
  const f = await fixture("replies-partner");
  const partner = await appUser("replies-partner-p");
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role) values ($1, $2, 'partner')",
      [f.w, partner.id],
    ),
  );
  await signInViaUi(page, partner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${f.w}/guests/messages?event=${f.reception}`);
  await expect(page).toHaveURL(`/app/${f.w}/guests/invitations?tab=event-${f.reception}#emails`);
  const emails = page.getByRole("region", { name: "Emails", exact: true });
  await emails.getByRole("button", { name: "Prepare reminders for Reception" }).click();
  await expect(page.getByText(/Prepared 1 reminder to review/)).toBeVisible();
  await expect(emails.getByText("Only the workspace owner can approve sending.")).toBeVisible();
  await expect(emails.getByRole("button", { name: /Approve and send/ })).toHaveCount(0);
  // No event, or a malformed one: the page itself, first event open.
  await page.goto(`/app/${f.w}/guests/messages?event=not-a-uuid`);
  await expect(page).toHaveURL(`/app/${f.w}/guests/invitations`);
  // Guest emails are no longer a page of their own in the menu.
  await expect(page.getByRole("link", { name: "Guest emails" })).toHaveCount(0);
});
