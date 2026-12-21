import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// RF-03A, RF-03B and RF-03C: the guest's reply flow, the dietary and access step, and the
// confirmation. Real local stack (see rsvp-stepper.spec.ts). Every name below is synthetic.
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

async function ok<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}
const q = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  withSuperuser(async (db) => (await db.query(sql, params)).rows as T[]);

type Seed = Awaited<ReturnType<typeof seed>>;

/**
 * The Examples (Ada, Bo) invited to a Ceremony and a Reception on one party link and one link each.
 * The couple are Cy and Di. The Reception starts at 18:00 at a booked venue; the Ceremony has no
 * time. `site` publishes a guest website under a fresh slug.
 */
async function seed(
  label: string,
  opts: { site?: boolean; meals?: boolean; ceremonyQuota?: number } = {},
) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: "Reply flow (example)" });
  await q("update public.weddings set partner_one_name='Cy', partner_two_name='Di' where id=$1", [
    wedding,
  ]);
  await ok(
    owner.client.rpc("commit_guest_import", {
      p_wedding: wedding,
      p_rows: [
        { name: "Ada Example", household: "The Examples" },
        { name: "Bo Example", household: "The Examples" },
      ],
      p_idempotency_key: `seed-${randomUUID()}`,
    }),
  );
  const { guests, household } = await withSuperuser(async (db) => ({
    guests: (
      await db.query("select id from public.guests where wedding_id=$1", [wedding])
    ).rows.map((r) => r.id as string),
    household: (await db.query("select id from public.households where wedding_id=$1", [wedding]))
      .rows[0].id as string,
  }));
  const venue = (await ok(
    owner.client.rpc("create_candidate", {
      p_wedding: wedding,
      p_kind: "venue",
      p_category: "venue",
      p_name: "Garden House",
    }),
  )) as string;
  await q("update public.candidates set street_address=$2, locality_name=$3 where id=$1", [
    venue,
    "12 Elm Street",
    "Bath",
  ]);
  const links: Record<string, { path: string; raw: string; hash: string; id: string }> = {};
  const invitationIds: string[] = [];
  for (const [name, quota, startTime] of [
    ["Ceremony", opts.ceremonyQuota ?? 0, undefined],
    ["Reception", 1, "18:00"],
  ] as const) {
    const eventId = (await ok(
      owner.client.rpc("create_event", {
        p_wedding: wedding,
        p_event: {
          name,
          kind: name.toLowerCase(),
          localDate: "2027-06-12",
          ...(startTime && { startTime }),
        },
      }),
    )) as string;
    if (name === "Reception") {
      await ok(
        owner.client.rpc("set_event_location", {
          p_wedding: wedding,
          p_event: eventId,
          p_expected_version: 0,
          p_candidate: venue,
          p_update_agenda: false,
        }),
      );
      await q("update public.candidates set stage='booked' where id=$1", [venue]);
    }
    if (opts.meals && name === "Reception") {
      await ok(
        owner.client.rpc("add_meal_option", {
          p_wedding: wedding,
          p_event_id: eventId,
          p_name: "Chicken",
        }),
      );
    }
    const raw = randomBytes(32).toString("base64url");
    const hash = createHash("sha256").update(raw).digest("hex");
    const rows = (await ok(
      owner.client.rpc("create_invitations", {
        p_wedding: wedding,
        p_event_id: eventId,
        p_groups: [{ guestIds: guests, householdId: household }],
        p_plus_one_quota: quota,
        p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        p_token_hashes: [hash],
        p_idempotency_key: `key-${randomUUID()}`,
      }),
    )) as { o_invitation_id: string }[];
    invitationIds.push(rows[0]!.o_invitation_id);
    links[name] = { path: `/rsvp/${raw}`, raw, hash, id: rows[0]!.o_invitation_id };
  }
  const partyRaw = randomBytes(32).toString("base64url");
  await ok(
    owner.client.rpc("create_party_link", {
      p_wedding: wedding,
      p_invitation_ids: invitationIds,
      p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      p_token_hash: createHash("sha256").update(partyRaw).digest("hex"),
      p_idempotency_key: `party-${randomUUID()}`,
    }),
  );
  let slug: string | null = null;
  if (opts.site) {
    slug = `reply-${randomUUID().slice(0, 8)}`;
    await q(
      "insert into public.wedding_sites (wedding_id, draft, slug, published, published_at) values ($1,'{}'::jsonb,$2,'{}'::jsonb,now())",
      [wedding, slug],
    );
  }
  return { owner, wedding, links, partyPath: `/rsvp/party/${partyRaw}`, partyRaw, slug, guests };
}

