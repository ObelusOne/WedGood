import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// RD-07A: the sectioned guest website editor and the two-step publication review. Drives the real
// app against the real local Supabase stack, with synthetic names only.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for website editor specs");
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

async function rpc<T>(user: TestUser, fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await user.client.rpc(fn, args);
  if (r.error) throw new Error(`${fn}: ${r.error.message}`);
  return r.data as T;
}

const sections = (page: Page) => page.getByRole("navigation", { name: "Website sections" });
const openSection = (page: Page, name: string) =>
  sections(page).getByRole("button", { name }).click();
const bar = (page: Page) => page.getByRole("region", { name: "Draft actions" });
const status = (page: Page) => page.getByTestId("draft-status");

async function save(page: Page) {
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/website")),
    bar(page).getByRole("button", { name: "Save draft" }).click(),
  ]);
}

/** True when the element's centre really hits the element (nothing floats over it). */
async function reachable(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return hit !== null && (hit === el || el.contains(hit));
  });
}

async function seedWedding(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: "Alex & Morgan", date: "2027-06-12" });
  const events: Record<string, string> = {};
  for (const [key, name, kind, localDate] of [
    ["ceremony", "Ceremony", "ceremony", "2027-06-12"],
    ["dinner", "Rehearsal dinner", "rehearsal", "2027-06-11"],
    ["brunch", "Farewell brunch", "other", "2027-06-13"],
  ] as const) {
    events[key] = await rpc<string>(owner, "create_event", {
      p_wedding: wedding,
      p_event: { name, kind, localDate },
    });
  }
  return { owner, wedding, events };
}

test("one draft across sections: dirty state, nothing lost, and an invalid section opens", async ({
  page,
}) => {
  const { owner, wedding } = await seedWedding("site-sections");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/website`);

  // Eight named sections, Basics first, with Save draft in reach and Preview waiting on a first save.
  const names = (await sections(page).getByRole("button").allInnerTexts()).map((t) => t.trim());
  expect(names).toEqual([
    "Basics",
    "Photos",
    "Events",
    "Travel",
    "Story",
    "FAQs",
    "Registry",
    "Appearance",
  ]);
  await expect(sections(page).getByRole("button", { name: "Basics" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(status(page)).toHaveText("Not saved yet.");
  await expect(bar(page).getByRole("button", { name: "Preview" })).toBeDisabled();
  await expect(bar(page).getByText("Preview opens after the first save.")).toBeVisible();

  // Typing marks the draft unsaved; moving between sections keeps every value.
  await page.getByLabel(/^Title/).fill("Alex & Morgan");
  await expect(status(page)).toHaveText("Unsaved changes.");
  await openSection(page, "Story");
  await page.getByLabel("Our story").fill("We met at a bakery.");
  await openSection(page, "Registry");
  await page.getByLabel(/^Registry name 1/).fill("Gifts");
  await page.getByLabel(/^Registry link 1/).fill("javascript:alert(1)");
  await openSection(page, "Basics");
  await expect(page.getByLabel(/^Title/)).toHaveValue("Alex & Morgan");
  await openSection(page, "Story");
  await expect(page.getByLabel("Our story")).toHaveValue("We met at a bakery.");

  // Closing the tab with unsaved changes asks first; a clean draft does not.
  const asksFirst = () =>
    page.evaluate(() => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
  expect(await asksFirst()).toBe(true);

  // A section with a problem opens by itself, names the problem and puts focus on the field.
  await openSection(page, "Basics");
  await save(page);
  await expect(
    page.getByRole("alert").filter({ hasText: "Please check the highlighted" }),
  ).toBeVisible();
  await expect(sections(page).getByRole("button", { name: "Registry" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(sections(page).getByRole("button", { name: /Registry.*1 problem/ })).toBeVisible();
  await expect(page.getByText("1 problem in:")).toBeVisible();
  await expect(page.getByLabel(/^Registry name 1/)).toBeFocused();
  await expect(page.getByText("Links must start with https://")).toBeVisible();
  // Nothing typed was lost, and it still counts as unsaved.
  await expect(status(page)).toHaveText("Unsaved changes.");
  expect(await asksFirst()).toBe(true);
  await expect(page.getByLabel(/^Registry link 1/)).toHaveValue("javascript:alert(1)");
  await openSection(page, "Basics");
  await expect(page.getByLabel(/^Title/)).toHaveValue("Alex & Morgan");

  // Fixing it saves one draft covering every section.
  await openSection(page, "Registry");
  await page.getByLabel(/^Registry link 1/).fill("https://shop.example.com/alex");
  await save(page);
  await expect(status(page)).toHaveText("Draft saved.");
  await expect(bar(page).getByRole("link", { name: "Preview" })).toBeVisible();
  expect(await asksFirst()).toBe(false);
  await page.reload();
  await expect(page.getByLabel(/^Title/)).toHaveValue("Alex & Morgan");
  await expect(status(page)).toHaveText("Draft saved earlier.");
  await openSection(page, "Story");
  await expect(page.getByLabel("Our story")).toHaveValue("We met at a bakery.");
  await openSection(page, "Registry");
  await expect(page.getByLabel(/^Registry name 1/)).toHaveValue("Gifts");

  // The Preview link leaves a page being edited alone: unsaved work opens it in a new tab.
  await openSection(page, "Basics");
  await page.getByLabel("Tagline").fill("Typing…");
  await expect(bar(page).getByText("Preview shows your last saved draft.")).toBeVisible();
  await expect(bar(page).getByRole("link", { name: /Preview/ })).toHaveAttribute(
    "target",
    "_blank",
  );
});

test("a save made from a stale window is refused, keeps the typing and stays unsaved", async ({
  page,
  browser,
}) => {
  const { owner, wedding } = await seedWedding("site-stale");
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/website`);
  await page.getByLabel(/^Title/).fill("First title");
  await save(page);
  await expect(status(page)).toHaveText("Draft saved.");

  // A second window opens the saved draft, then the first window saves again.
  const other = await browser.newContext();
  const second = await other.newPage();
  await signInViaUi(second, owner);
  await second.goto(`/app/${wedding}/website`);
  await page.getByLabel(/^Title/).fill("Second title");
  await save(page);
  await expect(status(page)).toHaveText("Draft saved.");

  await second.getByLabel(/^Title/).fill("Stale edit");
  await save(second);
  await expect(second.getByText(/changed in another window/).first()).toBeVisible();
  await expect(status(second)).toHaveText("Unsaved changes.");
  await expect(second.getByLabel(/^Title/)).toHaveValue("Stale edit");
  // Reloading shows the latest draft; nothing from the stale window was written.
  await second.reload();
  await expect(second.getByLabel(/^Title/)).toHaveValue("Second title");
  await other.close();
});

