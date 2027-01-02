import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";
import { focusHiddenUnderChrome } from "./focus";

// RD-07D: Settings that say who each choice reaches, one pinned Save per page, role descriptions,
// and read-only access. Drives the real app against the real local Supabase stack (see
// membership.spec.ts).
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for settings reference specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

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

async function join(wedding: string, role: "partner" | "editor" | "viewer", label: string) {
  const user = await appUser(label);
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,$3)", [
      wedding,
      user.id,
      role,
    ]),
  );
  await withSuperuser((db) =>
    db.query("update public.profiles set display_name=$2 where user_id=$1", [
      user.id,
      `${label} person`,
    ]),
  );
  return user;
}

async function signInViaUi(page: Page, user: { email: string }) {
  await page.goto("/sign-in");
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

async function noOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function axeClean(page: Page) {
  // A theme switch fades colours over 150ms; axe would read the blend, not the finished colours.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
}

/** The centre of the control is what a finger reaches: it must resolve to the control itself. */
async function reachable(page: Page, target: Locator) {
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(40);
  const hit = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return top !== null && (el === top || el.contains(top));
  });
  expect(hit, "the centre of the control is covered").toBe(true);
}

const askedBeforeLeaving = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

const saveBar = (page: Page) => page.getByTestId("save-bar");
const saveStatus = (page: Page) => page.getByTestId("save-status");

