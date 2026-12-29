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

// INV-3 (ADR-078): send prepared invitations by email, against the real local stack with the
// labelled local sink (it reaches no one). Review the recipients and the email, approve once.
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

/** A Ceremony invitation prepared for everyone. Ada, Bo and Cy have addresses; Dee has none. */
async function prepared(label: string) {
  const s = await seed(label);
  await withSuperuser((db) =>
    db.query(
      `update public.guests set email = case full_name
          when 'Ada Example' then 'ada@example.test' when 'Bo Example' then 'bo@example.test'
          when 'Cy Sample' then 'cy@example.test' end
        where wedding_id = $1 and full_name <> 'Dee Alone'`,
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

const outbox = (wedding: string) =>
  withSuperuser(
    async (db) =>
      (
        await db.query<{ email: string; status: string; placeholder: boolean; links: number }>(
          `select m.recipient_email as email, m.status,
                  position('[Your reply link]' in m.body) > 0 as placeholder,
                  (select count(*)::int from public.reminder_links r where r.message_id = m.id) as links
             from public.guest_messages m
            where m.wedding_id = $1 and m.kind = 'invitation' order by m.recipient_email`,
          [wedding],
        )
      ).rows,
  );

async function member(wedding: string, role: string, permissions: string) {
  const user = await appUser(`send-${role}`);
  await withSuperuser((db) =>
    db.query(
      `insert into public.memberships (wedding_id, user_id, role, permissions)
       values ($1, $2, $3, $4::jsonb)`,
      [wedding, user.id, role, permissions],
    ),
  );
  return user;
}

test("the owner reviews who gets an email and the email, sends once, and a changed address is left out", async ({
  page,
}) => {
  const { owner, wedding } = await prepared("send-owner");
  await signInViaUi(page, owner);

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${wedding}/guests/invitations`);
    await page.getByRole("link", { name: "Send invitations", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/app/${wedding}/guests/invitations/send$`));
    await expect(page.getByRole("heading", { name: "Send invitations", level: 1 })).toBeVisible();
    const rows = page.getByTestId("send-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: "The Examples" })).toContainText(
      "To: Ada Example (ada@example.test), Bo Example (bo@example.test)",
    );
    await expect(page.getByTestId("no-email-row")).toHaveText(/Dee Alone/);
    const preview = page.getByTestId("email-preview");
    await expect(preview).toContainText("You're invited: Ceremony");
    await expect(preview).toContainText("[A link just for them is added when you send]");
    await expect(preview).not.toContainText("/rsvp/");
    await expect(page.getByTestId("send-summary")).toContainText(
      "2 invitations will be sent, as 3 emails.",
    );
    await expect(page.getByTestId("send-summary")).toContainText(
      "captured by the local test sink and not delivered to anyone",
    );
    await checkPage(page, `send-invitations@${width}`);
  }

  // Keyboard: Space unticks and ticks, and the summary follows; the preview can show another.
  const samples = page.getByRole("checkbox", { name: /The Samples/ });
  await samples.focus();
  await page.keyboard.press("Space");
  await expect(samples).not.toBeChecked();
  await expect(page.getByTestId("send-summary")).toContainText(
    "1 invitation will be sent, as 2 emails.",
  );
  await page.keyboard.press("Space");
  await expect(samples).toBeChecked();
  await page.getByLabel("Preview the email for").selectOption({ label: "The Samples" });
  await expect(page.getByTestId("email-preview")).toContainText("cy@example.test");

  // Cy's address changes after the review: Cy is left out, named, and never sent the old address.
  await withSuperuser((db) =>
    db.query(
      "update public.guests set email = 'cy.new@example.test' where wedding_id = $1 and full_name = 'Cy Sample'",
      [wedding],
    ),
  );
  expect(await outbox(wedding)).toEqual([]);
  await page.getByRole("button", { name: "Send 2 invitations · 3 emails" }).click();
  const results = page.getByTestId("send-results");
  await expect(results.getByRole("status")).toHaveText(
    "2 emails captured by the local test sink. They were not delivered to anyone.",
  );
  await expect(results.getByRole("heading", { name: "Captured, not delivered" })).toBeVisible();
  await expect(results.getByRole("heading", { name: "Not sent" })).toBeVisible();
  await expect(results).toContainText("It changed since you reviewed it");
  // Stored with the link's place only; each email has a link of its own, kept as a digest.
  expect(await outbox(wedding)).toEqual([
    { email: "ada@example.test", status: "sent", placeholder: true, links: 1 },
    { email: "bo@example.test", status: "sent", placeholder: true, links: 1 },
  ]);
  await checkPage(page, "send-invitations-result@1280");

  // Reviewing what's left offers Cy at the new address; sending it goes through.
  await results.getByRole("button", { name: "Review the rest again" }).click();
  await expect(page.getByTestId("send-row")).toHaveCount(1);
  await expect(page.getByTestId("send-row")).toContainText("cy.new@example.test");
  await page.getByRole("button", { name: "Send 1 invitation · 1 email" }).click();
  await expect(page.getByTestId("send-results").getByRole("status")).toHaveText(
    "1 email captured by the local test sink. It was not delivered to anyone.",
  );

  // Invitations & replies: emailed, and only Dee is still not sent yet.
  await page.getByRole("link", { name: "Back to invitations and replies" }).click();
  await expect(page.getByTestId("link-counts").first()).toContainText("1 not sent yet");
  await expect(page.getByText(/^Emailed /).first()).toBeVisible();
});

test("the partner can send; a planner can review but not send; a viewer has no way in", async ({
  page,
}) => {
  const { wedding } = await prepared("send-roles");
  const planner = await member(wedding, "editor", '{"guests": true}');
  await signInViaUi(page, planner);
  await page.goto(`/app/${wedding}/guests/invitations/send`);
  await expect(page.getByTestId("send-row")).toHaveCount(2);
  await expect(page.getByTestId("send-blocked")).toHaveText(
    "Only the owner or partner can send invitations. They can review this list and send it.",
  );
  await expect(page.getByRole("button", { name: /^Send / })).toHaveCount(0);

  const partner = await member(wedding, "partner", "{}");
  await page.context().clearCookies();
  await signInViaUi(page, partner);
  await page.goto(`/app/${wedding}/guests/invitations/send`);
  await page.getByRole("button", { name: "Send 2 invitations · 3 emails" }).click();
  await expect(page.getByTestId("send-results").getByRole("status")).toContainText(
    "3 emails captured by the local test sink.",
  );
  expect((await outbox(wedding)).map((m) => m.status)).toEqual(["sent", "sent", "sent"]);

  const viewer = await member(wedding, "viewer", "{}");
  await page.context().clearCookies();
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/guests/invitations/send`);
  await expect(
    page.getByText(/sending them is limited to the people who manage the guest list/),
  ).toBeVisible();
  await expect(page.getByTestId("send-row")).toHaveCount(0);
});