/** Answers every member of one single-event link through the database, as a guest would. */
async function answerAll(
  s: Seed,
  event: "Ceremony" | "Reception",
  status: "accepted" | "declined",
) {
  const link = s.links[event]!;
  const view = (await adminClient().rpc("rsvp_view", {
    p_token_hash: link.hash,
    p_client: `c-${randomUUID().slice(0, 12)}`,
  })) as { data: { version: number; members: { id: string }[] } };
  await ok(
    adminClient().rpc("rsvp_submit", {
      p_token_hash: link.hash,
      p_client: `c-${randomUUID().slice(0, 12)}`,
      p_expected_version: view.data.version,
      p_responses: view.data.members.map((m) => ({
        memberId: m.id,
        status,
        mealOptionId: null,
      })),
    }),
  );
}

async function signInViaUi(page: Page, user: { email: string }) {
  await page.goto("/sign-in");
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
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
  await page.screenshot({ path: `test-results/screenshots/${width}/${name}.png`, fullPage: true });
}

/** Presses the main button through every remaining step, up to Check and send. */
async function toReview(page: Page) {
  const next = page.getByRole("button", { name: /^Next/ });
  for (let i = 0; i < 8 && (await next.count()) > 0; i++) await next.click();
  await expect(page.getByRole("heading", { level: 2, name: "Check and send" })).toBeFocused();
}

const attending = (page: Page, person: string, scope: Page | Locator = page) =>
  scope.getByRole("group", { name: person }).getByLabel("Attending", { exact: true });

