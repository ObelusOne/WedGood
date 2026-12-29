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

// RF-03D: links for the people the couple ticks, on their own page, against the real local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for RSVP specs");
}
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

/** Two households and one guest on their own, with a ceremony and a reception. Example names only. */
async function seed(label: string, names: string[] = []) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: "Links (example)" });
  await ok(
    owner.client.rpc("commit_guest_import", {
      p_wedding: wedding,
      p_rows: [
        { name: "Ada Example", household: "The Examples" },
        { name: "Bo Example", household: "The Examples" },
        { name: "Cy Sample", household: "The Samples" },
        { name: "Dee Alone" },
        ...names.map((name) => ({ name })),
      ],
      p_idempotency_key: `seed-${randomUUID()}`,
    }),
  );
  const events: string[] = [];
  for (const [name, date] of [
    ["Ceremony", "2027-06-12"],
    ["Reception", "2027-06-12"],
  ] as const) {
    events.push(
      (await ok(
        owner.client.rpc("create_event", {
          p_wedding: wedding,
          p_event: { name, kind: name.toLowerCase(), localDate: date },
        }),
      )) as string,
    );
  }
  // Links are made for the people on an event's guest list (EVT-4): everyone is on both.
  await withSuperuser((db) =>
    db.query(
      `insert into public.event_guests (wedding_id, event_id, guest_id)
         select $1, e, g.id from unnest($2::uuid[]) e
           cross join public.guests g where g.wedding_id = $1
       on conflict do nothing`,
      [wedding, events],
    ),
  );
  return { owner, wedding, ceremony: events[0]!, reception: events[1]! };
}

async function checkPage(page: Page, name: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations, `${name} axe`).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${name} overflow`).toBeLessThanOrEqual(0);
  const width = page.viewportSize()?.width ?? 0;
  await page.screenshot({ path: `test-results/screenshots/${width}/${name}.png` });
}

/** Opens the page from the invitations page and moves to the check, with both events chosen. */
const openCheck = async (page: Page, wedding: string) => {
  await page.goto(`/app/${wedding}/guests/invitations`);
  await page.getByRole("link", { name: "Prepare invitations", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${wedding}/guests/invitations/bulk$`));
  await expect(page.getByRole("heading", { name: "Choose events and dates" })).toBeVisible();
  await page.getByRole("button", { name: "Next: Check who is invited" }).click();
  await expect(page.getByRole("heading", { name: "Check who is invited" })).toBeVisible();
};

/** The Ceremony invitation a guest is on, for finding its row on Invitations & replies. */
const firstInvitation = async (wedding: string, name: string) =>
  withSuperuser(
    async (db) =>
      (
        await db.query(
          `select i.id from public.invitations i
             join public.invitation_members m on m.invitation_id = i.id
             join public.guests g on g.id = m.guest_id
             join public.events e on e.id = i.event_id
            where i.wedding_id = $1 and g.full_name = $2 and e.name = 'Ceremony'`,
          [wedding, name],
        )
      ).rows[0].id as string,
  );

const count = (wedding: string, table: "invitations" | "invitation_parties") =>
  withSuperuser(async (db) =>
    Number(
      (await db.query(`select count(*) n from public.${table} where wedding_id=$1`, [wedding]))
        .rows[0].n,
    ),
  );

