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

// RD-05C: invitations and guest emails. The event, replies, reply-by date, link sharing and email
// state read together; making a link, copying it, marking it shared and sending an email stay
// separate; revoking always asks first. The suite runs with the labelled dev sink, so no email
// reaches anyone. Every name and address is synthetic.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for invitation specs");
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

async function signIn(page: Page, user: { email: string }) {
  await page.goto("/sign-in");
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

async function must<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>) {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}

/**
 * Reception: Ada and Bo share a link marked shared (Ada attending, Bo not); Cy waiting, not shared;
 * Fay waiting with no email address; Dee's link expired; Eve's invitation revoked. A Rehearsal
 * dinner with no invitations comes first, so the Reception tab is chosen explicitly.
 */
async function setup(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: "Invitations (example)" });
  await must(
    owner.client.rpc("create_event", {
      p_wedding: wedding,
      p_event: { name: "Rehearsal dinner", kind: "rehearsal", localDate: "2027-06-11" },
    }),
  );
  const event = (await must(
    owner.client.rpc("create_event", {
      p_wedding: wedding,
      p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12" },
    }),
  )) as string;
  const guest = async (name: string, email: string | null) =>
    (await must(
      owner.client.rpc("create_guest", {
        p_wedding: wedding,
        p_guest: email ? { name, email } : { name },
      }),
    )) as string;
  const ada = await guest("Ada Example", "ada@example.test");
  const bo = await guest("Bo Example", "bo@example.test");
  const cy = await guest("Cy Example", "cy@example.test");
  const dee = await guest("Dee Example", null);
  const eve = await guest("Eve Example", "eve@example.test");
  const fay = await guest("Fay Example", null);
  const deadline = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const invite = async (ids: string[]) => {
    const rows = (await must(
      owner.client.rpc("create_invitations", {
        p_wedding: wedding,
        p_event_id: event,
        p_groups: [{ guestIds: ids, householdId: null }],
        p_plus_one_quota: 0,
        p_deadline: deadline,
        p_expires_at: new Date(Date.now() + 60 * 86_400_000).toISOString(),
        p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
        p_idempotency_key: `key-${randomUUID()}`,
      }),
    )) as { o_invitation_id: string }[];
    return rows[0]!.o_invitation_id;
  };
  const inv = {
    adaBo: await invite([ada, bo]),
    cy: await invite([cy]),
    dee: await invite([dee]),
    eve: await invite([eve]),
    fay: await invite([fay]),
  };
  await withSuperuser(async (db) => {
    await db.query(
      "update public.invitations set delivery_status='shared_manually', delivery_marked_at=now() where id=$1",
      [inv.adaBo],
    );
    await db.query(
      "update public.invitation_members set rsvp_status='accepted', responded_at=now() where invitation_id=$1 and guest_id=$2",
      [inv.adaBo, ada],
    );
    await db.query(
      "update public.invitation_members set rsvp_status='declined', responded_at=now() where invitation_id=$1 and guest_id=$2",
      [inv.adaBo, bo],
    );
    await db.query(
      "update public.invitations set expires_at=now() - interval '1 day', deadline=now() - interval '2 days' where id=$1",
      [inv.dee],
    );
  });
  await must(
    owner.client.rpc("revoke_invitation", {
      p_wedding: wedding,
      p_invitation_id: inv.eve,
      p_expected_version: 1,
    }),
  );
  const path = `/app/${wedding}/guests/invitations?tab=event-${event}`;
  return { owner, wedding, event, inv, ids: { ada, bo, cy, dee, eve, fay }, path };
}

async function invitation(id: string) {
  return withSuperuser(
    async (db) =>
      (
        await db.query(
          `select i.revoked_at, i.token_hash, i.version,
                  (select count(*)::int from public.invitation_members m
                    where m.invitation_id = i.id and m.active) active
             from public.invitations i where i.id = $1`,
          [id],
        )
      ).rows[0] as { revoked_at: Date | null; token_hash: string; version: number; active: number },
  );
}

async function noSideways(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, label).toBeLessThanOrEqual(0);
}

