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

// RD-05B: households, import and the event roster. Drives the real app against the local stack
// with synthetic guests only.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for roster specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const AXE = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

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

async function rpc<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>) {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

async function noSideScroll(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
}

async function guestCount(wedding: string) {
  return withSuperuser(
    async (db) =>
      (
        await db.query<{ n: number }>(
          "select count(*)::int as n from public.guests where wedding_id=$1",
          [wedding],
        )
      ).rows[0]!.n,
  );
}

/**
 * Reception (Fish) and Rehearsal dinner. Ada and Bo share a Reception invitation; Ada is also
 * invited to the Rehearsal dinner. Ada and Bo are attending with Fish, seated at Table 6, and the
 * plan is finalized.
 */
async function setup(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Roster" });
  const reception = (await rpc(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "reception" },
    }),
  )) as string;
  const rehearsal = (await rpc(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Rehearsal dinner", kind: "other" },
    }),
  )) as string;
  const fish = (await rpc(
    owner.client.rpc("add_meal_option", { p_wedding: w, p_event_id: reception, p_name: "Fish" }),
  )) as string;
  const g: Record<string, string> = {};
  for (const name of ["Ada Example", "Bo Example"]) {
    g[name] = (await rpc(
      owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name } }),
    )) as string;
  }
  const invite = (event: string, guestIds: string[]) =>
    rpc(
      owner.client.rpc("create_invitations", {
        p_wedding: w,
        p_event_id: event,
        p_groups: [{ guestIds, householdId: null }],
        p_plus_one_quota: 0,
        p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
        p_idempotency_key: `key-${randomUUID()}`,
      }),
    );
  await invite(reception, [g["Ada Example"]!, g["Bo Example"]!]);
  await invite(rehearsal, [g["Ada Example"]!]);
  for (const guest of Object.values(g)) {
    const member = await withSuperuser(
      async (db) =>
        (
          await db.query<{ id: string }>(
            "select id from public.invitation_members where guest_id=$1 and event_id=$2 and active",
            [guest, reception],
          )
        ).rows[0]!.id,
    );
    await rpc(
      owner.client.rpc("override_rsvp_response", {
        p_wedding: w,
        p_member_id: member,
        p_status: "accepted",
        p_reason: "test",
        p_meal_option_id: fish,
      }),
    );
  }
  const layout = (await rpc(
    owner.client.rpc("ensure_seating_layout", { p_wedding: w, p_event_id: reception }),
  )) as string;
  const table = (await rpc(
    owner.client.rpc("add_seating_table", {
      p_wedding: w,
      p_layout: layout,
      p_label: "Table 6",
      p_capacity: 8,
    }),
  )) as string;
  for (const guest of Object.values(g)) {
    await rpc(
      owner.client.rpc("assign_guest_seat", {
        p_wedding: w,
        p_layout: layout,
        p_guest: guest,
        p_table: table,
      }),
    );
  }
  await rpc(owner.client.rpc("number_table_seats", { p_wedding: w, p_table: table }));
  const revision = await withSuperuser(
    async (db) =>
      (
        await db.query<{ revision: number }>(
          "select revision from public.seating_layouts where id=$1",
          [layout],
        )
      ).rows[0]!.revision,
  );
  await rpc(
    owner.client.rpc("finalize_seating_layout", {
      p_wedding: w,
      p_layout: layout,
      p_expected_revision: revision,
    }),
  );
  return { owner, w, reception, rehearsal, layout, revision, ada: g["Ada Example"]! };
}