test("the couple ticks who is invited, prepares their invitations with no link, and can come back for the rest", async ({
  page,
  browser,
}) => {
  const { owner, wedding } = await seed("bulk-flow", ["=SUM(1+1) Formula"]);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests/invitations/bulk`);
  await expect(page.getByRole("heading", { level: 1, name: "Prepare invitations" })).toBeVisible();

  // Step one: both events start ticked; nothing is prepared or previewed yet.
  await expect(page.getByRole("checkbox", { name: /Ceremony/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Reception/ })).toBeChecked();
  expect(await count(wedding, "invitations")).toBe(0);
  await page.getByRole("button", { name: "Next: Check who is invited" }).click();

  // Step two: everyone who can be invited is ticked and the button says what it will prepare.
  const summary = page.getByText(/can be invited to the events they are on/);
  await expect(summary).toContainText("4 households and guests can be invited");
  await expect(summary).toContainText("(5 people)");
  await expect(page.getByText("4 of 4 ticked")).toBeVisible();
  const prepare = page.getByRole("button", { name: /^Prepare invitations for/ });
  await expect(prepare).toHaveText("Prepare invitations for 4 households and guests (5 people)");
  await expect(page.getByText("Preparing sends nothing and makes no links.")).toBeVisible();

  // Unticking a household takes it out of the count, and out of the call.
  await page.getByRole("checkbox", { name: /The Samples/ }).uncheck();
  await expect(page.getByText("3 of 4 ticked")).toBeVisible();
  await expect(prepare).toHaveText("Prepare invitations for 3 households and guests (4 people)");
  await prepare.click();
  const result = page.getByTestId("prepared-result");
  await expect(result.getByRole("status")).toHaveText(
    "Prepared invitations for 3 households and guests. Nothing has been sent, and no links exist yet.",
  );
  await expect(
    result.getByText(/1 household or guest was not ticked and has no invitation yet/),
  ).toBeVisible();
  await expect(result.getByText("The Examples")).toBeVisible();
  await expect(result.getByText("The Samples")).toHaveCount(0);
  // A name that looks like a formula is shown as text.
  await expect(result.getByText("=SUM(1+1) Formula")).toBeVisible();
  // No link anywhere on the page.
  await expect(page.getByRole("button", { name: /Copy link/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Download spreadsheet/ })).toHaveCount(0);

  // In the database: invitations for the ticked households only, and no link, so nobody can open one.
  const stored = await withSuperuser(async (db) => ({
    invitations: (
      await db.query("select token_hash, issued_at from public.invitations where wedding_id=$1", [
        wedding,
      ])
    ).rows as { token_hash: string | null; issued_at: string | null }[],
    parties: (
      await db.query(
        "select token_hash, issued_at from public.invitation_parties where wedding_id=$1",
        [wedding],
      )
    ).rows as { token_hash: string | null; issued_at: string | null }[],
    samples: Number(
      (
        await db.query(
          `select count(*) n from public.invitations i join public.households h on h.id = i.household_id
            where i.wedding_id=$1 and h.name='The Samples'`,
          [wedding],
        )
      ).rows[0].n,
    ),
  }));
  expect(stored.invitations).toHaveLength(6);
  expect(stored.parties).toHaveLength(3);
  expect(
    [...stored.invitations, ...stored.parties].every(
      (r) => r.token_hash === null && r.issued_at === null,
    ),
  ).toBe(true);
  expect(stored.samples).toBe(0);

  // Invitations & replies says Not sent yet, and Make its link is the way to share one by hand.
  await page.getByRole("link", { name: "Back to invitations and replies" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${wedding}/guests/invitations$`));
  await expect(page.getByTestId("link-counts").first()).toContainText("not sent yet");
  const row = page.locator("#invitation-" + (await firstInvitation(wedding, "Ada Example")));
  await expect(row).toContainText("Not sent yet");
  await expect(row.getByRole("button", { name: /Mark as shared/ })).toHaveCount(0);
  await row.getByRole("button", { name: /More actions for/ }).click();
  await page.getByRole("menuitem", { name: "Make its link" }).click();
  const tray = page.getByRole("dialog");
  await expect(tray).toContainText("This invitation hasn't been sent.");
  await tray.getByRole("button", { name: "Make its link" }).click();
  const url = await tray
    .getByLabel(/^Private link for/)
    .first()
    .inputValue();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const guest = await ctx.newPage();
  await guest.goto(new URL(url).pathname);
  await expect(guest.getByText(/Ada/).first()).toBeVisible();
  await ctx.close();

  // Coming back, only the household left unticked can be invited; the rest are prepared.
  await openCheck(page, wedding);
  await expect(page.getByText(/1 household or guest can be invited/)).toBeVisible();
  await expect(
    page.getByText(/households and guests already have an invitation prepared and not sent yet/),
  ).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /The Samples/ })).toBeChecked();
  expect(await count(wedding, "invitations")).toBe(6);
});

