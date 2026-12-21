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

// RD-05D: an accountless reply keeps the guest's answers through refusals and dropped sends.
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

async function seed(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: "Reply check (example)" });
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
  const single: Record<string, string> = {};
  const events: Record<string, string> = {};
  for (const [name, date, quota] of [
    ["Rehearsal dinner", "2027-06-11", 0],
    ["Reception", "2027-06-12", 1],
  ] as const) {
    const eventId = (await ok(
      owner.client.rpc("create_event", {
        p_wedding: wedding,
        p_event: { name, kind: name === "Reception" ? "reception" : "rehearsal", localDate: date },
      }),
    )) as string;
    events[name] = eventId;
    if (name === "Reception") {
      for (const meal of ["Chicken", "Vegetarian plate"]) {
        await ok(
          owner.client.rpc("add_meal_option", {
            p_wedding: wedding,
            p_event_id: eventId,
            p_name: meal,
          }),
        );
      }
    }
    const raw = randomBytes(32).toString("base64url");
    await ok(
      owner.client.rpc("create_invitations", {
        p_wedding: wedding,
        p_event_id: eventId,
        p_groups: [{ guestIds: guests, householdId: household }],
        p_plus_one_quota: quota,
        p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        p_token_hashes: [createHash("sha256").update(raw).digest("hex")],
        p_idempotency_key: `key-${randomUUID()}`,
      }),
    );
    single[name] = `/rsvp/${raw}`;
  }
  const ids = await withSuperuser(async (db) =>
    (await db.query("select id from public.invitations where wedding_id=$1", [wedding])).rows.map(
      (r) => r.id as string,
    ),
  );
  const raw = randomBytes(32).toString("base64url");
  await ok(
    owner.client.rpc("create_party_link", {
      p_wedding: wedding,
      p_invitation_ids: ids,
      p_expires_at: new Date(Date.now() + 20 * 86_400_000).toISOString(),
      p_token_hash: createHash("sha256").update(raw).digest("hex"),
      p_idempotency_key: `party-${randomUUID()}`,
    }),
  );
  return { owner, wedding, events, single, party: `/rsvp/party/${raw}` };
}

async function publishQuestion(owner: TestUser, wedding: string, eventId: string, label: string) {
  const current = await withSuperuser(
    async (db) =>
      (
        await db.query(
          "select coalesce(max(version),0)::int v from public.rsvp_forms where event_id=$1",
          [eventId],
        )
      ).rows[0]?.v as number,
  ).catch(() => 0);
  const v = (await ok(
    owner.client.rpc("save_rsvp_form_draft", {
      p_wedding: wedding,
      p_event_id: eventId,
      p_expected_version: current ?? 0,
      p_draft: {
        questions: [
          {
            key: `q_${randomUUID().replace(/-/g, "").slice(0, 8)}`,
            type: "yes_no",
            label,
            help: null,
            required: true,
            options: [],
          },
        ],
      },
    }),
  )) as number;
  await ok(
    owner.client.rpc("publish_rsvp_form", {
      p_wedding: wedding,
      p_event_id: eventId,
      p_expected_version: v,
    }),
  );
}

async function saved(wedding: string) {
  return withSuperuser(async (db) =>
    (
      await db.query(
        `select e.name ev, g.full_name who, im.rsvp_status st, coalesce(mo.name, '') meal
           from public.invitation_members im
           join public.events e on e.id = im.event_id
           join public.guests g on g.id = im.guest_id
           left join public.meal_options mo on mo.id = im.meal_option_id
          where im.wedding_id = $1 and im.active order by e.name, g.full_name`,
        [wedding],
      )
    ).rows.map((r) => `${r.ev}|${r.who}|${r.st}|${r.meal}`),
  );
}