test("the event card shows replies, reply-by, links and email state with one main action", async ({
  page,
}) => {
  const f = await setup("inv-card");
  await signIn(page, f.owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(f.path);

  const glance = page.getByLabel("Invitations for Reception at a glance");
  await expect(glance.getByTestId("link-counts")).toHaveText(
    "1 shared by you · 2 not shared yet · 1 expired · 1 revoked",
  );
  await expect(glance.getByTestId("reply-by")).not.toHaveText("No date set");
  await expect(glance.getByTestId("reply-by")).not.toContainText("Several");
  // Eve was revoked, so she can be invited again.
  await expect(glance).toContainText("1 guest on your list not invited yet.");
  await expect(glance.getByTestId("mail-status")).toContainText(
    "Email is in test mode and reaches no one",
  );
  // What "Shared" means is said once, behind an Info button on the Links line (RF-08A).
  await expect(glance.getByText("not that it was delivered or read")).toBeHidden();
  await glance.getByRole("button", { name: "What “Shared” means" }).click();
  await expect(glance.getByText("not that it was delivered or read")).toBeVisible();
  await expect(
    glance.getByRole("link", { name: "Prepare reply confirmations and reminders for Reception" }),
    // The event's own Emails section, on this page (GC-4).
  ).toHaveAttribute("href", "#emails");
  const summary = page.getByLabel("Responses for Reception");
  await expect(summary).toContainText("Attending1");
  await expect(summary).toContainText("Not attending1");

  // Invite guests is the one blush action, on the first screen and clear of the bottom bar.
  const invite = page.getByRole("button", { name: "Invite guests" });
  const box = await invite.boundingBox();
  expect(box!.y + box!.height).toBeLessThan(844 - 72);
  expect(box!.height).toBeGreaterThanOrEqual(44);

  // Setting up questions sits apart from the links, after the list.
  const asked = page.getByRole("region", { name: "What guests are asked" });
  await expect(asked.getByRole("link", { name: /^Meal choices \(0\)/ })).toBeVisible();
  await expect(asked.getByRole("button", { name: "Guest questions (0)" })).toBeVisible();

  // An expired link explains itself and offers no new link or Mark as shared.
  const dee = page.locator("#invitation-" + f.inv.dee);
  await expect(dee).toContainText("Link ended");
  await expect(dee).toContainText("a new link would end on the same date");
  await expect(dee.getByRole("button", { name: /Mark as shared/ })).toHaveCount(0);
  await dee.getByRole("button", { name: "More actions for Dee Example" }).click();
  const deeSheet = page.getByRole("dialog", { name: "Dee Example" });
  await expect(deeSheet.getByRole("button", { name: "Change an answer" })).toBeVisible();
  await expect(deeSheet.getByRole("button", { name: "Revoke invitation" })).toBeVisible();
  await expect(deeSheet.getByRole("button", { name: "Make a new link" })).toHaveCount(0);
  await deeSheet.getByRole("button", { name: "Close" }).click();

  // A working, unshared link keeps Mark as shared visible; a shared one doesn't.
  const cy = page.locator("#invitation-" + f.inv.cy);
  await expect(cy.getByRole("button", { name: "Mark as shared for Cy Example" })).toBeVisible();
  const ada = page.locator("#invitation-" + f.inv.adaBo);
  await expect(ada.getByRole("button", { name: /Mark as shared/ })).toHaveCount(0);

  // A revoked invitation has no actions and no longer lists Eve as waiting.
  const eve = page.locator("#invitation-" + f.inv.eve);
  await expect(eve).toContainText("Eve Example: No longer invited");
  await expect(eve).not.toContainText("Link works until");
  await expect(eve.getByRole("button", { name: /More actions/ })).toHaveCount(0);

  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
    await page.goto(f.path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const scan = await new AxeBuilder({ page }).withTags(AXE).analyze();
    expect(scan.violations, `invitations @${width}`).toEqual([]);
    await noSideways(page, `invitations @${width}`);
  }
});

test("make a new link, copy it, and copy by hand when the clipboard refuses", async ({
  page,
  context,
}) => {
  const f = await setup("inv-copy");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, f.owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(f.path);
  const before = await invitation(f.inv.cy);

  const menu = page.getByRole("button", { name: "More actions for Cy Example" });
  await menu.click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Change an answer",
    "Make a new link",
    "Revoke invitation",
  ]);
  await page.getByRole("menuitem", { name: "Make a new link" }).click();
  const tray = page.getByRole("dialog", { name: "Make a new link for Cy Example" });
  await expect(tray).toContainText("A link is shown only once");
  await tray.getByRole("button", { name: "Make a new link" }).click();
  await expect(tray).toContainText("Copy each link now. For privacy, a link is shown only once.");
  const url = await tray.getByLabel("Private link for Cy Example").inputValue();
  expect(url).toMatch(/\/rsvp\/[\w-]{20,}$/);
  await tray.getByRole("button", { name: "Copy link for Cy Example" }).click();
  await expect(tray.getByRole("status").filter({ hasText: "Copied." })).toContainText(
    "then mark it as shared",
  );
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  const scan = await new AxeBuilder({ page }).include("dialog[open]").withTags(AXE).analyze();
  expect(scan.violations).toEqual([]);
  // Making the link did not mark it shared or send anything; the old token stopped working.
  const after = await invitation(f.inv.cy);
  expect(after.token_hash).not.toBe(before.token_hash);
  expect(after.token_hash).toBe(sha(url.split("/").pop()!));
  await tray.getByRole("button", { name: "Done" }).click();
  await expect(menu).toBeFocused();
  await expect(
    page.locator("#invitation-" + f.inv.cy).getByText("Not shared yet", { exact: true }),
  ).toBeVisible();

  // When the browser refuses the clipboard, the link is selected for copying by hand.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });
  });
  await page.reload();
  await page.getByRole("button", { name: "More actions for Cy Example" }).click();
  await page.getByRole("menuitem", { name: "Make a new link" }).click();
  const again = page.getByRole("dialog", { name: "Make a new link for Cy Example" });
  await again.getByRole("button", { name: "Make a new link" }).click();
  await again.getByRole("button", { name: "Copy link for Cy Example" }).click();
  await expect(again).toContainText("Couldn’t copy automatically. The link is selected");
  const field = again.getByLabel("Private link for Cy Example");
  await expect(field).toBeFocused();
  const selected = await field.evaluate(
    (el: HTMLInputElement) => el.selectionEnd! - el.selectionStart!,
  );
  expect(selected).toBe((await field.inputValue()).length);
  await expect(again.getByRole("button", { name: "Copy link for Cy Example" })).toHaveText(
    /^Copy link/,
  );
});