test("someone a guest named as a plus-one starts unticked, and can be ticked on purpose", async ({
  page,
}) => {
  const { owner, wedding } = await seed("bulk-plusone");
  await withSuperuser((db) =>
    db.query(
      "update public.guests set tags = array['plus-one'] where wedding_id=$1 and full_name='Dee Alone'",
      [wedding],
    ),
  );
  await signInViaUi(page, owner);
  await openCheck(page, wedding);
  await expect(
    page.getByText(/1 of them includes someone a guest named as their plus-one/),
  ).toBeVisible();
  await expect(page.getByText("2 of 3 ticked")).toBeVisible();
  const dee = page.getByRole("checkbox", { name: /Dee Alone/ });
  await expect(dee).not.toBeChecked();
  await expect(page.getByText("Includes a plus-one a guest named")).toBeVisible();
  const create = page.getByRole("button", { name: /^Prepare invitations for/ });
  await expect(create).toHaveText("Prepare invitations for 2 households and guests (3 people)");
  await dee.check();
  await expect(create).toHaveText("Prepare invitations for 3 households and guests (4 people)");
  await dee.uncheck();
  await page.getByRole("button", { name: "Tick all", exact: true }).click();
  await expect(page.getByText("3 of 3 ticked")).toBeVisible();
  await page.getByRole("button", { name: "Untick all", exact: true }).click();
  await expect(page.getByText("0 of 3 ticked")).toBeVisible();
  await expect(page.getByRole("button", { name: "Tick someone to invite" })).toBeDisabled();
  expect(await count(wedding, "invitations")).toBe(0);
});

test("a household that already has a link is left alone, listed under its own filter", async ({
  page,
}) => {
  const { owner, wedding, ceremony, reception } = await seed("bulk-existing");
  const { household, guests } = await withSuperuser(async (db) => ({
    household: (
      await db.query(
        "select id from public.households where wedding_id=$1 and name='The Samples'",
        [wedding],
      )
    ).rows[0].id as string,
    guests: (
      await db.query("select id from public.guests where wedding_id=$1 and full_name='Cy Sample'", [
        wedding,
      ])
    ).rows.map((r) => r.id as string),
  }));
  // The Samples already have a link to each event, so there is nothing left to give them.
  const hashes: string[] = [];
  for (const event of [ceremony, reception]) {
    const hash = createHash("sha256").update(randomUUID()).digest("hex");
    hashes.push(hash);
    await ok(
      owner.client.rpc("create_invitations", {
        p_wedding: wedding,
        p_event_id: event,
        p_groups: [{ guestIds: guests, householdId: household }],
        p_plus_one_quota: 0,
        p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        p_token_hashes: [hash],
        p_idempotency_key: `key-${randomUUID()}`,
      }),
    );
  }
  await signInViaUi(page, owner);
  await openCheck(page, wedding);
  await expect(
    page.getByText(/2 households and guests can be invited to the events/),
  ).toBeVisible();
  await expect(
    page.getByText(
      "1 household or guest already has a link. It is left alone. To replace a link, use New link on its row.",
    ),
  ).toBeVisible();

  // The filter lists who is left out and why, with nothing to tick.
  await page.getByRole("button", { name: /Already invited/ }).click();
  await expect(page.getByText("The Samples")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /The Samples/ })).toHaveCount(0);
  await page.getByRole("button", { name: /Can be invited/ }).click();
  await expect(page.getByRole("checkbox", { name: /The Samples/ })).toHaveCount(0);

  await page.getByRole("button", { name: /^Prepare invitations for/ }).click();
  await expect(page.getByText(/Prepared invitations for 2 households and guests/)).toBeVisible();
  await expect(page.getByText("The Samples")).toHaveCount(0);
  const kept = await withSuperuser(
    async (db) =>
      (
        await db.query(
          "select token_hash, revoked_at from public.invitations where wedding_id=$1 and household_id=$2",
          [wedding, household],
        )
      ).rows,
  );
  expect(kept.map((r) => r.token_hash).sort()).toEqual([...hashes].sort());
  expect(kept.every((r) => r.revoked_at === null)).toBe(true);
});

test("a refused first step says why and keeps what was typed", async ({ page }) => {
  const { owner, wedding } = await seed("bulk-validate");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests/invitations/bulk`);
  await page.getByLabel("Plus-ones allowed").selectOption("2");
  await page.getByLabel(/^Reply by/).fill("2027-04-01");
  await page.getByLabel(/^Links work until/).fill("");
  await page.getByRole("button", { name: "Next: Check who is invited" }).click();
  await expect(page.getByText("Choose when the links stop working.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose events and dates" })).toBeVisible();
  await expect(page.getByLabel("Plus-ones allowed")).toHaveValue("2");
  await expect(page.getByLabel(/^Reply by/)).toHaveValue("2027-04-01");
  await page.getByRole("checkbox", { name: /Ceremony/ }).uncheck();
  await page.getByRole("checkbox", { name: /Reception/ }).uncheck();
  await page.getByLabel(/^Links work until/).fill("2027-05-01");
  await page.getByRole("button", { name: "Next: Check who is invited" }).click();
  await expect(page.getByText("Choose at least one event.")).toBeVisible();
  expect(await count(wedding, "invitations")).toBe(0);
});

test("a viewer has no way to prepare invitations", async ({ page }) => {
  const { wedding } = await seed("bulk-viewer");
  const viewer = await appUser("bulk-viewer-member");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/guests/invitations`);
  await expect(page.getByText(/limited to the workspace owner and partner/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Prepare invitations", exact: true })).toHaveCount(0);
  await page.goto(`/app/${wedding}/guests/invitations/bulk`);
  await expect(page.getByText(/limited to the people who manage the guest list/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Next: Check/ })).toHaveCount(0);
});