async function fits(page: Page, name: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations, `${name} axe`).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${name} overflow`).toBeLessThanOrEqual(0);
}

const attend = (page: Page, event: RegExp, who: string, label: "Attending" | "Not attending") =>
  page
    .getByRole("group", { name: event })
    .getByRole("group", { name: who })
    .getByLabel(label, { exact: true })
    .check();

test("a mixed household across events keeps every answer when the couple changes the questions mid-reply", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const s = await seed("rd05d-party");
  await publishQuestion(s.owner, s.wedding, s.events.Reception!, "Need the shuttle?");
  await page.goto(s.party);
  await attend(page, /^Rehearsal dinner/, "Ada Example", "Attending");
  await attend(page, /^Rehearsal dinner/, "Bo Example", "Not attending");
  await attend(page, /^Reception/, "Ada Example", "Attending");
  await attend(page, /^Reception/, "Bo Example", "Attending");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("group", { name: "Ada Example" }).getByLabel("Chicken").check();
  await page.getByRole("button", { name: "Next" }).click();
  // The notes step names each person's events once the guest says yes.
  await page
    .getByRole("group", { name: "Does anyone have dietary or access needs?" })
    .getByText("Yes", { exact: true })
    .click();
  await expect(page.getByText("Attending Rehearsal dinner and Reception")).toBeVisible();
  await expect(page.getByText("Attending Reception", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Yes, I'm bringing a guest").check();
  await page.getByLabel("Guest's full name").fill("Cy Example");
  await page.getByRole("button", { name: "Next" }).click();
  // A missing required answer keeps the step and every answer.
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText(/Answer "Need the shuttle\?" for Ada Example/)).toBeVisible();
  for (const r of await page.getByRole("radio", { name: "Yes" }).all()) await r.check();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { level: 2, name: /Check and send/ })).toBeFocused();

  await publishQuestion(s.owner, s.wedding, s.events.Reception!, "Need parking?");
  await page.getByRole("button", { name: "Send my reply" }).click();
  const main = page.getByRole("main");
  await expect(main.getByRole("alert").first()).toContainText("Your answers are still here");
  await expect(page.getByRole("heading", { level: 2, name: /A few more questions/ })).toBeVisible();
  await expect(page.getByText(/Answer "Need parking\?" for Ada Example/)).toBeVisible();
  expect(await saved(s.wedding)).toEqual([
    "Reception|Ada Example|pending|",
    "Reception|Bo Example|pending|",
    "Rehearsal dinner|Ada Example|pending|",
    "Rehearsal dinner|Bo Example|pending|",
  ]);
  await fits(page, "questions after a refusal");
  await page.setViewportSize({ width: 320, height: 640 });
  await fits(page, "questions after a refusal 320");

  for (const r of await page.getByRole("radio", { name: "No" }).all()) await r.check();
  await page.getByRole("button", { name: "Next" }).click();
  const review = page.getByRole("region", { name: "Reception" });
  await expect(review.getByRole("listitem").filter({ hasText: "Ada Example" })).toContainText(
    "Attending · Chicken",
  );
  await expect(
    review.getByRole("listitem").filter({ hasText: "Cy Example (your guest)" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Send my reply" }).click();
  await expect(
    page.getByRole("heading", {
      name: /^(We can't wait to see you|Thank you for letting us know|Thank you)$/,
    }),
  ).toBeVisible();
  expect(await saved(s.wedding)).toEqual([
    "Reception|Ada Example|accepted|Chicken",
    "Reception|Bo Example|accepted|",
    "Reception|Cy Example|accepted|",
    "Rehearsal dinner|Ada Example|accepted|",
    "Rehearsal dinner|Bo Example|declined|",
  ]);
});

test("a dropped Send keeps the page and answers, and the retry saves once", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const s = await seed("rd05d-single");
  await page.goto(s.single.Reception!);
  await page
    .getByRole("group", { name: "Ada Example" })
    .getByLabel("Attending", { exact: true })
    .check();
  await page.getByRole("group", { name: "Bo Example" }).getByLabel("Not attending").check();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Vegetarian plate").check();
  await page.getByRole("button", { name: "Next" }).click(); // notes
  await page.getByRole("button", { name: "Next" }).click(); // notes skipped
  await page.getByLabel("Yes, I'm bringing a guest").check();
  await page.getByLabel("Guest's full name").fill("Cy Example");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { level: 2, name: /Check and send/ })).toBeFocused();

  await page.route("**/rsvp/**", (route) =>
    route.request().method() === "POST" ? route.abort("internetdisconnected") : route.continue(),
  );
  await page.getByRole("button", { name: "Send my reply" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "your reply may not have been sent",
  );
  await expect(page.getByRole("listitem").filter({ hasText: "Ada Example" })).toContainText(
    "Attending · Vegetarian plate",
  );
  await expect(
    page.getByRole("listitem").filter({ hasText: "Cy Example (your guest)" }),
  ).toBeVisible();
  await fits(page, "review after a dropped send");
  await page.unroute("**/rsvp/**");

  await page.getByRole("button", { name: "Send my reply" }).click();
  await expect(
    page.getByRole("heading", {
      name: /^(We can't wait to see you|Thank you for letting us know|Thank you)$/,
    }),
  ).toBeVisible();
  // Sending the same reply again from Change my reply adds no second guest.
  await page.getByRole("button", { name: "Change my reply" }).click();
  await page.getByRole("button", { name: "Update my reply" }).click();
  await expect(
    page.getByRole("heading", {
      name: /^(We can't wait to see you|Thank you for letting us know|Thank you)$/,
    }),
  ).toBeVisible();
  expect((await saved(s.wedding)).filter((r) => r.startsWith("Reception|"))).toEqual([
    "Reception|Ada Example|accepted|Vegetarian plate",
    "Reception|Bo Example|declined|",
    "Reception|Cy Example|accepted|",
  ]);
});
