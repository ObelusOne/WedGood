import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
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
  for (const [name, date] of [
    ["Ceremony", "2027-06-12"],
    ["Reception", "2027-06-12"],
  ] as const) {
    await ok(
      owner.client.rpc("create_event", {
        p_wedding: wedding,
        p_event: { name, kind: name.toLowerCase(), localDate: date },
      }),
    );
  }
  return { owner, wedding };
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
  await page.getByRole("link", { name: "Create links for everyone" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${wedding}/guests/invitations/bulk$`));
  await expect(page.getByRole("heading", { name: "Choose events and dates" })).toBeVisible();
  await page.getByRole("button", { name: "Next: Check who gets a link" }).click();
  await expect(page.getByRole("heading", { name: "Check who gets a link" })).toBeVisible();
};

const count = (wedding: string, table: "invitations" | "invitation_parties") =>
  withSuperuser(async (db) =>
    Number(
      (await db.query(`select count(*) n from public.${table} where wedding_id=$1`, [wedding]))
        .rows[0].n,
    ),
  );

test("the couple ticks who gets a link, gets them once, and can come back for the rest", async ({
  page,
  browser,
}) => {
  const { owner, wedding } = await seed("bulk-flow", ["=SUM(1+1) Formula"]);
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests/invitations/bulk`);

  // Step one: both events start ticked; nothing is created or previewed yet.
  await expect(page.getByRole("checkbox", { name: /Ceremony/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Reception/ })).toBeChecked();
  expect(await count(wedding, "invitations")).toBe(0);
  await page.getByRole("button", { name: "Next: Check who gets a link" }).click();

  // Step two: everyone who can get a link is ticked and the button says what it will make.
  const summary = page.getByText(/can get one link that covers all 2 events/);
  await expect(summary).toContainText("4 households and guests can get one link");
  await expect(summary).toContainText("(5 people)");
  await expect(page.getByText("4 of 4 ticked")).toBeVisible();
  const create = page.getByRole("button", { name: /^Create links for/ });
  await expect(create).toHaveText("Create links for 4 households and guests (5 people)");

  // Unticking a household takes it out of the count, and out of the call.
  await page.getByRole("checkbox", { name: /The Samples/ }).uncheck();
  await expect(page.getByText("3 of 4 ticked")).toBeVisible();
  await expect(create).toHaveText("Create links for 3 households and guests (4 people)");
  await create.click();
  await expect(
    page.getByText(/Created links for 3 households and guests\. Nothing has been sent\./),
  ).toBeVisible();
  await expect(
    page.getByText(/1 household or guest was not ticked and still has no link/),
  ).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Anyone who has a link");
  await expect(page.getByRole("button", { name: /Copy link for The Examples/ })).toBeVisible();
  await expect(page.getByText("The Samples")).toHaveCount(0);

  // The file is made from the same list: a row per guest, formulas neutralized, links not stored.
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download spreadsheet (CSV)" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("invitation-links.csv");
  const csv = await readFile((await download.path())!, "utf8");
  const lines = csv.trim().split("\r\n");
  expect(lines[0]).toBe("Guest,Household,Events,Link");
  expect(lines).toHaveLength(1 + 4);
  expect(lines.some((l) => l.startsWith("Cy Sample,"))).toBe(false);
  const ada = lines.find((l) => l.startsWith("Ada Example,"))!;
  expect(ada).toMatch(
    /^Ada Example,The Examples,Ceremony; Reception,http:\/\/localhost:3200\/rsvp\/party\/[A-Za-z0-9_-]{43}$/,
  );
  const bo = lines.find((l) => l.startsWith("Bo Example,"))!;
  expect(bo.split(",").at(-1)).toBe(ada.split(",").at(-1));
  expect(lines.find((l) => l.includes("Formula"))).toMatch(/^'=SUM\(1\+1\) Formula,,/);
  const partyPath = new URL(ada.split(",").at(-1)!).pathname;

  // Nothing but hashes is stored, and only the ticked households have invitations.
  const raw = partyPath.split("/").at(-1)!;
  const stored = await withSuperuser(async (db) => ({
    raw: (
      await db.query(
        `select 1 from public.invitation_parties where token_hash = $1 or label = $1
         union all select 1 from public.invitations where token_hash = $1 or label = $1`,
        [raw],
      )
    ).rows.length,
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
  expect(stored).toEqual({ raw: 0, samples: 0 });
  expect(await count(wedding, "invitations")).toBe(6);
  expect(await count(wedding, "invitation_parties")).toBe(3);

  // The link opens the household's page for both events.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const guest = await ctx.newPage();
  await guest.goto(partyPath);
  await expect(guest.getByText("Welcome, Ada and Bo")).toBeVisible();
  await ctx.close();

  // Leaving forgets the links. Coming back, only the household left unticked can get one.
  await page.getByRole("link", { name: "Back to events and invitations" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${wedding}/guests/invitations$`));
  await openCheck(page, wedding);
  await expect(page.getByText(/1 household or guest can get one link/)).toBeVisible();
  await expect(page.getByText(/3 households and guests already have a link/)).toBeVisible();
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
  const create = page.getByRole("button", { name: /^Create links for/ });
  await expect(create).toHaveText("Create links for 2 households and guests (3 people)");
  await dee.check();
  await expect(create).toHaveText("Create links for 3 households and guests (4 people)");
  await dee.uncheck();
  await page.getByRole("button", { name: "Tick all", exact: true }).click();
  await expect(page.getByText("3 of 3 ticked")).toBeVisible();
  await page.getByRole("button", { name: "Untick all", exact: true }).click();
  await expect(page.getByText("0 of 3 ticked")).toBeVisible();
  await expect(page.getByRole("button", { name: "Tick someone to create links" })).toBeDisabled();
  expect(await count(wedding, "invitations")).toBe(0);
});

test("a household that already has a link is left alone, listed under its own filter", async ({
  page,
}) => {
  const { owner, wedding } = await seed("bulk-existing");
  const { event, household, guests } = await withSuperuser(async (db) => ({
    event: (
      await db.query("select id from public.events where wedding_id=$1 and name='Ceremony'", [
        wedding,
      ])
    ).rows[0].id as string,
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
  const hash = createHash("sha256").update(randomUUID()).digest("hex");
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
  await signInViaUi(page, owner);
  await openCheck(page, wedding);
  await expect(page.getByText(/2 households and guests can get one link/)).toBeVisible();
  await expect(
    page.getByText(
      "1 household or guest already has a link. It is left alone. To replace a link, use New link on its row.",
    ),
  ).toBeVisible();

  // The filter lists who is left out and why, with nothing to tick.
  await page.getByRole("button", { name: /Already has a link/ }).click();
  await expect(page.getByText("The Samples")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /The Samples/ })).toHaveCount(0);
  await page.getByRole("button", { name: /Can get a link/ }).click();
  await expect(page.getByRole("checkbox", { name: /The Samples/ })).toHaveCount(0);

  await page.getByRole("button", { name: /^Create links for/ }).click();
  await expect(page.getByText(/Created links for 2 households and guests/)).toBeVisible();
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
  expect(kept).toEqual([{ token_hash: hash, revoked_at: null }]);
});

test("a refused first step says why and keeps what was typed", async ({ page }) => {
  const { owner, wedding } = await seed("bulk-validate");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests/invitations/bulk`);
  await page.getByLabel("Plus-ones allowed").selectOption("2");
  await page.getByLabel(/^Reply by/).fill("2027-04-01");
  await page.getByLabel(/^Links work until/).fill("");
  await page.getByRole("button", { name: "Next: Check who gets a link" }).click();
  await expect(page.getByText("Choose when the links stop working.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose events and dates" })).toBeVisible();
  await expect(page.getByLabel("Plus-ones allowed")).toHaveValue("2");
  await expect(page.getByLabel(/^Reply by/)).toHaveValue("2027-04-01");
  await page.getByRole("checkbox", { name: /Ceremony/ }).uncheck();
  await page.getByRole("checkbox", { name: /Reception/ }).uncheck();
  await page.getByLabel(/^Links work until/).fill("2027-05-01");
  await page.getByRole("button", { name: "Next: Check who gets a link" }).click();
  await expect(page.getByText("Choose at least one event.")).toBeVisible();
  expect(await count(wedding, "invitations")).toBe(0);
});

test("a viewer has no way to create links", async ({ page }) => {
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
  await expect(page.getByRole("link", { name: "Create links for everyone" })).toHaveCount(0);
  await page.goto(`/app/${wedding}/guests/invitations/bulk`);
  await expect(page.getByText(/limited to the workspace owner and partner/)).toBeVisible();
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
    const next = page.getByRole("button", { name: "Next: Check who gets a link" });
    expect((await next.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await next.click();
    await expect(page.getByText("3 of 3 ticked")).toBeVisible();
    await checkPage(page, `bulk-links-check@${width}`);
    // Each row's tick is a comfortable target.
    const tick = page.getByRole("checkbox", { name: /The Examples/ });
    expect(
      (await tick.locator("xpath=ancestor::label").boundingBox())?.height,
    ).toBeGreaterThanOrEqual(44);
    const create = page.getByRole("button", { name: /^Create links for/ });
    expect((await create.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await create.click();
    await expect(page.getByText(/Created links for/)).toBeVisible();
    await checkPage(page, `bulk-links-result@${width}`);
  });
}

test("the QR sheet has a card per household with its code and link, a paper choice, and prints alone", async ({
  page,
}) => {
  const { owner, wedding } = await seed("bulk-qr");
  await signInViaUi(page, owner);
  await openCheck(page, wedding);
  await page.getByRole("button", { name: /^Create links for/ }).click();
  await expect(page.getByText(/Created links for 3 households and guests/)).toBeVisible();

  // The encoder is not loaded until asked for.
  await expect(page.getByRole("heading", { name: "QR codes to print" })).toHaveCount(0);
  await page.getByRole("button", { name: "QR codes to print" }).click();
  await expect(page.getByRole("heading", { name: "QR codes to print" })).toBeVisible();
  const cards = page.getByTestId("qr-card");
  await expect(cards).toHaveCount(3);
  await expect(page.getByLabel("Paper size")).toHaveValue("a4");
  const pageRule = () =>
    page.evaluate(
      () =>
        [...document.querySelectorAll("style")]
          .map((el) => el.textContent ?? "")
          .find((t) => t.includes("@page")) ?? "",
    );
  await expect.poll(pageRule).toMatch(/size: A4/);
  await page.getByLabel("Paper size").selectOption("letter");
  await expect.poll(pageRule).toMatch(/size: letter/);

  // Each card's code is a real SVG drawing and its link is printed under it. (Whether the codes
  // scan was checked with a separate decoder; Chromium here has no barcode reader.)
  for (const card of await cards.all()) {
    await expect(card.getByRole("img", { name: /^QR code to reply for / })).toBeVisible();
    await expect(card.locator("svg path")).toHaveAttribute("d", /^M4 4h1v1h-1z/);
    await expect(card.locator(".font-mono")).toHaveText(
      /^http:\/\/localhost:3200\/rsvp\/party\/[A-Za-z0-9_-]{43}$/,
    );
  }
  await mkdir("test-results/qr", { recursive: true });
  for (const [i, card] of (await cards.all()).entries()) {
    await card.locator("svg").screenshot({ path: `test-results/qr/card-${i}.png` });
    await writeFile(
      `test-results/qr/card-${i}.txt`,
      (await card.locator(".font-mono").textContent()) ?? "",
    );
  }

  await checkPage(page, "bulk-links-qr@1280");

  // Printed, only the cards remain: no links list, buttons or page heading.
  await page.emulateMedia({ media: "print" });
  await expect(cards.first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Print QR codes" })).toBeHidden();
  await expect(page.getByRole("button", { name: /Copy link for/ }).first()).toBeHidden();
  await expect(page.getByRole("heading", { name: "Create links for everyone" })).toBeHidden();
  await page.screenshot({
    path: "test-results/screenshots/print/bulk-links-qr.png",
    fullPage: true,
  });
});