for (const width of [320, 390, 1280]) {
  test(`each step and the result fit and pass the accessibility check at ${width}px`, async ({
    page,
  }) => {
    const { owner, wedding } = await seed(`bulk-a11y-${width}`);
    await page.setViewportSize({ width, height: 800 });
    await signInViaUi(page, owner);
    await page.goto(`/app/${wedding}/guests/invitations/bulk`);
    await expect(page.getByRole("heading", { name: "Choose events and dates" })).toBeVisible();
    await checkPage(page, `bulk-links-choose@${width}`);
    const next = page.getByRole("button", { name: "Next: Check who is invited" });
    expect((await next.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await next.click();
    await expect(page.getByText("3 of 3 ticked")).toBeVisible();
    await checkPage(page, `bulk-links-check@${width}`);
    // Each row's tick is a comfortable target.
    const tick = page.getByRole("checkbox", { name: /The Examples/ });
    expect(
      (await tick.locator("xpath=ancestor::label").boundingBox())?.height,
    ).toBeGreaterThanOrEqual(44);
    const create = page.getByRole("button", { name: /^Prepare invitations for/ });
    expect((await create.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await create.click();
    await expect(page.getByText(/Prepared invitations for/)).toBeVisible();
    await checkPage(page, `bulk-prepared@${width}`);
  });
}

test("prepared invitations read Not sent yet wherever replies are counted, apart from waiting", async ({
  page,
}) => {
  const { owner, wedding, ceremony } = await seed("bulk-not-sent");
  const plan = (await ok(
    owner.client.rpc("preview_bulk_links", { p_wedding: wedding, p_event_ids: [ceremony] }),
  )) as { o_key: string }[];
  await ok(
    owner.client.rpc("prepare_invitations", {
      p_wedding: wedding,
      p_event_ids: [ceremony],
      p_keys: plan.map((r) => r.o_key),
      p_plus_one_quota: 0,
      p_expires_at: new Date(Date.now() + 60 * 86_400_000).toISOString(),
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
  await signInViaUi(page, owner);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });

    // The event's counts: four invited, none waiting, four not sent yet.
    await page.goto(`/app/${wedding}/plan/events/${ceremony}/guests`);
    const strip = page.getByTestId("count-strip");
    const figure = (label: string) =>
      strip
        .getByRole("list", { name: "Responses for Ceremony" })
        .or(strip.locator('dl[aria-label="Responses for Ceremony"]'))
        .locator("div")
        .filter({ has: page.locator("dt", { hasText: new RegExp(`^${label}$`) }) });
    await expect(figure("Not sent yet").locator("dd")).toHaveText("4");
    await expect(figure("Waiting").locator("dd")).toHaveText("0");
    await expect(strip).toContainText("4 not sent yet");
    await checkPage(page, `not-sent-event@${width}`);

    // The guest list for the event: each guest reads Not sent yet, with a filter of its own.
    await page.goto(`/app/${wedding}/guests?event=${ceremony}`);
    await expect(page.getByRole("link", { name: /Not sent yet/ })).toBeVisible();
    await page.getByRole("link", { name: /Not sent yet/ }).click();
    await expect(page.getByTestId("guest-row")).toHaveCount(4);
    await checkPage(page, `not-sent-guests@${width}`);

    // The dashboard names them apart, and Invitations & replies offers no "Mark as shared".
    await page.goto(`/app/${wedding}/guests/overview`);
    await expect(page.getByText("Not sent yet").first()).toBeVisible();
    await checkPage(page, `not-sent-dashboard@${width}`);
    await page.goto(`/app/${wedding}/guests/invitations`);
    await expect(page.getByTestId("link-counts").first()).toContainText("3 not sent yet");
    await expect(page.getByRole("button", { name: /^Mark as shared/ })).toHaveCount(0);
    await checkPage(page, `not-sent-invitations@${width}`);
  }
});
