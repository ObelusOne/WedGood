import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// INV-4 (ADR-078): share prepared invitations by hand, against the real local stack. Each link is
// made only when the couple chooses, shown once, and the invitation is marked shared by them.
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

/** Prepares a Ceremony invitation for everyone, with no link yet. Cy has an email address. */
async function prepared(label: string) {
  const s = await seed(label);
  await withSuperuser((db) =>
    db.query(
      "update public.guests set email = 'cy.sample@example.test' where wedding_id = $1 and full_name = 'Cy Sample'",
      [s.wedding],
    ),
  );
  const plan = (await ok(
    s.owner.client.rpc("preview_bulk_links", { p_wedding: s.wedding, p_event_ids: [s.ceremony] }),
  )) as { o_key: string }[];
  await ok(
    s.owner.client.rpc("prepare_invitations", {
      p_wedding: s.wedding,
      p_event_ids: [s.ceremony],
      p_keys: plan.map((r) => r.o_key),
      p_plus_one_quota: 0,
      p_expires_at: new Date(Date.now() + 60 * 86_400_000).toISOString(),
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
  return s;
}

const links = (wedding: string) =>
  withSuperuser(
    async (db) =>
      (
        await db.query<{ label: string; linked: boolean; delivery_status: string }>(
          `select label, token_hash is not null as linked, delivery_status
             from public.invitations where wedding_id = $1 order by label`,
          [wedding],
        )
      ).rows,
  );

test("the couple makes links for prepared invitations by hand, sees them once, and they work", async ({
  page,
}) => {
  const { owner, wedding } = await prepared("share-hand");
  await signInViaUi(page, owner);

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${wedding}/guests/invitations`);
    await page.getByRole("link", { name: "Share by hand" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/${wedding}/guests/invitations/share$`));
    await expect(page.getByRole("heading", { name: "Share by hand", level: 1 })).toBeVisible();
    // People without an email address come first and are ticked; Cy, who has one, is not.
    const noEmail = page.getByRole("group", { name: /No email address/ });
    const withEmail = page.getByRole("group", { name: /Have an email address/ });
    await expect(noEmail.getByTestId("share-row")).toHaveCount(2);
    await expect(noEmail.getByRole("checkbox", { name: /Dee Alone/ })).toBeChecked();
    await expect(noEmail.getByRole("checkbox", { name: /The Examples/ })).toBeChecked();
    await expect(withEmail.getByRole("checkbox", { name: /The Samples/ })).not.toBeChecked();
    await expect(page.getByTestId("share-preview")).toContainText(
      "2 links will be made, for 3 guests.",
    );
    await checkPage(page, `share-by-hand@${width}`);
  }

  // Keyboard: Space unticks and ticks a row, and the preview follows.
  const dee = page.getByRole("checkbox", { name: /Dee Alone/ });
  await dee.focus();
  await page.keyboard.press("Space");
  await expect(dee).not.toBeChecked();
  await expect(page.getByTestId("share-preview")).toContainText(
    "1 link will be made, for 2 guests.",
  );
  await page.keyboard.press("Space");
  await expect(dee).toBeChecked();

  // Nothing exists until the couple makes the links.
  expect((await links(wedding)).every((l) => !l.linked)).toBe(true);
  await page.getByRole("button", { name: "Make 2 links · 3 guests" }).click();
  const result = page.getByTestId("link-results");
  await expect(result.getByRole("status").first()).toHaveText(
    "Made 2 links, marked Shared by you.",
  );
  await expect(result.getByText("Keep these links private")).toBeVisible();
  await expect(result).toContainText("1 invitation was not ticked");
  await expect(result.getByRole("button", { name: /^Copy link for/ })).toHaveCount(2);
  expect(await links(wedding)).toEqual([
    { label: "Dee Alone", linked: true, delivery_status: "shared_manually" },
    { label: "The Examples", linked: true, delivery_status: "shared_manually" },
    { label: "The Samples", linked: false, delivery_status: "not_sent" },
  ]);

  // The spreadsheet carries a row per guest with their link, and that link opens their reply page.
  const download = page.waitForEvent("download");
  await result.getByRole("button", { name: "Download spreadsheet (CSV)" }).click();
  const csv = await readFile((await (await download).path())!, "utf8");
  expect(csv.split(/\r?\n/)[0]).toBe("Guest,Household,Events,Link");
  expect(csv).toContain("Ada Example,The Examples,Ceremony,");
  const url = /Dee Alone,,Ceremony,(\S+)/.exec(csv)?.[1];
  expect(url).toMatch(/\/rsvp\//);

  await result.getByRole("button", { name: "QR codes to print" }).click();
  await expect(page.getByTestId("qr-card")).toHaveCount(2);
  await checkPage(page, "share-by-hand-result@1280");

  // Invitations & replies: shared by you now, one still not sent yet.
  await result.getByRole("link", { name: "Back to invitations and replies" }).click();
  await expect(page.getByTestId("link-counts").first()).toContainText("1 not sent yet");
  // Coming back lists only what is still waiting for a link.
  await page.getByRole("link", { name: "Share by hand" }).click();
  await expect(page.getByTestId("share-row")).toHaveCount(1);
  await expect(page.getByRole("group", { name: /Have an email address/ })).toContainText(
    "The Samples",
  );

  await page.goto(new URL(url!).pathname);
  await expect(page.getByText("Dee Alone").first()).toBeVisible();
});

test("a list that changed meanwhile makes nothing, and a viewer or an empty list has no way in", async ({
  page,
}) => {
  const { owner, wedding } = await prepared("share-stale");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests/invitations/share`);
  await expect(page.getByTestId("share-row")).toHaveCount(3);
  // Someone else makes Dee's link meanwhile.
  await withSuperuser((db) =>
    db.query(
      `update public.invitations set token_hash = md5(random()::text) || md5(random()::text), version = version + 1
        where wedding_id = $1 and label = 'Dee Alone'`,
      [wedding],
    ),
  );
  await page.getByRole("button", { name: /^Make 2 links/ }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText(
    "Some of these invitations changed since you opened this page. Nothing was made.",
  );
  expect((await links(wedding)).filter((l) => l.linked).map((l) => l.label)).toEqual(["Dee Alone"]);

  // With nothing prepared the page says how to get there.
  const empty = await seed("share-empty");
  await page.context().clearCookies();
  await signInViaUi(page, empty.owner);
  await page.goto(`/app/${empty.wedding}/guests/invitations/share`);
  await expect(page.getByText("No invitations are waiting to be shared.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Prepare invitations" }).last()).toBeVisible();

  // A member without the guests grant sees why, and no list.
  const viewer = await appUser("share-viewer");
  await withSuperuser((db) =>
    db.query(
      `insert into public.memberships (wedding_id, user_id, role, permissions)
       values ($1, $2, 'viewer', '{}')`,
      [wedding, viewer.id],
    ),
  );
  await page.context().clearCookies();
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/guests/invitations/share`);
  await expect(
    page.getByText(/sharing them is limited to the people who manage the guest list/),
  ).toBeVisible();
  await expect(page.getByTestId("share-row")).toHaveCount(0);
});