test("Save draft and Preview stay reachable in every section at 320 and 1280", async ({ page }) => {
  const { owner, wedding } = await seedWedding("site-reach");
  await rpc(owner, "save_site_draft", {
    p_wedding: wedding,
    p_expected_version: 0,
    p_draft: { template: "classic", title: "Alex & Morgan", faq: [], registry: [], events: [] },
  });
  await signInViaUi(page, owner);
  for (const [width, height] of [
    [320, 640],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${wedding}/website`);
    for (const name of ["Basics", "Events", "Travel", "Story", "FAQs", "Registry", "Appearance"]) {
      await openSection(page, name);
      for (const where of ["start", "middle", "end"] as const) {
        // Positions inside the editor: the publication review below it has its own controls.
        await page.evaluate((w) => {
          const form = document.querySelector<HTMLElement>("[data-testid=site-form]");
          if (!form) throw new Error("editor missing");
          const top = form.getBoundingClientRect().top + window.scrollY;
          const target =
            w === "start"
              ? top - 100
              : w === "middle"
                ? top + form.offsetHeight / 2 - innerHeight / 2
                : top + form.offsetHeight - innerHeight / 2;
          window.scrollTo(0, Math.max(0, target));
        }, where);
        await expect(
          await reachable(bar(page).getByRole("button", { name: "Save draft" })),
          `${width}px ${name} ${where}: Save draft`,
        ).toBe(true);
        await expect(
          await reachable(bar(page).getByRole("link", { name: "Preview" })),
          `${width}px ${name} ${where}: Preview`,
        ).toBe(true);
      }
    }
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${width}px overflow`).toBeLessThanOrEqual(0);
  }
});

