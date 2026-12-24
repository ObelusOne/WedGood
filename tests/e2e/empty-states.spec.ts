import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  type TestUser,
} from "../integration/helpers";

// Drives the real app against the real local Supabase stack (see membership.spec.ts).
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for empty-state specs");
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

test("seating with no charts directs the couple to Events", async ({ page }) => {
  const owner = await appUser("empty-seat");
  const wedding = await createWedding(owner, { name: "Empty Seating" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/seating`);

  await expect(page.getByRole("heading", { name: "No seating charts yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create event" })).toHaveCount(0);
  await page.getByRole("link", { name: "View events" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${wedding}/plan/events$`));
});

test("an empty budget leads with setup, then shows the summary with the breakdown folded", async ({
  page,
}) => {
  const owner = await appUser("empty-budget");
  const wedding = await createWedding(owner, { name: "Empty Budget" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/plan/budget`);

  await expect(page.getByText("Start with some categories")).toBeVisible();
  // No wall of zeroes before there is anything to summarise.
  await expect(page.getByRole("heading", { name: "Where you stand" })).toHaveCount(0);
  await expect(page.getByText("$0.00")).toHaveCount(0);

  await page.getByRole("button", { name: "Add suggested categories" }).click();
  await expect(page.getByRole("heading", { name: "Where you stand" })).toBeVisible();
  const breakdown = page.locator("details", { hasText: "How the forecast is built" });
  await expect(breakdown.getByText("Planned costs")).toBeHidden();
  await breakdown.getByText("How the forecast is built").click();
  await expect(breakdown.getByText("Planned costs")).toBeVisible();
  await expect(breakdown.getByText("Reserve", { exact: true })).toBeVisible();
});

test("empty seating and budget pass axe and reflow at 320 and 1280", async ({ page }) => {
  const owner = await appUser("empty-a11y");
  const wedding = await createWedding(owner, { name: "Empty A11y" });
  await signInViaUi(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["seating", "plan/budget"]) {
      await page.goto(`/app/${wedding}/${path}`);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations, path).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    }
  }
});

// RF-05C: every empty collection says what is missing, adds one line of help and offers one way
// forward. A viewer sees what will appear there, never a disabled button.
const emptyPages = [
  { path: "plan/events", action: /Add your first event/ },
  { path: "plan/meals", action: /Add an event/ },
  { path: "design", action: /Start your first board/ },
  { path: "discover/venues", action: /Save your first venue/ },
  { path: "discover/vendors", action: /Save your first vendor/ },
  { path: "discover/compare", action: /Go to venues/ },
  { path: "plan/budget/bookings", action: /Go to My team/ },
  { path: "settings/regions", action: /Add your first region/ },
  { path: "plan/day-of", action: /Add an event/ },
  // The section overviews list events too (Plan) or their coordinator handoffs (Share).
  { path: "plan/overview", action: /Add an event/ },
  { path: "share", action: /Add an event/ },
] as const;

test("each empty collection offers one way forward to the owner", async ({ page }) => {
  test.setTimeout(120_000);
  const owner = await appUser("empty-actions");
  const wedding = await createWedding(owner, { name: "Empty Actions" });
  await signInViaUi(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const { path, action } of emptyPages) {
      await page.goto(`/app/${wedding}/${path}`);
      const empty = page.locator('[data-empty="none"]').first();
      await expect(empty, path).toBeVisible();
      const acts = empty.locator("a, button");
      expect(await acts.count(), `${path} at ${width}`).toBeLessThanOrEqual(2);
      await expect(empty.getByRole("link", { name: action }), `${path} at ${width}`).toBeVisible();
      // One line of help under the title.
      expect(await empty.locator("p").count(), path).toBeGreaterThanOrEqual(2);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${path} at ${width}`).toBeLessThanOrEqual(0);
    }
  }
});