test("Remove from Reception previews the seat, meal and finalized plan, and only leaves that event", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const f = await setup("roster-remove");
  await signInViaUi(page, f.owner);
  const roster = `/app/${f.w}/plan/events/${f.reception}/guests`;

  // Phone: the row menu is a sheet; the confirmation names the event, both scopes and the effects.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(roster);
  await expect(page.getByText(/takes them off Reception only/)).toBeVisible();
  const adaMenu = page.getByRole("button", { name: "More actions for Ada Example" });
  await adaMenu.click();
  const sheet = page.getByRole("dialog", { name: "Ada Example" });
  await expect(sheet.getByRole("link", { name: "Manage invitation" })).toBeVisible();
  await sheet.getByRole("button", { name: "Remove from Reception" }).click();
  const confirm = page.getByRole("dialog", { name: "Remove Ada Example from Reception?" });
  await expect(confirm).toContainText("This doesn’t remove them from the wedding.");
  const preview = confirm.getByTestId("removal-preview");
  await expect(preview.getByRole("heading", { name: "What changes at Reception" })).toBeVisible();
  for (const line of [
    "Invited: 1 fewer.",
    "Attending: 1 fewer.",
    "Fish meals: 1 fewer.",
    `The finalized seating plan (version ${f.revision}) goes out of date.`,
    "Needs attention will list the released seats.",
    "Ada Example stays on your master guest list, with any invitations to other events.",
  ]) {
    await expect(preview).toContainText(line);
  }
  await expect(preview).toContainText(/Their seat \d+ at Table 6 is released\./);
  // Bo stays on the invitation, so the link keeps working.
  await expect(preview).not.toContainText("stops working");
  const results = await new AxeBuilder({ page }).include("dialog[open]").withTags(AXE).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  await page.setViewportSize({ width: 320, height: 640 });
  await noSideScroll(page);
  const removeButton = confirm.getByRole("button", { name: "Remove from Reception", exact: true });
  const box = (await removeButton.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: "test-results/screenshots/320/roster-remove-preview.png" });

  // Cancel changes nothing and returns focus to the row's menu button.
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();
  await expect(adaMenu).toBeFocused();

  // Desktop: a menu; confirming removes Ada from the Reception only.
  await page.setViewportSize({ width: 1280, height: 900 });
  await adaMenu.click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Manage invitation",
    "Remove from Reception",
  ]);
  await page.getByRole("menuitem", { name: "Remove from Reception" }).click();
  await expect(preview).toContainText("Fish meals: 1 fewer.");
  await page.waitForTimeout(400); // let the tray finish sliding in before the screenshot
  const tray = (await confirm.boundingBox())!;
  expect(tray.x + tray.width).toBeLessThanOrEqual(1280);
  await page.screenshot({ path: "test-results/screenshots/1280/roster-remove-preview.png" });
  await removeButton.click();
  await expect(page.getByRole("link", { name: "Ada Example", exact: true })).toHaveCount(0);
  const after = await withSuperuser(
    async (db) =>
      (
        await db.query<{ seats: number; archived: boolean }>(
          `select (select count(*)::int from public.seat_assignments where layout_id=$1 and guest_id=$2) as seats,
                  (select archived_at is not null from public.guests where id=$2) as archived`,
          [f.layout, f.ada],
        )
      ).rows[0]!,
  );
  expect(after).toEqual({ seats: 0, archived: false });

  // Remove from wedding on the guest list now only lists the Rehearsal dinner.
  await page.goto(`/app/${f.w}/guests`);
  await page.getByRole("button", { name: "More actions for Ada Example" }).click();
  await page.getByRole("menuitem", { name: "Remove from wedding" }).click();
  const wedding = page.getByRole("dialog", { name: "Remove Ada Example from the wedding?" });
  await expect(wedding).toContainText("To take them off one event only");
  const weddingPreview = wedding.getByTestId("removal-preview");
  await expect(
    weddingPreview.getByRole("heading", { name: "What changes at Rehearsal dinner" }),
  ).toBeVisible();
  await expect(weddingPreview.getByRole("heading", { name: /Reception/ })).toHaveCount(0);
  await expect(weddingPreview).toContainText("released seats are not given back");
  await wedding.getByRole("button", { name: "Cancel" }).click();
  await expect(wedding).toBeHidden();
});