test("the editor has no section taller than a few screens at 390px and passes axe", async ({
  page,
}) => {
  const { owner, wedding } = await seedWedding("site-height");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/website`);
  // The first screen reaches the first working field, not an explanation.
  // Title is the first field and is not under the draft bar or the bottom navigation.
  expect(await reachable(page.getByLabel(/^Title/)), "Title is reachable on the first screen").toBe(
    true,
  );
  for (const name of ["Basics", "Events", "Travel", "Story", "FAQs", "Registry"]) {
    await openSection(page, name);
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    // The review, publish and appearance cards come after the editor, so this is a loose ceiling
    // that still fails if every section's fields return to one long form (about 6,300px before).
    expect(height, `${name} page height`).toBeLessThan(5200);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((v) => `${name}: ${v.id}`)).toEqual([]);
  }
});

test("review audience and content separately, then publish and take down", async ({
  page,
  browser,
}) => {
  const { owner, wedding, events } = await seedWedding("site-review");
  const guest = await rpc<string>(owner, "create_guest", {
    p_wedding: wedding,
    p_guest: { name: "Example Guest" },
  });
  const raw = randomBytes(32).toString("base64url");
  await rpc(owner, "create_invitations", {
    p_wedding: wedding,
    p_event_id: events.dinner,
    p_groups: [{ guestIds: [guest], householdId: null }],
    p_plus_one_quota: 0,
    p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    p_token_hashes: [createHash("sha256").update(raw).digest("hex")],
    p_idempotency_key: `key-${randomUUID()}`,
  });
  const slug = `rv-${randomUUID().slice(0, 8)}`;
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/website`);

  // Before any draft there is nothing to review or publish.
  await expect(
    page.getByText("Save your first draft to unlock the preview and publishing."),
  ).toBeVisible();
  await expect(page.getByTestId("audience-review")).toHaveCount(0);

  await page.getByLabel(/^Title/).fill("Alex & Morgan");
  await openSection(page, "Events");
  const ceremony = page.getByRole("group", { name: "Ceremony" });
  await ceremony.getByLabel("Who can see it").selectOption("public");
  await ceremony.getByLabel("Time").fill("4 pm");
  await ceremony.getByLabel("Where").fill("The Garden");
  const dinner = page.getByRole("group", { name: "Rehearsal dinner" });
  await dinner.getByLabel("Who can see it").selectOption("invited");
  // Typed into an event that stays off the website: it must never be stored or shown.
  const brunch = page.getByRole("group", { name: "Farewell brunch" });
  await brunch.getByLabel("Time").fill("SECRET-HIDDEN-TIME");
  await save(page);
  await expect(status(page)).toHaveText("Draft saved.");

  // Audience: public, invited-only and left-off events, each under its own label.
  const audience = page.getByTestId("audience-review");
  await expect(audience.getByText("Anyone with the web address")).toBeVisible();
  await expect(audience.getByText("Ceremony")).toBeVisible();
  await expect(audience.getByText("4 pm · The Garden")).toBeVisible();
  await expect(audience.getByText("Shown with an invitation link")).toBeVisible();
  await expect(audience.getByText("Rehearsal dinner")).toBeVisible();
  await expect(audience.getByText("Not on the website")).toBeVisible();
  await expect(audience.getByText("Farewell brunch")).toBeVisible();
  await expect(audience.getByText("The date is hidden on purpose.")).toBeVisible();

  // Content is its own review, saying what will not appear.
  const content = page.getByTestId("content-review");
  await expect(content.getByText("None. Our story won't appear.")).toBeVisible();
  await expect(content.getByText("None. This section won't appear.").first()).toBeVisible();
  await expect(
    page.getByTestId("review-checks").getByText(/Rehearsal dinner has no time or place/),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "1. Who will see what" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "2. What the page says" })).toBeVisible();

  // Unsaved work blocks Publish, and a Change link opens the section without losing it.
  await openSection(page, "Basics");
  await page.getByLabel("Tagline").fill("Unsaved tagline");
  await expect(page.getByRole("button", { name: "Publish website" })).toBeDisabled();
  await expect(
    page.getByText(/You have unsaved changes\. This review and Publish use the saved draft/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Change who sees events" }).click();
  await expect(sections(page).getByRole("button", { name: "Events" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.getByRole("heading", { name: "Events", level: 3 })).toBeFocused();
  await openSection(page, "Basics");
  await expect(page.getByLabel("Tagline")).toHaveValue("Unsaved tagline");
  await save(page);
  await expect(status(page)).toHaveText("Draft saved.");
  await expect(page.getByRole("button", { name: "Publish website" })).toBeEnabled();

  // Each review needs its own confirmation.
  await page.getByLabel(/^Web address/).fill(slug);
  await page.getByRole("checkbox", { name: /I.ve checked who can see each part/ }).check();
  await page.getByRole("button", { name: "Publish website" }).click();
  await expect(
    page.getByText("Please confirm that you want this page to be public.").first(),
  ).toBeVisible();
  await expect(page.getByText("Please confirm you've checked who can see each part.")).toHaveCount(
    0,
  );
  const anon = await browser.newContext();
  const visitor = await anon.newPage();
  expect((await visitor.goto(`/w/${slug}`))?.status()).toBe(404);

  await page.getByLabel(/^Web address/).fill(slug);
  await page.getByRole("checkbox", { name: /I.ve checked who can see each part/ }).check();
  await page.getByRole("checkbox", { name: /I.ve previewed the saved draft/ }).check();
  await page.getByRole("button", { name: "Publish website" }).click();
  await expect(page.getByText(/Published\. Your website is now public/)).toBeVisible();

  // What each recipient receives: public sees only public content; the invitation adds its event;
  // nothing typed into the left-off event exists anywhere.
  await visitor.goto(`/w/${slug}`);
  await expect(visitor.getByText("The Garden")).toBeVisible();
  expect(await visitor.content()).not.toContain("Rehearsal dinner");
  expect(await visitor.content()).not.toContain("Farewell brunch");
  expect(await visitor.content()).not.toContain("SECRET-HIDDEN-TIME");
  await visitor.goto(`/w/${slug}/invite/${raw}`);
  await expect(visitor.getByRole("heading", { name: "Rehearsal dinner" })).toBeVisible();
  expect(await visitor.content()).not.toContain("Farewell brunch");
  expect(await visitor.content()).not.toContain("SECRET-HIDDEN-TIME");
  const stored = await withSuperuser((db) =>
    db.query<{ draft: unknown; published: unknown }>(
      "select draft, published from public.wedding_sites where wedding_id = $1",
      [wedding],
    ),
  );
  expect(JSON.stringify(stored.rows[0])).not.toContain("SECRET-HIDDEN-TIME");

  // Taking it down names what stops, what stays, and asks once.
  const down = page.getByRole("region", { name: "Take the website down" });
  await expect(down.getByText(/RSVP links keep working/)).toBeVisible();
  await down.getByRole("button", { name: "Unpublish website" }).click();
  await expect(
    page.getByText("Please confirm that you want to take the website down."),
  ).toBeVisible();
  expect((await visitor.goto(`/w/${slug}`))?.status()).toBe(200);
  await down.getByRole("checkbox").check();
  await down.getByRole("button", { name: "Unpublish website" }).click();
  await expect(page.getByText("Unpublished", { exact: true })).toBeVisible();
  expect((await visitor.goto(`/w/${slug}`))?.status()).toBe(404);
  await expect(page.getByLabel("Tagline")).toHaveValue("Unsaved tagline");
  await anon.close();
});

test("an editor with plan and guest access sees the review but not the publish controls", async ({
  page,
}) => {
  const { owner, wedding } = await seedWedding("site-restricted");
  const editor = await appUser("site-editor");
  await rpc(owner, "save_site_draft", {
    p_wedding: wedding,
    p_expected_version: 0,
    p_draft: { template: "classic", title: "Alex & Morgan", faq: [], registry: [], events: [] },
  });
  // The same mechanism the grants specs use: an editor member, then two areas opened by the owner.
  const membership = await withSuperuser(
    async (db) =>
      (
        await db.query<{ id: string }>(
          "insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'editor') returning id",
          [wedding, editor.id],
        )
      ).rows[0]?.id,
  );
  const members = await rpc<Array<{ membership_id: string; version: number }>>(
    owner,
    "list_members",
    { p_wedding: wedding },
  );
  const row = members.find((m) => m.membership_id === membership);
  await rpc(owner, "set_editor_grants", {
    p_membership: membership,
    p_areas: ["plan", "guests"],
    p_expected_version: row?.version,
  });

  await signInViaUi(page, editor);
  await page.goto(`/app/${wedding}/website`);
  await expect(page.getByTestId("site-form")).toBeVisible();
  // They can edit and read the review, but publishing and appearance stay with the owner and partner.
  await expect(page.getByTestId("audience-review")).toBeVisible();
  await expect(page.getByTestId("publish-reserved")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Publish/ })).toHaveCount(0);
  await expect(page.getByLabel(/Web address/)).toHaveCount(0);
  await openSection(page, "Appearance");
  await expect(page.getByTestId("guest-theme-reserved")).toBeVisible();
});