test("a viewer sees what will appear in an empty collection, with no disabled button", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const owner = await appUser("empty-viewer-owner");
  const wedding = await createWedding(owner, { name: "Empty Viewer" });
  const viewer = await appUser("empty-viewer");
  const added = await adminClient()
    .from("memberships")
    .insert({ wedding_id: wedding, user_id: viewer.id, role: "viewer" });
  if (added.error) throw added.error;
  await signInViaUi(page, viewer);
  for (const path of [
    "plan/events",
    "design",
    "discover/venues",
    "discover/vendors",
    "discover/compare",
    "settings/regions",
    "shared",
    "plan/day-of",
    "plan/overview",
    "share",
  ]) {
    await page.goto(`/app/${wedding}/${path}`);
    const empty = page.locator('[data-empty="none"]').first();
    await expect(empty, path).toBeVisible();
    await expect(empty.locator("a, button"), `${path}: no action for a viewer`).toHaveCount(0);
    await expect(empty.locator("[disabled], [aria-disabled='true']"), path).toHaveCount(0);
    await expect(empty.locator("p").nth(1), `${path}: one line of help`).toContainText(/\w/);
  }
});

// RF-05C in Settings: the one empty list a person can act on from the same page.
test("People and access names the empty invitation list and adds no second invite button", async ({
  page,
}) => {
  const owner = await appUser("empty-invites");
  const wedding = await createWedding(owner, { name: "Empty Invites" });
  await signInViaUi(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/app/${wedding}/settings/members`);
    const empty = page.locator('[data-empty="none"]');
    await expect(empty).toHaveCount(1);
    await expect(empty).toContainText("No invitations waiting");
    await expect(empty).toContainText("Invite someone above");
    // The invite form is the one way forward and sits above; the empty state adds no button.
    await expect(empty.locator("a, button")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Create invitation" })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
  }
});

// RF-05C on the Vendors pages: My team's Booked section and a venue's own empty sections.
async function venueWithNothing(owner: TestUser, wedding: string) {
  const { data, error } = await owner.client.rpc("create_candidate_with_profile", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Bare Hall",
  });
  if (error) throw error;
  return data as string;
}

test("My team and a venue's empty sections offer one way forward to the owner", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const owner = await appUser("empty-vendor-owner");
  const wedding = await createWedding(owner, { name: "Empty Vendors" });
  const venue = await venueWithNothing(owner, wedding);
  await signInViaUi(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    // Quotes: one action opens the same tray the heading's button does.
    await page.goto(`/app/${wedding}/discover/${venue}?tab=quotes`);
    const quotes = page.locator('[data-empty="none"]').filter({ hasText: "No quotes added yet" });
    await expect(quotes, `quotes at ${width}`).toBeVisible();
    await quotes.getByRole("link", { name: "Add the first quote" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.goto(`/app/${wedding}/discover/${venue}?tab=spaces`);
    const spaces = page.locator('[data-empty="none"]').filter({ hasText: "No spaces added yet" });
    await expect(spaces, `spaces at ${width}`).toBeVisible();
    await spaces.getByRole("link", { name: "Add the first space" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.goto(`/app/${wedding}/discover/${venue}?tab=availability`);
    await expect(
      page.locator('[data-empty="none"]').filter({ hasText: "No available dates added yet" }),
    ).toContainText("Add the dates they have said are free, above.");

    // Nothing is chosen or booked yet: My team says so and offers the one next step.
    await page.goto(`/app/${wedding}/vendors`);
    const booked = page.locator('[data-empty="none"]').filter({ hasText: "Nothing booked yet" });
    await expect(booked, `booked at ${width}`).toBeVisible();
    expect(await booked.locator("a, button").count()).toBeLessThanOrEqual(1);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
});

test("a viewer sees what will appear in a venue's empty sections, and no button", async ({
  page,
}) => {
  const owner = await appUser("empty-vendor-view-owner");
  const wedding = await createWedding(owner, { name: "Empty Vendors Viewer" });
  const venue = await venueWithNothing(owner, wedding);
  const viewer = await appUser("empty-vendor-viewer");
  const added = await adminClient()
    .from("memberships")
    .insert({ wedding_id: wedding, user_id: viewer.id, role: "viewer" });
  if (added.error) throw added.error;
  await signInViaUi(page, viewer);
  for (const [tab, title] of [
    ["quotes", "No quotes added yet"],
    ["spaces", "No spaces added yet"],
    ["availability", "No available dates added yet"],
  ] as const) {
    await page.goto(`/app/${wedding}/discover/${venue}?tab=${tab}`);
    const empty = page.locator('[data-empty="none"]').filter({ hasText: title });
    await expect(empty, tab).toBeVisible();
    await expect(empty.locator("a, button"), `${tab}: no action for a viewer`).toHaveCount(0);
    await expect(empty.locator("p").nth(1), `${tab}: one line of help`).toContainText(/\w/);
  }
  await page.goto(`/app/${wedding}/vendors`);
  const booked = page.locator('[data-empty="none"]').filter({ hasText: "Nothing booked yet" });
  await expect(booked).toBeVisible();
  await expect(booked.locator("a, button")).toHaveCount(0);
});

// RF-05C and RF-08A on a vendor's record tabs: Works at, Files, To-dos and Notes name what is
// missing once, and the first phone screen stays short.
async function bareVendor(owner: TestUser, wedding: string) {
  const { data, error } = await owner.client.rpc("create_candidate_with_profile", {
    p_wedding: wedding,
    p_kind: "vendor",
    p_category: "photographer",
    p_name: "Lens Co",
  });
  if (error) throw error;
  return data as string;
}

async function firstScreenWords(page: Page) {
  return page.evaluate(() => {
    let count = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement;
      const text = walker.currentNode.textContent?.trim();
      if (!text || !el || el.closest(".sr-only, [hidden], script, style, noscript")) continue;
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      const b = range.getBoundingClientRect();
      if (b.width < 2 || b.height < 2 || b.bottom <= 0 || b.top >= window.innerHeight) continue;
      count += text.split(/\s+/).length;
    }
    return count;
  });
}

test("a vendor's record tabs name what is missing, say who reads notes once, and stay short", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const owner = await appUser("empty-vendor-tabs-owner");
  const wedding = await createWedding(owner, { name: "Empty Vendor Tabs" });
  const vendor = await bareVendor(owner, wedding);
  const viewer = await appUser("empty-vendor-tabs-viewer");
  const added = await adminClient()
    .from("memberships")
    .insert({ wedding_id: wedding, user_id: viewer.id, role: "viewer" });
  if (added.error) throw added.error;

  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [tab, title] of [
    ["events", "No events yet"],
    ["files", "No files yet"],
    ["todos", "No to-dos for Lens Co yet"],
  ] as const) {
    await page.goto(`/app/${wedding}/discover/${vendor}?tab=${tab}`);
    const empty = page.locator('[data-empty="none"]').filter({ hasText: title });
    await expect(empty, tab).toBeVisible();
    expect(await firstScreenWords(page), `words on ${tab}`).toBeLessThanOrEqual(220);
  }

  // The notes form says who can read a note; the empty line does not say it again.
  await page.goto(`/app/${wedding}/discover/${vendor}?tab=notes`);
  await expect(page.getByText("No notes yet.")).toBeVisible();
  await expect(page.getByText(/Everyone (in this workspace|planning with you)/)).toHaveCount(1);
  expect(await firstScreenWords(page), "words on notes").toBeLessThanOrEqual(220);

  // A viewer gets help and no button in the empty To-dos section (Files is for members who manage them).
  await page.context().clearCookies();
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/discover/${vendor}?tab=todos`);
  const todos = page
    .locator('[data-empty="none"]')
    .filter({ hasText: "No to-dos for Lens Co yet" });
  await expect(todos).toBeVisible();
  await expect(todos.locator("a, button")).toHaveCount(0);
});