test("Settings groups its pages and says who each one reaches", async ({ page }) => {
  const owner = await appUser("set-landing");
  const wedding = await createWedding(owner, { name: "Landing Wedding" });
  await signInViaUi(page, owner);

  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${wedding}/settings`);
    const h1 = page.getByRole("heading", { level: 1, name: "Settings" });
    await expect(h1).toBeVisible();
    // The page names the wedding, so a person with several knows which one they are changing.
    await expect(page.getByText("For Landing Wedding.", { exact: false }).first()).toBeVisible();
    const tools = page.getByRole("list", { name: "Settings tools" });
    await expect(tools.getByRole("heading", { level: 2 })).toHaveText([
      "This wedding",
      "People",
      "Just for you",
    ]);
    // Every page keeps its place in the group it belongs to.
    const group = (name: string) =>
      tools
        .locator("section")
        .filter({ has: page.getByRole("heading", { level: 2, name, exact: true }) });
    await expect(group("This wedding").getByRole("link")).toHaveCount(5);
    await expect(group("People").getByRole("link", { name: /People & access/ })).toBeVisible();
    // The group says who sees it once; the Display card does not say it again.
    await expect(group("Just for you")).toContainText(
      "Kept in this browser. Nobody else sees these.",
    );
    await expect(group("Just for you").getByRole("link", { name: /Display/ })).not.toContainText(
      "Just you, in this browser",
    );
    // An owner can change everything, so nothing is marked view only.
    await expect(tools.getByText("View only")).toHaveCount(0);
    for (const link of await tools.getByRole("link").all()) await reachable(page, link);
    // At the very end of the page the last tool and "All workspaces" clear the bottom bar.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await reachable(page, page.getByRole("link", { name: /All workspaces/ }));
    await noOverflow(page);
    await axeClean(page);
    if (width === 390 || width === 1280) {
      await page.screenshot({
        path: `test-results/screenshots/${width}/settings-landing.png`,
        fullPage: true,
      });
    }
  }
});

test("a viewer sees every page that is theirs to read, marked View only, with nothing to save", async ({
  page,
}) => {
  const owner = await appUser("set-ro-owner");
  const wedding = await createWedding(owner, { name: "Read Only Wedding" });
  const viewer = await join(wedding, "viewer", "set-viewer");
  await signInViaUi(page, viewer);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto(`/app/${wedding}/settings`);
  const tools = page.getByRole("list", { name: "Settings tools" });
  for (const name of [
    /Wedding details/,
    /Planning preferences/,
    /Regions/,
    /Reading files/,
    /Forwarding email/,
    /People & access/,
  ]) {
    await expect(tools.getByRole("link", { name })).toContainText("View only");
  }
  // Display is the viewer's own: it changes nothing for anyone else.
  await expect(tools.getByRole("link", { name: /Display/ })).not.toContainText("View only");

  await page.goto(`/app/${wedding}/settings/event`);
  await expect(page.getByLabel("Your name")).toBeDisabled();
  await expect(page.getByLabel("Wedding name")).toBeDisabled();
  await expect(page.getByText("You can view these details.")).toBeVisible();
  await expect(saveBar(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await axeClean(page);

  await page.goto(`/app/${wedding}/settings/planning-preferences`);
  await expect(page.getByLabel("Preferred regions")).toBeDisabled();
  await expect(page.getByText("You can view these preferences.")).toBeVisible();
  await expect(saveBar(page)).toHaveCount(0);

  // The people page tells a viewer who can do what, and offers no way to invite or change anyone.
  await page.goto(`/app/${wedding}/settings/members`);
  await expect(page.getByRole("heading", { level: 1, name: "People and access" })).toBeVisible();
  await expect(page.getByText("Only owners, and partners an owner has allowed")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create invitation" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Save role/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove", exact: true })).toHaveCount(0);
  await expect(
    page.getByText("Reads the plan, budget amounts and checklist. Cannot change anything.").first(),
  ).toBeVisible();
  await noOverflow(page);
  await axeClean(page);
});

test("Wedding details keeps one pinned Save for the whole page and says where changes stand", async ({
  page,
  browser,
}) => {
  const owner = await appUser("set-details");
  const wedding = await createWedding(owner, { name: "Details Wedding" });
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/app/${wedding}/settings/event`);

  await expect(page.getByRole("heading", { level: 1, name: "Wedding details" })).toBeVisible();
  await expect(page.getByTestId("settings-scope")).toHaveAttribute("data-scope", "wedding");
  await expect(page.getByTestId("settings-scope")).toContainText("Shared with this wedding");
  await expect(saveStatus(page)).toHaveText("No changes yet.");
  await expect(saveBar(page)).toContainText("Save keeps every section on this page.");
  expect(await askedBeforeLeaving(page)).toBe(false);

  // The Save stays tapped-in at the top, the middle and the end of a long form.
  const save = saveBar(page).getByRole("button", { name: "Save changes" });
  await reachable(page, save);
  await page.getByLabel("Guest count target").scrollIntoViewIfNeeded();
  await reachable(page, save);
  await page.getByLabel("Your name").scrollIntoViewIfNeeded();
  await reachable(page, save);
  await noOverflow(page);

  // Editing any card marks the one draft unsaved, and closing the tab then asks first.
  await page.getByLabel("Your name").fill("Riley");
  await expect(saveStatus(page)).toHaveText("Unsaved changes.");
  expect(await askedBeforeLeaving(page)).toBe(true);

  // An invalid entry in a later card keeps everything typed, says it was not saved, and lands on it.
  await page.getByLabel("Budget target").fill("lots");
  await save.click();
  await expect(saveStatus(page)).toHaveText("Not saved.");
  await expect(saveBar(page).getByRole("alert")).toContainText("Please check the highlighted");
  await expect(page.getByLabel("Budget target")).toBeFocused();
  await expect(page.getByLabel("Budget target")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Your name")).toHaveValue("Riley");
  await reachable(page, save);
  // The pinned bar must not hide the problem it reports: the field's own message is in view.
  await expect(page.locator("[id$='-error']").filter({ hasText: /\S/ })).toBeVisible();
  const covered = await page.evaluate(() => {
    const input = document.activeElement as HTMLElement;
    const ids = (input.getAttribute("aria-describedby") ?? "").split(" ");
    const bar = document.querySelector("[data-testid=save-bar]")!.getBoundingClientRect();
    return ids.some((id) => {
      const r = document.getElementById(id)?.getBoundingClientRect();
      return r !== undefined && id.endsWith("-error") && r.bottom > bar.top && r.top < bar.bottom;
    });
  });
  expect(covered, "the Save bar covers the field's message").toBe(false);
  await page.screenshot({ path: "test-results/screenshots/320/settings-details-error.png" });

  // Fixing it saves every card together.
  await page.getByLabel("Budget target").fill("25000");
  await page.getByLabel("Guest count target").fill("80");
  await save.click();
  await expect(saveStatus(page)).toHaveText("Saved.");
  expect(await askedBeforeLeaving(page)).toBe(false);
  await page.reload();
  await expect(page.getByLabel("Your name")).toHaveValue("Riley");
  await expect(page.getByLabel("Budget target")).toHaveValue("25000");
  await expect(page.getByLabel("Guest count target")).toHaveValue("80");

  // A second window that opened before the save is refused, and keeps what it typed.
  const stale = await browser.newContext({ storageState: await page.context().storageState() });
  const other = await stale.newPage();
  await other.setViewportSize({ width: 390, height: 844 });
  await other.goto(`/app/${wedding}/settings/event`);
  await page.getByLabel("Your partner's name").fill("Sam");
  await save.click();
  await expect(saveStatus(page)).toHaveText("Saved.");
  await other.getByLabel("Location").fill("Napa");
  await other.getByRole("button", { name: "Save changes" }).click();
  await expect(saveStatus(other)).toHaveText("Not saved.");
  await expect(saveBar(other).getByRole("alert")).toContainText("Someone updated these details");
  await expect(other.getByLabel("Location")).toHaveValue("Napa");
  await stale.close();

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  await expect(saveStatus(page)).toHaveText("No changes yet.");
  await axeClean(page);
  await noOverflow(page);
});