test("import review names households and events, and a repeated import adds no one", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const owner = await appUser("import-review");
  const w = await createWedding(owner, { name: "Import review" });
  await rpc(
    owner.client.rpc("commit_guest_import", {
      p_wedding: w,
      p_rows: [{ name: "Quinn Example", household: "The Examples" }],
      p_idempotency_key: `seed-${randomUUID()}`,
    }),
  );
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/guests/import`);
  const csv = [
    "Name,Email,Household",
    "Avery Example,,the examples",
    "Jordan Rivera,,Rivera family",
    "Riley Rivera,,RIVERA FAMILY",
    "Sam Solo,,",
    "Eve Bad,not-an-email,",
  ].join("\n");
  const file = { name: "guests.csv", mimeType: "text/csv", buffer: Buffer.from(csv) };
  await page.getByLabel("Choose a CSV file").setInputFiles(file);
  // A row that needs fixing keeps the name it was written with, so it can be found and fixed.
  await expect(page.getByText(/Eve Bad · row 6/)).toBeVisible();
  const changes = page.getByTestId("import-changes");
  await expect(changes).toBeVisible();
  await expect(changes.getByRole("listitem")).toHaveText([
    "Adds 4 people to your master guest list.",
    "Joins an existing household: The Examples (1).",
    "Creates 1 household: Rivera family (2).",
    "1 person has no household.",
    "No event changes. Imported people aren’t invited to anything yet: add them from each event’s guest list.",
    "Leaves out 1 row that needs fixing.",
  ]);
  const axe = await new AxeBuilder({ page }).withTags(AXE).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await page.setViewportSize({ width: 320, height: 640 });
  await noSideScroll(page);
  await page.screenshot({
    path: "test-results/screenshots/320/import-review.png",
    fullPage: true,
  });

  await page.getByLabel(/I have these guests/).check();
  await page.getByRole("button", { name: "Import 4 guests" }).click();
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
  expect(await guestCount(w)).toBe(5);
  const households = await withSuperuser(async (db) =>
    (
      await db.query<{ name: string }>(
        "select name from public.households where wedding_id=$1 order by name",
        [w],
      )
    ).rows.map((r) => r.name),
  );
  expect(households).toEqual(["Rivera family", "The Examples"]);

  // The same file again: everyone is a possible duplicate, nothing is ready, nothing is added.
  await page.goto(`/app/${w}/guests/import`);
  await page.getByLabel("Choose a CSV file").setInputFiles(file);
  await expect(page.getByTestId("import-nothing-new")).toContainText(
    "If you imported this file before, those guests are already there.",
  );
  await expect(page.getByTestId("import-changes")).toHaveCount(0);
  await page.getByLabel(/I have these guests/).check();
  await expect(page.getByRole("button", { name: "Nothing to import" })).toBeDisabled();
  expect(await guestCount(w)).toBe(5);
});

test("totals-only access: a viewer sees the event's counts but no roster or removal", async ({
  page,
}) => {
  const f = await setup("roster-viewer");
  await rpc(f.owner.client.rpc("set_share_guest_totals", { p_wedding: f.w, p_enabled: true }));
  const viewer = await appUser("roster-viewer-member");
  const raw = randomBytes(32).toString("base64url");
  await rpc(
    f.owner.client.rpc("create_collaborator_invite", {
      p_wedding: f.w,
      p_email: viewer.email,
      p_role: "viewer",
      p_token_hash: sha(raw),
    }),
  );
  await rpc(viewer.client.rpc("redeem_collaborator_invite", { p_token_hash: sha(raw) }));
  await signInViaUi(page, viewer);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${f.w}/plan/events/${f.reception}/guests`);
  await expect(page.getByRole("heading", { name: "Responses" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reception guest list" })).toHaveCount(0);
  await expect(page.getByText("Ada Example")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /More actions for/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Remove/ })).toHaveCount(0);
});