// RF-05C and RF-08A on the Guests pages: one action each, help only where the form is on the page,
// and each caveat said once.
async function guestPageOverflow(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test("the guest list's empty states say what is missing, with one way forward at most", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const owner = await appUser("empty-guests-owner");
  const wedding = await createWedding(owner, { name: "Empty Guests" });
  await signInViaUi(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/app/${wedding}/guests`);
    const none = page.getByTestId("guest-empty");
    await expect(none, `no guests at ${width}`).toHaveAttribute("data-empty", "none");
    await expect(none).toContainText("No guests yet");
    // One line of help, then exactly one way forward: the import (Add is in the heading).
    await expect(none.locator("p")).toHaveCount(2);
    await expect(none.locator("a, button")).toHaveCount(1);
    await expect(none.getByRole("link", { name: "Import a spreadsheet" })).toBeVisible();
    expect(await guestPageOverflow(page)).toBeLessThanOrEqual(0);
  }

  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);

  // Everyone archived: help only, no button (the archive link is already in the toolbar).
  const made = await owner.client.rpc("create_guest", {
    p_wedding: wedding,
    p_guest: { name: "Ada Example" },
  });
  if (made.error) throw made.error;
  const archived = await adminClient()
    .from("guests")
    .update({ archived_at: new Date().toISOString() })
    .eq("wedding_id", wedding);
  if (archived.error) throw archived.error;
  await page.goto(`/app/${wedding}/guests?layout=list`);
  const removed = page.getByTestId("guest-empty");
  await expect(removed).toContainText("No guests on the list");
  await expect(removed.locator("a, button")).toHaveCount(0);
  await expect(removed.locator("p").nth(1)).toContainText("Restore someone from the archive");
});

test("a viewer has no guest list, so no empty state and no button", async ({ page }) => {
  const owner = await appUser("empty-guests-view-owner");
  const wedding = await createWedding(owner, { name: "Empty Guests Viewer" });
  const viewer = await appUser("empty-guests-viewer");
  const added = await adminClient()
    .from("memberships")
    .insert({ wedding_id: wedding, user_id: viewer.id, role: "viewer" });
  if (added.error) throw added.error;
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/guests`);
  await expect(page.getByRole("main")).toContainText("limited to the workspace owner and partner");
  await expect(page.getByTestId("guest-empty")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Import a spreadsheet" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add a guest" })).toHaveCount(0);
});