test.describe("RF-03A the reply flow", () => {
  test("the couple's names are the title, guests are welcomed by first name, steps are named, not numbered", async ({
    page,
  }) => {
    const s = await seed("flow-header");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(s.links["Reception"]!.path);

    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Cy & Di");
    await expect(page.getByText("Welcome, Ada and Bo")).toBeVisible();
    // The event, its day and time, and the place, under the names.
    const header = page.getByRole("banner").or(page.locator("header").first());
    await expect(header).toContainText("Reception");
    await expect(header).toContainText("Saturday, June 12, 2027 at 6:00 pm");
    await expect(header).toContainText("Garden House, 12 Elm Street, Bath");

    await expect(page.getByRole("heading", { level: 2 })).toHaveText("Your replies");
    await expect(page.getByText("Who's coming?")).toBeVisible();
    await expect(page.locator("#main")).not.toContainText(/Step \d/);
    // First step: no Back; the main button names what comes next once someone is coming.
    await expect(page.getByRole("button", { name: "Back" })).toHaveCount(0);
    await attending(page, "Ada Example").check();
    // Dietary questions are on for this event, so that is what comes next.
    await expect(page.getByRole("button", { name: "Next: Dietary and access" })).toBeVisible();
    await checkPage(page, "reply-first-step@390");
  });

  test("the header shrinks after the first step, and Back sits above a full-width main button", async ({
    page,
  }) => {
    const s = await seed("flow-compact");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(s.links["Reception"]!.path);
    const welcome = page.getByText("Welcome, Ada and Bo");
    await expect(welcome).toBeVisible();
    await attending(page, "Ada Example").check();
    await page.getByRole("button", { name: "Next: Dietary and access" }).click();

    await expect(page.getByRole("heading", { level: 2 })).toBeFocused();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Cy & Di");
    await expect(welcome).toHaveCount(0);
    await expect(page.locator("header").first()).not.toContainText("Garden House");

    const main = page.getByRole("button", { name: "Next: Your guest" });
    const back = page.getByRole("button", { name: "Back" });
    const mainBox = (await main.boundingBox())!;
    const backBox = (await back.boundingBox())!;
    expect(backBox.y + backBox.height).toBeLessThanOrEqual(mainBox.y + 1);
    // Full width of the column (the page has 16px padding on a phone).
    expect(mainBox.width).toBeGreaterThan(390 - 2 * 16 - 2);
    expect(mainBox.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByRole("button", { name: "Send my reply" })).toHaveCount(0);
    await checkPage(page, "reply-second-step@390");
  });

  test("on a small phone the main button stays on screen above the safe area", async ({ page }) => {
    const s = await seed("flow-sticky");
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(s.partyPath);
    // Two events of two people each is taller than the screen; the button still shows without scrolling.
    const next = page.getByRole("button", { name: /^Next/ });
    await expect(next).toBeInViewport({ ratio: 1 });
    const box = (await next.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(568);
    await page.mouse.wheel(0, 400);
    await expect(next).toBeInViewport({ ratio: 1 });
    await checkPage(page, "reply-party-320");
  });

  test("a household with an unanswered event opens on the question, with that event first; Review lists it first with Answer now", async ({
    page,
  }) => {
    const s = await seed("flow-landing");
    // The ceremony is already answered by everyone; the reception is not.
    await answerAll(s, "Ceremony", "accepted");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(s.partyPath);
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("Your replies");
    const events = page.locator("fieldset > legend").filter({ hasText: /^(Ceremony|Reception)/ });
    await expect(events.first()).toContainText("Reception");

    // Answer the reception for Ada only: Bo is still unanswered there.
    await attending(page, "Ada Example", page.getByRole("group", { name: /^Reception/ })).check();
    await toReview(page);
    const review = page.getByRole("heading", { level: 2, name: "Check and send" });
    await expect(review).toBeFocused();
    const sections = page.getByRole("region");
    await expect(sections.first()).toHaveAccessibleName("Reception");
    await page.getByRole("button", { name: /Answer now/ }).click();
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("Your replies");

    // Answered for everyone, the next visit opens straight on Review.
    await attending(page, "Bo Example", page.getByRole("group", { name: /^Reception/ })).check();
    await toReview(page);
    // The ceremony was answered before, so this is an update.
    await page.getByRole("button", { name: /^(Send|Update) my reply$/ }).click();
    await expect(page.getByRole("heading", { level: 2, name: /^We can't wait/ })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("Check and send");
  });

  test("a single link where one person has answered opens on the first question", async ({
    page,
  }) => {
    const s = await seed("flow-single-landing");
    const link = s.links["Reception"]!;
    const view = (await adminClient().rpc("rsvp_view", {
      p_token_hash: link.hash,
      p_client: `c-${randomUUID().slice(0, 12)}`,
    })) as { data: { version: number; members: { id: string; name: string }[] } };
    await ok(
      adminClient().rpc("rsvp_submit", {
        p_token_hash: link.hash,
        p_client: `c-${randomUUID().slice(0, 12)}`,
        p_expected_version: view.data.version,
        p_responses: [
          {
            memberId: view.data.members.find((m) => m.name === "Ada Example")!.id,
            status: "accepted",
            mealOptionId: null,
          },
        ],
      }),
    );
    await page.goto(link.path);
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("Your replies");
    // Ada's answer is kept; Bo's is the one still to give.
    await expect(attending(page, "Ada Example")).toBeChecked();
    await expect(attending(page, "Bo Example")).not.toBeChecked();
  });

  test("an expired or revoked link still shows the one generic message, with no header", async ({
    page,
  }) => {
    const s = await seed("flow-revoked");
    await q("update public.invitations set revoked_at=now() where id=$1", [
      s.links["Reception"]!.id,
    ]);
    await page.goto(s.links["Reception"]!.path);
    await expect(page.getByText(/This invitation link isn't working/)).toBeVisible();
    await expect(page.locator("#main")).not.toContainText("Cy & Di");
    await expect(page.locator("#main")).not.toContainText("Garden House");
  });
});

test.describe("RF-03B dietary and access", () => {
  async function toDetails(page: Page, s: Seed) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(s.links["Reception"]!.path);
    await attending(page, "Ada Example").check();
    await page.getByRole("button", { name: "Next: Dietary and access" }).click();
  }

  test("asks one question first, then chips and one plain field, and keeps the privacy line", async ({
    page,
  }) => {
    const s = await seed("needs-chips");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(s.links["Reception"]!.path);
    await attending(page, "Ada Example").check();
    await page.getByRole("button", { name: "Next: Dietary and access" }).click();
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("Dietary and access");
    await expect(page.getByText(/Only the couple can read this/)).toBeVisible();
    const question = page.getByRole("group", { name: "Any dietary or access needs?" });
    await expect(question.getByLabel("No")).toBeChecked();
    for (const chip of ["Vegetarian", "Nut allergy", "Wheelchair access"]) {
      await expect(page.getByLabel(chip, { exact: true })).toHaveCount(0);
    }

    await question.getByText("Yes", { exact: true }).click();
    const chips = [
      "Vegetarian",
      "Vegan",
      "Gluten-free",
      "Dairy-free",
      "Nut allergy",
      "Shellfish allergy",
      "Wheelchair access",
    ];
    const group = page.getByRole("group", { name: "Ada Example", exact: true });
    for (const chip of chips) await expect(group.getByLabel(chip, { exact: true })).toBeVisible();
    // Tap targets are comfortable.
    for (const chip of chips) {
      const box = (await group.getByText(chip, { exact: true }).boundingBox())!;
      expect(box.height, chip).toBeGreaterThanOrEqual(44);
    }
    // Two plain notes, kept apart: food and allergies, and everything else.
    await expect(page.getByRole("textbox")).toHaveCount(2);
    await expect(
      page.getByRole("textbox", { name: "Food and allergy notes for Ada Example" }),
    ).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Other notes for Ada Example" })).toBeVisible();
    await checkPage(page, "needs-chips@390");
  });

  test("chips and a note become the standard phrases; choosing No sends nothing", async ({
    page,
  }) => {
    const s = await seed("needs-send");
    await toDetails(page, s);
    const question = page.getByRole("group", { name: "Any dietary or access needs?" });
    await question.getByText("Yes", { exact: true }).click();
    const group = page.getByRole("group", { name: "Ada Example", exact: true });
    await group.getByText("Vegan", { exact: true }).click();
    await group.getByText("Shellfish allergy", { exact: true }).click();
    await group.getByText("Wheelchair access", { exact: true }).click();
    await page
      .getByRole("textbox", { name: "Food and allergy notes for Ada Example" })
      .fill("kiwi, and mango");
    await page
      .getByRole("textbox", { name: "Other notes for Ada Example" })
      .fill("a high chair, please");
    await toReview(page);
    await expect(
      page.getByText(
        "Food: Vegan, Shellfish allergy, kiwi, and mango · Access and notes: Wheelchair access, a high chair, please",
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "Send my reply" }).click();
    await expect(page.getByRole("heading", { level: 2, name: /^We can't wait/ })).toBeVisible();
    const rows = await q<{ dietary: string; accessibility: string }>(
      `select guest_dietary dietary, guest_accessibility accessibility from public.guest_private_details d
         join public.guests g on g.id = d.guest_id where g.wedding_id=$1 and g.full_name='Ada Example'`,
      [s.wedding],
    );
    expect(rows).toEqual([
      {
        dietary: "Vegan, Shellfish allergy, kiwi, and mango",
        accessibility: "Wheelchair access, a high chair, please",
      },
    ]);

    // A second guest ticks a chip, then changes their mind: choosing No clears it, nothing is sent.
    const t = await seed("needs-no");
    await toDetails(page, t);
    await page
      .getByRole("group", { name: "Any dietary or access needs?" })
      .getByText("Yes", { exact: true })
      .click();
    await page.getByText("Vegan", { exact: true }).click();
    await page
      .getByRole("group", { name: "Any dietary or access needs?" })
      .getByText("No", { exact: true })
      .click();
    await expect(page.getByLabel("Vegan", { exact: true })).toHaveCount(0);
    await toReview(page);
    await expect(page.getByText(/Food:/)).toHaveCount(0);
    await page.getByRole("button", { name: "Send my reply" }).click();
    await expect(page.getByRole("heading", { level: 2, name: /^We can't wait/ })).toBeVisible();
    expect(
      await q(
        `select 1 from public.guest_private_details d join public.guests g on g.id=d.guest_id
          where g.wedding_id=$1 and (d.guest_dietary is not null or d.guest_accessibility is not null)`,
        [t.wedding],
      ),
    ).toHaveLength(0);
  });

  test("two events that each allow a guest keep their own yes-or-no answers on one page", async ({
    page,
  }) => {
    const s = await seed("needs-two-events", { ceremonyQuota: 1 });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(s.partyPath);
    for (const event of [/^Ceremony/, /^Reception/]) {
      await attending(page, "Ada Example", page.getByRole("group", { name: event })).check();
    }
    // Dietary step: No. Then the guest step for both events.
    await page.getByRole("button", { name: "Next: Dietary and access" }).click();
    await page.getByRole("button", { name: /^Next/ }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Your guest" })).toBeFocused();
    for (const event of [/^Ceremony/, /^Reception/]) {
      const scope = page.getByRole("group", { name: event });
      await scope.getByLabel("Yes, I'm bringing a guest").check();
      await scope.getByLabel("Guest's full name").fill("Cy Example");
    }
    const asks = page.getByRole("group", { name: "Any dietary or access needs?" });
    await expect(asks).toHaveCount(2);
    await asks.nth(0).getByText("Yes", { exact: true }).click();
    await asks.nth(1).getByText("Yes", { exact: true }).click();
    // Answering the second did not undo the first.
    await expect(asks.nth(0).getByLabel("Yes")).toBeChecked();
    await expect(asks.nth(1).getByLabel("Yes")).toBeChecked();
    await expect(asks.nth(0).getByLabel("No")).not.toBeChecked();
  });

  test("the free text can never run past the stored limit", async ({ page }) => {
    const s = await seed("needs-limit");
    await toDetails(page, s);
    await page
      .getByRole("group", { name: "Any dietary or access needs?" })
      .getByText("Yes", { exact: true })
      .click();
    const group = page.getByRole("group", { name: "Ada Example", exact: true });
    await group.getByText("Vegetarian", { exact: true }).click();
    await group.getByText("Wheelchair access", { exact: true }).click();
    const food = page.getByRole("textbox", { name: "Food and allergy notes for Ada Example" });
    const other = page.getByRole("textbox", { name: "Other notes for Ada Example" });
    await food.fill("x".repeat(700));
    await other.fill("y".repeat(700));
    // Each note gets what its chip leaves of the 500: "Vegetarian, " and "Wheelchair access, ".
    expect((await food.inputValue()).length).toBe(500 - "Vegetarian, ".length);
    expect((await other.inputValue()).length).toBe(500 - "Wheelchair access, ".length);
    await toReview(page);
    await page.getByRole("button", { name: "Send my reply" }).click();
    await expect(page.getByRole("heading", { level: 2, name: /^We can't wait/ })).toBeVisible();
    const [row] = await q<{ n: number }>(
      `select char_length(guest_dietary) n from public.guest_private_details d
         join public.guests g on g.id=d.guest_id where g.wedding_id=$1 and g.full_name='Ada Example'`,
      [s.wedding],
    );
    expect(row!.n).toBe(500);
    const [access] = await q<{ n: number }>(
      `select char_length(guest_accessibility) n from public.guest_private_details d
         join public.guests g on g.id=d.guest_id where g.wedding_id=$1 and g.full_name='Ada Example'`,
      [s.wedding],
    );
    expect(access!.n).toBe(500);
  });
});

test.describe("RF-03C the confirmation", () => {
  test("a guest who is coming is told so, with each event's day, time and place and a way to find it", async ({
    page,
  }) => {
    const s = await seed("confirm-coming", { site: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(s.partyPath);
    for (const event of [/^Ceremony/, /^Reception/]) {
      const scope = page.getByRole("group", { name: event });
      await attending(page, "Ada Example", scope).check();
      await attending(page, "Bo Example", scope).check();
    }
    await toReview(page);
    await page.getByRole("button", { name: "Send my reply" }).click();

    await expect(page.getByRole("heading", { level: 2 })).toHaveText("We can't wait to see you");
    await expect(page.getByRole("heading", { level: 2 })).toBeFocused();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Cy & Di");
    await expect(page.getByText("Your reply is saved.")).toBeVisible();

    const reception = page.getByRole("listitem").filter({ hasText: "Garden House" });
    await expect(reception).toContainText("Reception");
    await expect(reception).toContainText("Saturday, June 12, 2027 at 6:00 pm");
    await expect(reception).toContainText("12 Elm Street, Bath");
    const maps = reception.getByRole("link", { name: /Open in Maps for Reception/ });
    const href = (await maps.getAttribute("href"))!;
    expect(href).toBe(
      "https://www.google.com/maps/search/?api=1&query=Garden%20House%2C%2012%20Elm%20Street%2C%20Bath",
    );
    expect(await maps.getAttribute("rel")).toContain("noreferrer");
    expect(await maps.getAttribute("target")).toBe("_blank");
    // Nothing about the guest or their link is in it.
    expect(href).not.toContain(s.partyRaw);
    expect(href).not.toMatch(/Ada|Bo|token/i);
    // The ceremony has no time or place set, so it shows its day only and no map link.
    const ceremony = page.getByRole("listitem").filter({ hasText: /^Ceremony/ });
    await expect(ceremony).toContainText("Saturday, June 12, 2027");
    await expect(ceremony).not.toContainText(/\d at \d/);
    await expect(ceremony.getByRole("link")).toHaveCount(0);

    // The way back: the published website, and Change my reply.
    await expect(page.getByRole("link", { name: "See our wedding website" })).toHaveAttribute(
      "href",
      `/w/${s.slug}`,
    );
    await expect(page.getByRole("button", { name: "Change my reply" })).toBeVisible();
    await checkPage(page, "confirmation-coming@390");
  });

  test("the calendar file has real times where set, an all-day entry where not, and no token or guest", async ({
    page,
  }) => {
    const s = await seed("confirm-ics");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(s.partyPath);
    for (const event of [/^Ceremony/, /^Reception/]) {
      await attending(page, "Ada Example", page.getByRole("group", { name: event })).check();
    }
    await toReview(page);
    await page.getByRole("button", { name: "Send my reply" }).click();
    await expect(page.getByRole("heading", { level: 2, name: /^We can't wait/ })).toBeVisible();
    await expect(
      page.getByText("Adds 2 events. 1 with a start time, the rest as all-day events."),
    ).toBeVisible();

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Add to calendar" }).click();
    const file = await readFile((await (await download).path())!, "utf8");
    // 18:00 on 12 June 2027 on the wedding's clock (America/Chicago, daylight time, UTC-5).
    expect(file).toContain("DTSTART:20270612T230000Z");
    expect(file).toContain("LOCATION:Garden House\\, 12 Elm Street\\, Bath");
    expect(file).toContain("DTSTART;VALUE=DATE:20270612");
    expect(file).toContain("SUMMARY:Reception");
    for (const secret of [s.partyRaw, s.links["Reception"]!.raw, "Ada", "Bo Example", "token"]) {
      expect(file, secret).not.toContain(secret);
    }
  });

  test("a guest who declines gets a kind message, and no event details or map", async ({
    page,
  }) => {
    const s = await seed("confirm-declined", { site: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(s.links["Reception"]!.path);
    await page.getByRole("group", { name: "Ada Example" }).getByLabel("Not attending").check();
    await page.getByRole("group", { name: "Bo Example" }).getByLabel("Not attending").check();
    await page.getByRole("button", { name: /^Next/ }).click();
    await page.getByRole("button", { name: "Send my reply" }).click();

    await expect(page.getByRole("heading", { level: 2 })).toHaveText(
      "Thank you for letting us know",
    );
    await expect(page.getByText(/We're sorry you can't be there/)).toBeVisible();
    await expect(page.getByText("We can't wait to see you")).toHaveCount(0);
    await expect(page.getByText("Garden House")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Open in Maps/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add to calendar" })).toHaveCount(0);
    // They can still change their mind and reach the website.
    await expect(page.getByRole("button", { name: "Change my reply" })).toBeVisible();
    await expect(page.getByRole("link", { name: "See our wedding website" })).toBeVisible();
    await checkPage(page, "confirmation-declined@390");
  });

  test("a mixed reply is warm for the event they are coming to and kind for the one they miss; no site, no link", async ({
    page,
  }) => {
    const s = await seed("confirm-mixed");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(s.partyPath);
    const ceremony = page.getByRole("group", { name: /^Ceremony/ });
    const reception = page.getByRole("group", { name: /^Reception/ });
    for (const name of ["Ada Example", "Bo Example"]) {
      await attending(page, name, ceremony).check();
      await reception.getByRole("group", { name }).getByLabel("Not attending").check();
    }
    await toReview(page);
    await page.getByRole("button", { name: "Send my reply" }).click();
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("We can't wait to see you");
    await expect(page.getByText("We'll miss you at Reception.")).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: /^Ceremony/ })).toBeVisible();
    await expect(page.getByText("Garden House")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "See our wedding website" })).toHaveCount(0);
  });

  test("320px: the confirmation reflows and passes axe", async ({ page }) => {
    const s = await seed("confirm-320");
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(s.links["Reception"]!.path);
    await attending(page, "Ada Example").check();
    await toReview(page);
    await page.getByRole("button", { name: "Send my reply" }).click();
    await expect(page.getByRole("heading", { level: 2, name: /^We can't wait/ })).toBeVisible();
    await checkPage(page, "confirmation@320");
  });
});

test.describe("the title on guest pages", () => {
  test("starts as the couple's names, then stands on its own; clearing it follows the names again", async ({
    page,
    browser,
  }) => {
    const s = await seed("title-field");
    await page.setViewportSize({ width: 390, height: 844 });
    await signInViaUi(page, s.owner);
    await page.goto(`/app/${s.wedding}/website`);
    await page
      .getByRole("navigation", { name: "Website sections" })
      .getByRole("button", { name: "Appearance" })
      .click();
    const card = page.getByRole("region", { name: "Appearance for guests" });
    const field = card.getByLabel("Guest page title");
    // Pre-filled with the couple's names although nothing was ever saved.
    await expect(field).toHaveValue("Cy & Di");
    await checkPage(page, "guest-title@390");

    await field.fill("Cy and Di's wedding weekend");
    await card.getByRole("button", { name: "Save title" }).click();
    await expect(
      card.getByText('Saved. Guest pages are titled "Cy and Di\'s wedding weekend".'),
    ).toBeVisible();

    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const guest = await ctx.newPage();
    await guest.goto(s.links["Reception"]!.path);
    await expect(guest.getByRole("heading", { level: 1 })).toHaveText(
      "Cy and Di's wedding weekend",
    );

    // Its own field: a partner's name changing elsewhere does not move it.
    await q("update public.weddings set partner_two_name='Dee' where id=$1", [s.wedding]);
    await guest.reload();
    await expect(guest.getByRole("heading", { level: 1 })).toHaveText(
      "Cy and Di's wedding weekend",
    );

    // Cleared, it follows the names again.
    await page.reload();
    await page
      .getByRole("navigation", { name: "Website sections" })
      .getByRole("button", { name: "Appearance" })
      .click();
    await expect(card.getByLabel("Guest page title")).toHaveValue("Cy and Di's wedding weekend");
    await card.getByLabel("Guest page title").fill("");
    await card.getByRole("button", { name: "Save title" }).click();
    await expect(card.getByText("Saved. Guest pages use your names again.")).toBeVisible();
    await guest.reload();
    await expect(guest.getByRole("heading", { level: 1 })).toHaveText("Cy & Dee");
    // The party link and the confirmation carry the same title.
    await guest.goto(s.partyPath);
    await expect(guest.getByRole("heading", { level: 1 })).toHaveText("Cy & Dee");
    await ctx.close();
  });

  test("a guest page's event shows its place for a venue that is not booked yet", async ({
    page,
  }) => {
    const s = await seed("place-unbooked");
    await q("update public.candidates set stage='considering' where wedding_id=$1", [s.wedding]);
    await page.goto(s.links["Reception"]!.path);
    await expect(page.locator("header").first()).toContainText("Garden House, 12 Elm Street, Bath");
    // A venue the couple has since cancelled is not shown.
    await q("update public.candidates set stage='cancelled' where wedding_id=$1", [s.wedding]);
    await page.reload();
    await expect(page.locator("header").first()).not.toContainText("Garden House");
  });
});