test("revoking asks first, names who leaves the event, and a stale second press changes nothing", async ({
  page,
}) => {
  const f = await setup("inv-revoke");
  await signIn(page, f.owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(f.path);

  const menu = page.getByRole("button", { name: "More actions for Ada Example" });
  await menu.click();
  const sheet = page.getByRole("dialog", { name: "Ada Example" });
  await expect(sheet.getByRole("button", { name: "Close" })).toBeVisible();
  await expect(sheet.getByRole("button")).toHaveText([
    "",
    "Change an answer",
    "Make a new link",
    "Mark as not shared",
    "Revoke invitation",
  ]);
  await sheet.getByRole("button", { name: "Revoke invitation" }).click();
  const confirm = page.getByRole("dialog", {
    name: "Revoke the invitation for Ada Example to Reception?",
  });
  const effects = confirm.getByTestId("revoke-effects");
  await expect(effects).toContainText("The link stops working now.");
  await expect(effects).toContainText(
    "Ada Example and Bo Example come off the Reception guest list",
  );
  await expect(effects).toContainText("Any seats they hold at Reception are released.");
  await expect(effects).toContainText("You marked this link as shared");
  await expect(effects).toContainText("To invite them again, use Invite guests.");
  const scan = await new AxeBuilder({ page }).include("dialog[open]").withTags(AXE).analyze();
  expect(scan.violations).toEqual([]);
  await noSideways(page, "revoke confirmation @390");
  const button = confirm.getByRole("button", { name: "Revoke invitation" });
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // Cancel changes nothing and returns focus to the menu button.
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(menu).toBeFocused();
  expect((await invitation(f.inv.adaBo)).revoked_at).toBeNull();

  await menu.click();
  await page
    .getByRole("dialog", { name: "Ada Example" })
    .getByRole("button", { name: "Revoke invitation" })
    .click();
  await confirm.getByRole("button", { name: "Revoke invitation" }).click();
  await expect(page.getByRole("region", { name: "Notifications" })).toContainText(
    "Revoked. The link stops working now.",
  );
  const row = page.locator("#invitation-" + f.inv.adaBo);
  await expect(row.getByText("Revoked", { exact: true })).toBeVisible();
  await expect(row).toContainText("Ada Example: No longer invited");
  const revoked = await invitation(f.inv.adaBo);
  expect(revoked.revoked_at).not.toBeNull();
  expect(revoked.active).toBe(0);
  await expect(page.getByLabel("Responses for Reception")).toContainText("Attending0");

  // A second press on a page that is out of date is refused and nothing changes twice.
  await page.getByRole("button", { name: "More actions for Cy Example" }).click();
  await page
    .getByRole("dialog", { name: "Cy Example" })
    .getByRole("button", { name: "Revoke invitation" })
    .click();
  const cyConfirm = page.getByRole("dialog", {
    name: "Revoke the invitation for Cy Example to Reception?",
  });
  await expect(cyConfirm).toContainText("Cy Example comes off the Reception guest list");
  await must(
    f.owner.client.rpc("revoke_invitation", {
      p_wedding: f.wedding,
      p_invitation_id: f.inv.cy,
      p_expected_version: (await invitation(f.inv.cy)).version,
    }),
  );
  await cyConfirm.getByRole("button", { name: "Revoke invitation" }).click();
  await expect(cyConfirm.getByRole("alert")).toHaveText(
    "This changed or is no longer available. Reload to see the latest.",
  );
  const audits = await withSuperuser(
    async (db) =>
      (
        await db.query(
          "select count(*)::int n from public.audit_events where entity_id=$1 and action='invitation.revoked'",
          [f.inv.cy],
        )
      ).rows[0] as { n: number },
  );
  expect(audits.n).toBe(1);
});

test("pressing Create invitation links twice makes one invitation", async ({ page }) => {
  const f = await setup("inv-double");
  await signIn(page, f.owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(f.path);
  await page.getByRole("button", { name: "Invite guests" }).click();
  const tray = page.getByRole("dialog", { name: "Invite guests to Reception" });
  await tray.getByLabel("Eve Example").check();
  await tray.getByRole("button", { name: "Create invitation links" }).dblclick();
  await expect(tray.getByLabel("Private link for Eve Example")).toBeVisible();
  await expect(tray).toContainText("Nothing has been sent.");
  const live = await withSuperuser(
    async (db) =>
      (
        await db.query(
          `select count(*)::int n from public.invitation_members m
             join public.invitations i on i.id = m.invitation_id
            where m.guest_id = $1 and m.event_id = $2 and m.active and i.revoked_at is null`,
          [f.ids.eve, f.event],
        )
      ).rows[0] as { n: number },
  );
  expect(live.n).toBe(1);
});

test("guest emails say who each Prepare reaches; a viewer sees none of their details", async ({
  page,
}) => {
  const f = await setup("inv-mail");
  await signIn(page, f.owner);
  await page.setViewportSize({ width: 390, height: 844 });
  // The old Guest emails link lands on the event's Emails section (GC-4).
  await page.goto(`/app/${f.wedding}/guests/messages?event=${f.event}`);
  await expect(page).toHaveURL(`/app/${f.wedding}/guests/invitations?tab=event-${f.event}#emails`);
  await expect(page.getByTestId("guest-mail-status")).toContainText("Test mode");
  const recipients = page.getByTestId("recipients");
  // No guest has sent a reply through a link, so there is no one to confirm yet.
  await expect(recipients).toContainText("No one yet: no guest with an email address has replied.");
  // Cy is the only waiting guest with an address on a working invitation.
  await expect(recipients).toContainText("1 address for guests still waiting to reply.");
  await expect(page.getByRole("main")).toContainText(
    "1 person invited to this event has no email address",
  );
  await page.getByRole("button", { name: "Prepare reminders for Reception" }).click();
  await expect(page.getByText(/Prepared 1 reminder to review/)).toBeVisible();
  // An event no one is invited to says so, rather than "everyone has replied".
  await page.getByRole("link", { name: "Rehearsal dinner" }).click();
  await expect(page.getByTestId("recipients")).toHaveText(
    "No one has a working invitation to Rehearsal dinner yet, so there’s no one to email.",
  );
  await page.goto(`/app/${f.wedding}/guests/messages?event=${f.event}`);
  const scan = await new AxeBuilder({ page }).withTags(AXE).analyze();
  expect(scan.violations).toEqual([]);
  await page.setViewportSize({ width: 320, height: 640 });
  await noSideways(page, "guest emails @320");

  const viewer = await appUser("inv-mail-viewer");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      f.wedding,
      viewer.id,
    ]),
  );
  await page.context().clearCookies();
  await signIn(page, viewer);
  await page.goto(f.path);
  await expect(page.getByRole("main")).toContainText("Invitations hold private guest details");
  await expect(page.getByRole("main")).not.toContainText("Ada Example");
  await expect(page.getByRole("button", { name: /More actions|Invite guests/ })).toHaveCount(0);
  await page.goto(`/app/${f.wedding}/guests/messages?event=${f.event}`);
  await expect(page.getByRole("main")).toContainText("Invitations hold private guest details");
  await expect(page.getByRole("main")).not.toContainText("example.test");
  await expect(page.getByRole("button", { name: /Prepare/ })).toHaveCount(0);
});
