import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// EVT-4 (ADR-075), INV-2 (ADR-078): "Prepare invitations" starts from the event guest lists. Each household or
// guest gets links for exactly the events they are on; the page says who is waiting on each event,
// who can't be included and why, and who is on no list. Drives the real app against the local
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

async function ok<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}

const sql = <T>(text: string, params: unknown[]) =>
  withSuperuser(async (db) => (await db.query(text, params)).rows as T[]);

async function axe(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${label}: ${v.id}`)).toEqual([]);
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * The Examples (Ada, Bo), the Samples (Cy), Dee alone and Eve alone; Ceremony, Reception and a Golf
 * outing. Nobody is on a list yet: each test says who is on which.
 */
async function seed(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Lists links (example)" });
  const guestIds: Record<string, string> = {};
  const hh = async (name: string) =>
    (
      await sql<{ id: string }>(
        "insert into public.households (wedding_id, name) values ($1, $2) returning id",
        [w, name],
      )
    )[0]!.id;
  const examples = await hh("The Examples");
  const samples = await hh("The Samples");
  for (const [name, household] of [
    ["Ada Example", examples],
    ["Bo Example", examples],
    ["Cy Sample", samples],
    ["Dee Alone", null],
    ["Eve Alone", null],
  ] as const) {
    guestIds[name] = (await ok(
      owner.client.rpc("create_guest", {
        p_wedding: w,
        p_guest: { name },
        ...(household && { p_household: household }),
      }),
    )) as string;
  }
  const events: Record<string, string> = {};
  for (const [name, date] of [
    ["Ceremony", "2027-06-12"],
    ["Reception", "2027-06-12"],
    ["Golf outing", "2027-06-11"],
  ] as const) {
    events[name] = (await ok(
      owner.client.rpc("create_event", {
        p_wedding: w,
        p_event: { name, kind: "other", localDate: date },
      }),
    )) as string;
  }
  const onList = (event: string, ...names: string[]) =>
    ok(
      owner.client.rpc("set_event_guests", {
        p_wedding: w,
        p_event: events[event]!,
        p_add: names.map((n) => guestIds[n]!),
        p_remove: [],
      }),
    );
  return { owner, w, guestIds, events, examples, samples, onList };
}

const choice = (page: Page, event: string) =>
  page.getByRole("checkbox", { name: new RegExp(`^${event}`) });

test("each household is invited to exactly the events they are on, and the result says who goes to what", async ({
  page,
}) => {
  const f = await seed("evt4-mixed");
  // Ada comes to both, Bo only to the ceremony, Cy only to the reception, Dee to neither, Eve to golf.
  await f.onList("Ceremony", "Ada Example", "Bo Example");
  await f.onList("Reception", "Ada Example", "Cy Sample");
  await f.onList("Golf outing", "Eve Alone");
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.w}/guests/invitations/bulk`);

  // The events say who is waiting on each, and start ticked when somebody is.
  await expect(page.getByText("2 people on its list without an invitation")).toHaveCount(2);
  await expect(page.getByText("1 person on its list without an invitation")).toHaveCount(1);
  for (const event of ["Ceremony", "Reception", "Golf outing"]) {
    await expect(choice(page, event)).toBeChecked();
  }
  // Dee is on no list, so she is named here as unreachable until she is put on an event.
  const note = page.getByTestId("bulk-lists-note");
  await expect(note).toContainText("1 guest isn't on any event's list");
  await expect(note.getByRole("link", { name: "See them on the guest list" })).toHaveAttribute(
    "href",
    `/app/${f.w}/guests?on=none`,
  );
  await axe(page, "choose");

  // Leave out the golf outing, so Eve isn't part of this round.
  await choice(page, "Golf outing").uncheck();
  await page.getByRole("button", { name: "Next: Check who is invited" }).click();
  await expect(page.getByRole("heading", { name: "Check who is invited" })).toBeVisible();

  // Two rows, not four: only the people on the chosen lists, each with their own events.
  const examples = page.getByRole("listitem").filter({ hasText: "The Examples" });
  await expect(examples).toContainText("2 people · Ceremony, Reception");
  const people = examples.getByTestId("bulk-row-notes").locator("span");
  await expect(people).toHaveText(["Ada Example: Ceremony, Reception", "Bo Example: Ceremony"]);
  const samples = page.getByRole("listitem").filter({ hasText: "The Samples" });
  await expect(samples).toContainText("1 person · Reception");
  await expect(page.getByText("Dee Alone")).toHaveCount(0);
  await expect(page.getByText("Eve Alone")).toHaveCount(0);
  await expect(page.getByText("2 of 2 ticked")).toBeVisible();
  await axe(page, "check");

  const create = page.getByRole("button", { name: /^Prepare invitations for/ });
  await expect(create).toHaveText("Prepare invitations for 2 households and guests (3 people)");
  await create.click();
  await expect(page.getByText(/Prepared invitations for 2 households and guests/)).toBeVisible();

  // The result names each person's own events when a household is mixed.
  const result = page.getByRole("listitem").filter({ hasText: "The Examples" });
  await expect(result).toContainText("Ada Example (Ceremony, Reception), Bo Example (Ceremony)");
  await expect(page.getByRole("listitem").filter({ hasText: "The Samples" })).toContainText(
    "Cy Sample · Reception",
  );

  // What was stored matches: three invitations, the Examples' two under one, nobody extra, and
  // no link on any of them (ADR-078).
  const members = await sql<{ guest: string; event: string }>(
    `select g.full_name guest, e.name event from public.invitation_members m
       join public.guests g on g.id = m.guest_id join public.events e on e.id = m.event_id
      where m.wedding_id = $1 and m.active order by 1, 2`,
    [f.w],
  );
  expect(members).toEqual([
    { guest: "Ada Example", event: "Ceremony" },
    { guest: "Ada Example", event: "Reception" },
    { guest: "Bo Example", event: "Ceremony" },
    { guest: "Cy Sample", event: "Reception" },
  ]);
  const [counts] = await sql<{ invitations: string; parties: string }>(
    `select (select count(*) from public.invitations where wedding_id = $1) invitations,
            (select count(*) from public.invitation_parties where wedding_id = $1) parties`,
    [f.w],
  );
  expect(counts).toEqual({ invitations: "3", parties: "1" });
  const [links] = await sql<{ n: string }>(
    `select (select count(*) from public.invitations where wedding_id = $1 and token_hash is not null)
          + (select count(*) from public.invitation_parties where wedding_id = $1 and token_hash is not null) n`,
    [f.w],
  );
  expect(links!.n).toBe("0");

  // Coming back: nobody is waiting on the ceremony or reception any more; golf still has Eve.
  await page.goto(`/app/${f.w}/guests/invitations/bulk`);
  await expect(page.getByText("Everyone on its list has an invitation")).toHaveCount(2);
  await expect(page.getByText("1 person on its list without an invitation")).toBeVisible();
  await expect(choice(page, "Golf outing")).toBeChecked();
  await expect(choice(page, "Ceremony")).not.toBeChecked();
});