test("invitations, emails and a guest's history name what is missing and keep to one action", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const owner = await appUser("empty-guest-tools");
  const wedding = await createWedding(owner, { name: "Empty Guest Tools" });
  await signInViaUi(page, owner);

  // No events yet: invitations and emails each offer Add your first event, which opens the tray.
  for (const path of ["guests/invitations", "guests/messages"]) {
    await page.goto(`/app/${wedding}/${path}`);
    const empty = page.locator('[data-empty="none"]').filter({ hasText: "No events yet" });
    await expect(empty, path).toBeVisible();
    await expect(empty.locator("a, button"), path).toHaveCount(1);
    await empty.getByRole("link", { name: "Add your first event" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
  }

  // An event with no invitations, and a mailbox with nothing to review: help only.
  const event = await owner.client.rpc("create_event", {
    p_wedding: wedding,
    p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12" },
  });
  if (event.error) throw event.error;
  await page.goto(`/app/${wedding}/guests/invitations`);
  const bare = page
    .locator('[data-empty="none"]')
    .filter({ hasText: "No invitations for this event yet" });
  await expect(bare).toBeVisible();
  await expect(bare.locator("a, button")).toHaveCount(0);
  await expect(bare).toContainText("Use Invite guests above");

  await page.goto(`/app/${wedding}/guests/messages`);
  const waiting = page.locator('[data-empty="none"]').filter({ hasText: "No emails waiting" });
  await expect(waiting).toBeVisible();
  await expect(waiting.locator("a, button")).toHaveCount(0);

  // The no-reply-link note is behind its Info button, and "Email sending isn't set up" is said once.
  const main = page.getByRole("main");
  await expect(main).not.toContainText("a reply link is shown only once");
  await page.getByRole("button", { name: "Why the emails have no reply link" }).click();
  await expect(main).toContainText("A reply link is shown only once");
  await expect(main.getByText("Email sending isn't set up")).toHaveCount(0);

  // A guest nobody has answered for.
  const guest = await owner.client.rpc("create_guest", {
    p_wedding: wedding,
    p_guest: { name: "Ada Example" },
  });
  if (guest.error) throw guest.error;
  await page.goto(`/app/${wedding}/guests/${guest.data as string}`);
  const history = page.locator('[data-empty="none"]').filter({
    hasText: "No answers have changed yet",
  });
  await expect(history).toBeVisible();
  await expect(history.locator("a, button")).toHaveCount(0);
});

test("the bulk-links heading and first question no longer repeat that nothing is sent", async ({
  page,
}) => {
  const owner = await appUser("copy-bulk-links");
  const wedding = await createWedding(owner, { name: "Bulk Copy" });
  const event = await owner.client.rpc("create_event", {
    p_wedding: wedding,
    p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12" },
  });
  if (event.error) throw event.error;
  const guest = await owner.client.rpc("create_guest", {
    p_wedding: wedding,
    p_guest: { name: "Ada Example" },
  });
  if (guest.error) throw guest.error;
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/guests/invitations/bulk`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  // The heading's line and the first question no longer repeat the consequence.
  await expect(main).not.toContainText("nothing is sent");
  await expect(main).not.toContainText("Nothing is sent.");
});