test("Planning preferences use the same pinned Save and keep typing after an invalid entry", async ({
  page,
}) => {
  const owner = await appUser("set-prefs");
  const wedding = await createWedding(owner, { name: "Prefs Wedding" });
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/settings/planning-preferences`);

  await expect(page.getByTestId("settings-scope")).toHaveAttribute("data-scope", "wedding");
  await expect(saveStatus(page)).toHaveText("No changes yet.");
  const save = saveBar(page).getByRole("button", { name: "Save preferences" });
  await reachable(page, save);

  await page.getByLabel("Priorities and non-negotiables").fill("Garden dinner");
  await expect(saveStatus(page)).toHaveText("Unsaved changes.");
  expect(await askedBeforeLeaving(page)).toBe(true);
  await page.getByLabel("Maximum travel time").fill("900");
  await save.click();
  await expect(saveStatus(page)).toHaveText("Not saved.");
  await expect(page.getByText("Enter a whole number from 1 to 720.")).toBeVisible();
  await expect(page.getByLabel("Priorities and non-negotiables")).toHaveValue("Garden dinner");

  await page.getByLabel("Maximum travel time").fill("90");
  await save.click();
  await expect(saveStatus(page)).toHaveText("Planning preferences saved.");
  await reachable(page, save);
  await noOverflow(page);
  await axeClean(page);
  await page.reload();
  await expect(page.getByLabel("Priorities and non-negotiables")).toHaveValue("Garden dinner");
});

// RF-08B: tabbing down a form scrolls each field clear of the pinned Save bar and the phone bar,
// on a phone and at 200% zoom of a 1280×800 window.
test("tabbing through Planning preferences never hides a field under the pinned Save", async ({
  page,
}) => {
  const owner = await appUser("set-focus");
  const wedding = await createWedding(owner, { name: "Focus Wedding" });
  await signInViaUi(page, owner);
  for (const size of [
    { width: 390, height: 844 },
    { width: 640, height: 400 },
  ]) {
    await page.setViewportSize(size);
    await page.goto(`/app/${wedding}/settings/planning-preferences`);
    await expect(saveBar(page)).toBeVisible();
    expect(await focusHiddenUnderChrome(page, 30), `${size.width}×${size.height}`).toEqual([]);
  }
});

test("Display says which choice follows the browser and which belongs to one wedding", async ({
  page,
}) => {
  const owner = await appUser("set-display");
  const first = await createWedding(owner, { name: "First Wedding" });
  const second = await createWedding(owner, { name: "Second Wedding" });
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto(`/app/${first}/settings/display`);
  const scopes = page.getByTestId("settings-scope");
  // Said once under the heading for everything that follows the browser (appearance and
  // celebrations), and once more for the one choice that belongs to this wedding (RF-08A).
  await expect(scopes).toHaveCount(2);
  await expect(scopes.nth(0)).toHaveAttribute("data-scope", "browser");
  await expect(scopes.nth(0)).toContainText("every wedding you open in this browser");
  await expect(scopes.nth(1)).toHaveAttribute("data-scope", "browser-wedding");
  await expect(scopes.nth(1)).toContainText("For First Wedding.");
  await expect(scopes.nth(1)).toContainText("this wedding only");
  // The long form is behind an Info button, and the label stays in plain sight.
  const info = scopes
    .nth(0)
    .getByRole("button", { name: /What “Just you, in this browser” means/ });
  await expect(info).toHaveAttribute("aria-expanded", "false");
  await expect(scopes.nth(0).getByText("every wedding you open in this browser")).toBeHidden();
  await info.click();
  await expect(scopes.nth(0).getByText("every wedding you open in this browser")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(info).toBeFocused();
  await expect(scopes.nth(0).getByText("every wedding you open in this browser")).toBeHidden();
  await axeClean(page);
  await noOverflow(page);
  await page.screenshot({
    path: "test-results/screenshots/390/settings-display.png",
    fullPage: true,
  });

  // The list view is this wedding's: the other keeps its usual view.
  await page.getByLabel(/^Table/).check();
  await page.getByRole("button", { name: "Save default view" }).click();
  await expect(page.getByRole("region", { name: "Default view" }).getByRole("status")).toHaveText(
    "Saved. Lists now open as: Table.",
  );
  await page.goto(`/app/${second}/settings/display`);
  await expect(page.getByTestId("settings-scope").nth(1)).toContainText("For Second Wedding.");
  await expect(page.getByLabel(/Each page’s usual view/)).toBeChecked();

  // Each appearance applies at once, with nothing to save, and follows the person to the other wedding.
  const html = page.locator("html");
  for (const [radio, theme] of [
    [/^Dark/, "dark"],
    [/^Light/, "light"],
    [/^Match this device/, "system"],
    [/^Dark/, "dark"],
  ] as const) {
    await page.getByRole("radio", { name: radio }).check();
    await expect(html).toHaveAttribute("data-theme", theme);
    await expect(page.getByRole("button", { name: "Save default view" })).toBeEnabled();
  }
  await axeClean(page);
  await page.goto(`/app/${first}/settings/display`);
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("radio", { name: /^Dark/ })).toBeChecked();
  await expect(page.getByLabel(/^Table/)).toBeChecked();
  await axeClean(page);
});

test("People and access describes each role, keeps invitations and revocation, and guards the last owner", async ({
  page,
}) => {
  const owner = await appUser("set-people");
  const wedding = await createWedding(owner, { name: "People Wedding" });
  await join(wedding, "partner", "set-partner");
  await join(wedding, "editor", "set-editor");
  await signInViaUi(page, owner);

  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${wedding}/settings/members`);
    await expect(page.getByRole("heading", { level: 1, name: "People and access" })).toBeVisible();
    await expect(page.getByTestId("settings-scope")).toHaveAttribute("data-scope", "wedding");
    await expect(page.getByRole("heading", { name: "Members (3)" })).toBeVisible();
    await noOverflow(page);
    await axeClean(page);
    if (width !== 320) {
      await page.screenshot({
        path: `test-results/screenshots/${width}/settings-people.png`,
        fullPage: true,
      });
    }
  }

  // Each person's card says what their role means, in the words the invitation form uses.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText("set-partner person", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Plans every part of the wedding and can publish the guest website.").first(),
  ).toBeVisible();
  await expect(
    page.getByText("Reads the plan, budget amounts and checklist. Changes only the areas").first(),
  ).toBeVisible();

  // The guide lists all four, and opens and closes by keyboard.
  const guide = page.getByTestId("role-guide");
  const summary = guide.getByText("What each role can do");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(guide.getByRole("term")).toHaveText([
    "Owner",
    "Partner",
    "Planner / editor",
    "Family / viewer",
  ]);
  await page.keyboard.press("Enter");
  await expect(guide.getByRole("term").first()).toBeHidden();

  // The invitation form explains the role it is about to give, and follows the choice.
  const role = page.getByLabel("Role", { exact: true });
  await expect(page.locator("#invite-role-description")).toContainText("Plans every part");
  await role.selectOption("viewer");
  await expect(page.locator("#invite-role-description")).toContainText("Cannot change anything");
  await expect(role).toHaveAccessibleDescription(/Cannot change anything/);
  await page.getByLabel("Their email address").fill(`invited-${randomUUID()}@example.test`);
  await page.getByRole("button", { name: "Create invitation" }).click();
  await expect(page.getByLabel("Invitation link")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Waiting invitations (1)" })).toBeVisible();

  // Revoking takes the invitation back at once.
  await page.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByRole("heading", { name: "Waiting invitations (0)" })).toBeVisible();

  // A role change names the person it is for, and the owner's own row keeps the last-owner guard.
  await expect(
    page.getByRole("button", { name: "Save role for set-partner person" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save role for set-editor person" }).click();
  await expect(page.getByText("Role updated.")).toBeVisible();
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await page.getByRole("button", { name: "Yes, leave" }).click();
  await expect(page.locator('main [role="alert"]')).toContainText("at least one owner");
});

// RF-02C and RF-08A: Settings and Share draw their section headings as plain text, never in a card,
// and say who sees a choice once.
test("Settings sections are plain headings and each page says who it reaches once", async ({
  page,
}) => {
  const owner = await appUser("set-plain");
  const wedding = await createWedding(owner, { name: "Plain Wedding" });
  await signInViaUi(page, owner);

  const boxed = () =>
    page.evaluate(() => {
      const named = [...document.querySelectorAll("main section[aria-labelledby]")];
      return named
        .filter((el) => {
          const style = getComputedStyle(el);
          return parseFloat(style.borderTopWidth) > 0 || style.boxShadow !== "none";
        })
        .map((el) => el.getAttribute("aria-labelledby"));
    });

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of [
      "settings/event",
      "settings/planning-preferences",
      "settings/display",
      "settings/members",
      "share",
    ]) {
      await page.goto(`/app/${wedding}/${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await boxed(), `${path} at ${width}: a section is drawn as a card`).toEqual([]);
    }
  }

  // Wedding details: the page header holds the sentence, the note says who sees it, once.
  await page.goto(`/app/${wedding}/settings/event`);
  await expect(page.getByTestId("settings-scope")).toHaveCount(1);
  await expect(page.getByText("Leave anything blank until you know it.")).toHaveCount(1);
  await expect(page.getByText("feed your checklist, events and countdown")).toHaveCount(0);
  // Planning preferences repeat nothing the header already says.
  await page.goto(`/app/${wedding}/settings/planning-preferences`);
  await expect(page.getByText("checked against these")).toHaveCount(1);
  // People and access: guest totals say what is shared; what they leave out is behind Info.
  await page.goto(`/app/${wedding}/settings/members`);
  const totals = page.getByTestId("share-totals");
  await expect(totals.getByText("Totals only: never names")).toBeHidden();
  await totals.getByRole("button", { name: "What guest totals leave out" }).click();
  await expect(totals.getByText("Totals only: never names")).toBeVisible();
});