test("a household's existing link is never topped up: the person left out is named, the rest is invited", async ({
  page,
}) => {
  const f = await seed("evt4-topup");
  await f.onList("Ceremony", "Ada Example");
  const hash = createHash("sha256").update(randomUUID()).digest("hex");
  await ok(
    f.owner.client.rpc("create_invitations", {
      p_wedding: f.w,
      p_event_id: f.events["Ceremony"]!,
      p_groups: [{ guestIds: [f.guestIds["Ada Example"]!], householdId: f.examples }],
      p_plus_one_quota: 0,
      p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      p_token_hashes: [hash],
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
  // Bo is put on the ceremony list afterwards, and both are on the reception list.
  await f.onList("Ceremony", "Bo Example");
  await f.onList("Reception", "Ada Example", "Bo Example", "Dee Alone");
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.w}/guests/invitations/bulk`);

  // Bo is on the ceremony list without a link, but Ada's household link can't be extended. The
  // first step says so, and the ceremony starts unticked since no link can be made for it here.
  await expect(
    page.getByText("Nobody can be invited here · 1 can't be invited here"),
  ).toBeVisible();
  await expect(choice(page, "Ceremony")).not.toBeChecked();
  await expect(choice(page, "Reception")).toBeChecked();
  await choice(page, "Ceremony").check();
  await page.getByRole("button", { name: "Next: Check who is invited" }).click();

  const examples = page.getByRole("listitem").filter({ hasText: "The Examples" });
  await expect(examples).toContainText("2 people · Reception");
  await expect(examples.getByTestId("bulk-row-notes")).toHaveText(
    "Ceremony: 1 person isn't on the household's existing link, which stays as it is",
  );
  await expect(
    page.getByText(/1 of them has an event they can't be invited to here/),
  ).toBeVisible();
  await page.getByRole("button", { name: /^Prepare invitations for/ }).click();
  await expect(page.getByText(/Prepared invitations for 2 households and guests/)).toBeVisible();

  // Ada's ceremony link is untouched, Bo has no ceremony place, and the reception invitation is new
  // and not sent (no link).
  const rows = await sql<{ guest: string; event: string; hash: string }>(
    `select g.full_name guest, e.name event, i.token_hash hash from public.invitation_members m
       join public.invitations i on i.id = m.invitation_id
       join public.guests g on g.id = m.guest_id join public.events e on e.id = m.event_id
      where m.wedding_id = $1 and m.active and g.full_name like '%Example' order by 1, 2`,
    [f.w],
  );
  expect(rows.map((r) => `${r.guest}: ${r.event}`)).toEqual([
    "Ada Example: Ceremony",
    "Ada Example: Reception",
    "Bo Example: Reception",
  ]);
  expect(rows[0]!.hash).toBe(hash);
  expect(rows[1]!.hash).toBeNull();
  expect(rows[2]!.hash).toBeNull();
});

test("with nobody on a list there is nobody to invite, and the page says how to change that", async ({
  page,
}) => {
  const f = await seed("evt4-empty");
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.w}/guests/invitations/bulk`);

  await expect(page.getByText("Everyone on its list has an invitation")).toHaveCount(3);
  const note = page.getByTestId("bulk-lists-note");
  await expect(note).toContainText("Nobody is waiting for an invitation.");
  await expect(note).toContainText("5 guests aren't on any event's list");
  await expect(note.getByRole("link", { name: "See them on the guest list" })).toBeVisible();

  await page.getByRole("button", { name: "Next: Check who is invited" }).click();
  await expect(
    page.getByText("Everyone on these events' guest lists already has an invitation."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Tick someone to invite" })).toBeDisabled();
  await page.getByRole("button", { name: "Back to events and dates" }).click();

  // Once guests are on a list the note about it goes away.
  await f.onList("Ceremony", "Ada Example", "Bo Example", "Cy Sample", "Dee Alone", "Eve Alone");
  await page.reload();
  await expect(page.getByTestId("bulk-lists-note")).toHaveCount(0);
  await expect(page.getByText("5 people on its list without an invitation")).toBeVisible();
});

test("the steps reflow at 320px and pass axe with the counts and notes in place", async ({
  page,
}) => {
  const f = await seed("evt4-narrow");
  await f.onList("Ceremony", "Ada Example", "Bo Example");
  await f.onList("Reception", "Ada Example", "Cy Sample");
  await page.setViewportSize({ width: 320, height: 800 });
  await signInViaUi(page, f.owner);
  await page.goto(`/app/${f.w}/guests/invitations/bulk`);
  await expect(page.getByTestId("bulk-lists-note")).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await axe(page, "choose@320");
  await page.screenshot({
    path: "test-results/screenshots/320/bulk-lists-choose.png",
    fullPage: true,
  });

  await page.getByRole("button", { name: "Next: Check who is invited" }).click();
  await expect(page.getByTestId("bulk-row-notes").first()).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await axe(page, "check@320");
  await page.screenshot({
    path: "test-results/screenshots/320/bulk-lists-check.png",
    fullPage: true,
  });

  await page.getByRole("button", { name: /^Prepare invitations for/ }).click();
  await expect(page.getByText(/Prepared invitations for/)).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await axe(page, "result@320");
  await page.screenshot({
    path: "test-results/screenshots/320/bulk-lists-result.png",
    fullPage: true,
  });
});
