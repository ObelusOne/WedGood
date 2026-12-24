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

// Drives the real app against the real local Supabase stack (see membership.spec.ts).
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for website specs");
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

/** Opens one editor section; all of them belong to the same saved draft. */
async function openSection(page: Page, name: string) {
  await page
    .getByRole("navigation", { name: "Website sections" })
    .getByRole("button", { name })
    .click();
}

async function rpc<T>(user: TestUser, fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await user.client.rpc(fn, args);
  if (r.error) throw new Error(`${fn}: ${r.error.message}`);
  return r.data as T;
}

async function seedInvitation(owner: TestUser, wedding: string, event: string, guest: string) {
  const raw = randomBytes(32).toString("base64url");
  await rpc(owner, "create_invitations", {
    p_wedding: wedding,
    p_event_id: event,
    p_groups: [{ guestIds: [guest], householdId: null }],
    p_plus_one_quota: 0,
    p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    p_token_hashes: [createHash("sha256").update(raw).digest("hex")],
    p_idempotency_key: `key-${randomUUID()}`,
  });
  return raw;
}

test("write, preview, publish, share with an invitation, then unpublish", async ({
  page,
  browser,
}) => {
  const owner = await appUser("site-flow");
  const wedding = await createWedding(owner, { name: "Alex & Morgan" });
  const ceremony = await rpc<string>(owner, "create_event", {
    p_wedding: wedding,
    p_event: { name: "Ceremony", kind: "ceremony", localDate: "2027-06-12" },
  });
  const dinner = await rpc<string>(owner, "create_event", {
    p_wedding: wedding,
    p_event: { name: "Rehearsal dinner", kind: "rehearsal", localDate: "2027-06-11" },
  });
  const guest = await rpc<string>(owner, "create_guest", {
    p_wedding: wedding,
    p_guest: { name: "Example Guest" },
  });
  const token = await seedInvitation(owner, wedding, dinner, guest);
  const slug = `e2e-${randomUUID().slice(0, 8)}`;
  void ceremony;

  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/website`);
  await expect(page.getByRole("heading", { level: 1, name: "Guest website" })).toBeVisible();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  await expect(page.getByText("Save your first draft")).toBeVisible();

  // Invalid input is explained and nothing typed is lost.
  await page.getByLabel(/^Title/).fill("Alex & Morgan");
  await openSection(page, "Registry");
  await page.getByLabel(/^Registry name 1/).fill("Gifts");
  await page.getByLabel(/^Registry link 1/).fill("javascript:alert(1)");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Please check the highlighted details.")).toBeVisible();
  await expect(page.getByText("Links must start with https://")).toBeVisible();
  await expect(page.getByLabel(/^Registry name 1/)).toHaveValue("Gifts");

  // A valid draft, including markup that must render as plain text.
  await page.getByLabel(/^Registry link 1/).fill("https://shop.example.com/alex-morgan");
  await openSection(page, "Basics");
  await page.getByLabel("Tagline").fill("We're getting married");
  await page.getByLabel("Date to show").fill("2027-06-12");
  await openSection(page, "Story");
  await page.getByLabel("Our story").fill("We met at a bakery <script>window.__pwned=1</script>.");
  await openSection(page, "FAQs");
  await page.getByLabel(/^Question 1/).fill("Is there parking?");
  await page.getByLabel(/^Answer 1/).fill("Yes, on site.");
  await openSection(page, "Events");
  const ceremonyGroup = page.getByRole("group", { name: "Ceremony" });
  await ceremonyGroup.getByLabel("Who can see it").selectOption("public");
  await ceremonyGroup.getByLabel("Time").fill("4 pm");
  const dinnerGroup = page.getByRole("group", { name: "Rehearsal dinner" });
  await dinnerGroup.getByLabel("Who can see it").selectOption("invited");
  await dinnerGroup.getByLabel("Where").fill("The Garden Room");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText(/Draft saved/)).toBeVisible();

  // Saved is not public.
  const anon = await browser.newContext();
  const visitor = await anon.newPage();
  expect((await visitor.goto(`/w/${slug}`))?.status()).toBe(404);

  // Owner preview shows everything, labelled as a draft.
  await page
    .getByRole("region", { name: "Draft actions" })
    .getByRole("link", { name: "Preview" })
    .click();
  await expect(page.getByText(/Draft preview/)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Alex & Morgan" })).toBeVisible();
  await expect(page.getByText("The Garden Room")).toBeVisible();
  await expect(page.getByText("Shared with invited guests only.")).toBeVisible();
  await expect(page.getByText("<script>window.__pwned=1</script>", { exact: false })).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned),
  ).toBeUndefined();
  // Preview needs a session: the same URL signed out is sent to sign-in.
  const signedOut = await anon.newPage();
  await signedOut.goto(`/app/${wedding}/website/preview`);
  await expect(signedOut).toHaveURL(/sign-in/);
  await signedOut.close();

  // Publishing needs both reviews confirmed and a valid address.
  await page.goto(`/app/${wedding}/website`);
  await page.getByLabel(/^Web address/).fill("Bad Address!");
  await page.getByRole("button", { name: "Publish website" }).click();
  await expect(page.getByText("Please confirm both reviews before publishing.")).toBeVisible();
  await expect(
    page.getByText("Please confirm you've checked who can see each part."),
  ).toBeVisible();
  await expect(
    page.getByText("Please confirm that you want this page to be public."),
  ).toBeVisible();
  const audienceOk = page.getByRole("checkbox", { name: /I.ve checked who can see each part/ });
  const contentOk = page.getByRole("checkbox", { name: /I.ve previewed the saved draft/ });
  await page.getByLabel(/^Web address/).fill("Bad Address!");
  await audienceOk.check();
  await contentOk.check();
  await page.getByRole("button", { name: "Publish website" }).click();
  await expect(
    page.getByText("Use lowercase letters, numbers and single hyphens only."),
  ).toBeVisible();
  await page.getByLabel(/^Web address/).fill(slug);
  await audienceOk.check();
  await contentOk.check();
  await page.getByRole("button", { name: "Publish website" }).click();
  await expect(page.getByText(/Published\. Your website is now public/)).toBeVisible();
  await expect(page.getByText("Published", { exact: true })).toBeVisible();

  // The public page: public event only, no private drafts, safe link, markup as text.
  await visitor.goto(`/w/${slug}`);
  await expect(visitor.getByRole("heading", { level: 1, name: "Alex & Morgan" })).toBeVisible();
  await expect(visitor.getByText("Ceremony", { exact: true })).toBeVisible();
  await expect(visitor.getByText("Rehearsal dinner")).toHaveCount(0);
  await expect(visitor.getByText("The Garden Room")).toHaveCount(0);
  await expect(visitor.getByText("Is there parking?")).toBeVisible();
  const reg = visitor.getByRole("link", { name: /Gifts/ });
  await expect(reg).toHaveAttribute("href", "https://shop.example.com/alex-morgan");
  await expect(reg).toHaveAttribute("rel", /noopener/);
  await expect(reg).toHaveAttribute("rel", /nofollow/);
  expect(
    await visitor.evaluate(() => (window as unknown as { __pwned?: number }).__pwned),
  ).toBeUndefined();
  expect(await visitor.content()).not.toContain(wedding);

  // The invitation route adds only this guest's invited-only event and links to the RSVP.
  await visitor.goto(`/w/${slug}/invite/${token}`);
  await expect(visitor.getByText("The Garden Room")).toBeVisible();
  await expect(visitor.getByText("Shared with invited guests only.")).toBeVisible();
  await expect(visitor.getByRole("link", { name: "Reply to your invitation" })).toHaveAttribute(
    "href",
    `/rsvp/${token}`,
  );
  await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await visitor.goto(`/w/${slug}/invite/${randomBytes(32).toString("base64url")}`);
  await expect(visitor.getByText(/invitation link isn't working/)).toBeVisible();
  await expect(visitor.getByText("The Garden Room")).toHaveCount(0);

  // Editing after publishing does not change the public page until it is published again.
  await page.goto(`/app/${wedding}/website`);
  await page.getByLabel("Tagline").fill("Changed tagline");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText(/Draft saved/)).toBeVisible();
  await expect(page.getByText("Unpublished changes", { exact: true })).toBeVisible();
  await visitor.goto(`/w/${slug}`);
  await expect(visitor.getByText("We're getting married")).toBeVisible();
  await expect(visitor.getByText("Changed tagline")).toHaveCount(0);

  // Unpublish: public and invitation pages disappear at once; the draft stays.
  await page.getByRole("button", { name: "Unpublish website" }).click();
  await expect(
    page.getByText("Please confirm that you want to take the website down."),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: /guests will no longer be able to open/ }).check();
  await page.getByRole("button", { name: "Unpublish website" }).click();
  // The form unmounts with the page state; the status badge (a live region) is the confirmation.
  await expect(page.getByText("Unpublished", { exact: true })).toBeVisible();
  expect((await visitor.goto(`/w/${slug}`))?.status()).toBe(404);
  await visitor.goto(`/w/${slug}/invite/${token}`);
  await expect(visitor.getByText(/invitation link isn't working/)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Tagline")).toHaveValue("Changed tagline");
  await expect(page.getByText("Unpublished", { exact: true })).toBeVisible();
  await anon.close();
});

test("a website date that differs from the wedding date is pointed out", async ({ page }) => {
  const owner = await appUser("site-date");
  const wedding = await createWedding(owner, { name: "Alex & Morgan", date: "2027-06-12" });
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/website`);
  const notice = page.getByText(/The date on this page differs from the one in/);
  // Each save waits for its own request; an earlier "Draft saved" may still be showing.
  const save = async () => {
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/website")),
      page.getByRole("button", { name: "Save draft" }).click(),
    ]);
    await expect(page.getByText(/Draft saved/)).toBeVisible();
  };

  // A blank date hides it on purpose, so nothing is flagged.
  await page.getByLabel(/^Title/).fill("Alex & Morgan");
  await save();
  await expect(notice).toHaveCount(0);

  await page.getByLabel("Date to show").fill("2027-06-13");
  await save();
  await page.reload();
  await expect(notice).toBeVisible();
  await notice.getByRole("link", { name: "Wedding details" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${wedding}/settings/event$`));

  await page.goto(`/app/${wedding}/website`);
  await page.getByLabel("Date to show").fill("2027-06-12");
  await save();
  await page.reload();
  await expect(notice).toHaveCount(0);
});

test("a viewer cannot edit, preview or see the site, and cannot reach another wedding's", async ({
  page,
}) => {
  const owner = await appUser("site-owner");
  const viewer = await appUser("site-viewer");
  const stranger = await appUser("site-stranger");
  const wedding = await createWedding(owner);
  await rpc(owner, "save_site_draft", {
    p_wedding: wedding,
    p_expected_version: 0,
    p_draft: { template: "classic", title: "Private draft", faq: [], registry: [], events: [] },
  });
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${wedding}/website`);
  await expect(page.getByText(/managed by the workspace owner and partner/)).toBeVisible();
  await expect(page.getByText("Private draft")).toHaveCount(0);
  expect((await page.goto(`/app/${wedding}/website/preview`))?.status()).toBe(404);

  await page.context().clearCookies();
  await signInViaUi(page, stranger);
  expect((await page.goto(`/app/${wedding}/website`))?.status()).toBe(404);
});

test("site pages pass axe and reflow at 320px and 1280px", async ({ page, browser }) => {
  const owner = await appUser("site-a11y");
  const wedding = await createWedding(owner, { name: "Alex & Morgan" });
  const ceremony = await rpc<string>(owner, "create_event", {
    p_wedding: wedding,
    p_event: {
      name: "Ceremony with a rather long name that must wrap on a phone",
      kind: "ceremony",
    },
  });
  const slug = `a11y-${randomUUID().slice(0, 8)}`;
  const version = await rpc<number>(owner, "save_site_draft", {
    p_wedding: wedding,
    p_expected_version: 0,
    p_draft: {
      template: "garden",
      title: "A long title for Alex and Morgan that has to wrap on a very narrow phone screen",
      tagline: "Join us for a day of love, laughter and good food",
      date: "2027-06-12",
      location: "Somewhere lovely",
      story: "We met at a bakery.\n\nIt was raining.",
      travel: "Fly into the nearest airport and take a short drive.",
      faq: [{ q: "Is there parking?", a: "Yes, on site." }],
      registry: [
        { label: "Gifts", url: `https://shop.example.com/${"very-long-path-".repeat(8)}` },
      ],
      events: [{ eventId: ceremony, visibility: "public", when: "4 pm", where: "The Garden" }],
    },
  });
  await rpc(owner, "publish_site", {
    p_wedding: wedding,
    p_expected_version: version,
    p_slug: slug,
  });

  await signInViaUi(page, owner);
  const anon = await browser.newContext();
  const visitor = await anon.newPage();
  for (const width of [320, 1280]) {
    for (const [name, p, path] of [
      ["site-editor", page, `/app/${wedding}/website`],
      ["site-preview", page, `/app/${wedding}/website/preview`],
      ["site-public", visitor, `/w/${slug}`],
    ] as const) {
      await p.setViewportSize({ width, height: 900 });
      await p.goto(path);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
      const results = await new AxeBuilder({ page: p })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations.map((x) => `${name}@${width}: ${x.id}`)).toEqual([]);
      const overflow = await p.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${name}@${width} overflow`).toBeLessThanOrEqual(0);
      await p.screenshot({ path: `test-results/screenshots/${width}/${name}.png`, fullPage: true });
    }
  }
  await anon.close();
});

/** A local calendar date `days` from today, as the visitor's own browser will count it. */
function localDatePlus(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A published site with every public section, in one template. */
async function publishFullSite(
  template: "classic" | "garden" | "modern",
  extra: { date?: string } = {},
) {
  const owner = await appUser(`site-${template}`);
  const wedding = await createWedding(owner, { name: "Alex & Morgan" });
  const ceremony = await rpc<string>(owner, "create_event", {
    p_wedding: wedding,
    p_event: { name: "Ceremony", kind: "ceremony", localDate: "2027-06-12" },
  });
  const slug = `rf04a-${template}-${randomUUID().slice(0, 8)}`;
  const version = await rpc<number>(owner, "save_site_draft", {
    p_wedding: wedding,
    p_expected_version: 0,
    p_draft: {
      template,
      title: "Alex & Morgan",
      tagline: "We're getting married",
      ...(extra.date !== undefined && { date: extra.date }),
      location: "Somewhere lovely",
      story: "We met at a bakery.",
      travel: "Fly into the nearest airport.",
      faq: [{ q: "Is there parking?", a: "Yes, on site." }],
      registry: [{ label: "Gifts", url: "https://shop.example.com/alex-morgan" }],
      events: [
        {
          eventId: ceremony,
          visibility: "public",
          when: "4 pm",
          where: "The Garden House, 12 Elm Street",
        },
      ],
    },
  });
  await rpc(owner, "publish_site", {
    p_wedding: wedding,
    p_expected_version: version,
    p_slug: slug,
  });
  return { owner, wedding, slug, ceremony };
}

test("RF-04A: the menu, the event card, buttons, the reply section and the countdown", async ({
  browser,
}) => {
  const { owner, wedding, slug, ceremony } = await publishFullSite("classic", {
    date: localDatePlus(10),
  });
  const guest = await rpc<string>(owner, "create_guest", {
    p_wedding: wedding,
    p_guest: { name: "Example Guest" },
  });
  const token = await seedInvitation(owner, wedding, ceremony, guest);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const page = await ctx.newPage();

  await page.goto(`/w/${slug}`);
  // Hero: names, the date and place, and whole days on the visitor's own calendar.
  await expect(page.getByRole("heading", { level: 1, name: "Alex & Morgan" })).toBeVisible();
  await expect(page.getByText("10 days to go")).toBeVisible();

  // The menu lists only what is on the page, in reading order, and stays in view while scrolling.
  const menu = page.getByRole("navigation", { name: "Sections of this page" });
  await expect(menu.getByRole("link")).toHaveText(["Events", "Story", "Travel", "Registry", "FAQ"]);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(menu).toBeInViewport();
  await menu.getByRole("link", { name: "FAQ" }).click();
  await expect(page).toHaveURL(/#site-faq$/);
  const faqTop = await page.locator("#site-faq").evaluate((el) => el.getBoundingClientRect().top);
  const menuBottom = await menu.evaluate((el) => el.getBoundingClientRect().bottom);
  expect(faqTop, "the heading is not hidden behind the menu").toBeGreaterThanOrEqual(
    menuBottom - 1,
  );

  // The event card starts with the day and time, has no line repeating its name, and a Maps link.
  const card = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Ceremony" }) });
  await expect(card.locator("p").first()).toHaveText("Saturday, June 12, 2027 · 4 pm");
  await expect(card).not.toContainText(/Ceremony\s*·/);
  const maps = card.getByRole("link", { name: /Open in Maps/ });
  await expect(maps).toHaveAttribute(
    "href",
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent("The Garden House, 12 Elm Street")}`,
  );
  await expect(maps).toHaveAttribute("target", "_blank");
  await expect(maps).toHaveAttribute("rel", /noopener/);

  // A registry is a card with a clear button.
  const gifts = page.getByRole("link", { name: /Open registry/ });
  await expect(gifts).toHaveAttribute("href", "https://shop.example.com/alex-morgan");
  await expect(page.getByRole("heading", { level: 3, name: "Gifts" })).toBeVisible();

  // The public view explains where to reply and has no name search and no reply button.
  const reply = page.getByRole("region", { name: "Reply" });
  await expect(reply).toContainText("use the link or QR code in your invitation");
  await expect(page.getByRole("link", { name: /Reply/ })).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toHaveCount(0);

  // The invited view has the main Reply button, in the hero and in the Reply section.
  await page.goto(`/w/${slug}/invite/${token}`);
  await expect(page.getByRole("link", { name: "Reply to your invitation" })).toHaveAttribute(
    "href",
    `/rsvp/${token}`,
  );
  await expect(
    page.getByRole("region", { name: "Reply" }).getByRole("link", { name: "Reply now" }),
  ).toHaveAttribute("href", `/rsvp/${token}`);

  // Print: the menu goes, the page still reads.
  await page.emulateMedia({ media: "print" });
  await expect(menu).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Alex & Morgan" })).toBeVisible();
  await ctx.close();
});

test("RF-04A: no countdown after the date, and today is named on the day", async ({ browser }) => {
  const past = await publishFullSite("modern", { date: localDatePlus(-3) });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`/w/${past.slug}`);
  await expect(page.getByRole("heading", { level: 1, name: "Alex & Morgan" })).toBeVisible();
  await expect(page.getByText(/days? to go|Today is the day/)).toHaveCount(0);

  const today = await publishFullSite("garden", { date: localDatePlus(0) });
  await page.goto(`/w/${today.slug}`);
  await expect(page.getByText("Today is the day")).toBeVisible();
  await ctx.close();
});

test("RF-04A: three templates differ, pass axe and reflow from 320 to 1440 in both themes", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const templates = ["classic", "garden", "modern"] as const;
  const looks: Record<string, { align: string; font: string }> = {};
  for (const template of templates) {
    const site = await publishFullSite(template, { date: localDatePlus(40) });
    for (const theme of ["light", "dark"] as const) {
      await rpc(site.owner, "set_guest_theme", { p_wedding: site.wedding, p_theme: theme });
      for (const width of [320, 390, 768, 1280, 1440]) {
        const ctx = await browser.newContext({ viewport: { width, height: 900 } });
        const page = await ctx.newPage();
        await page.goto(`/w/${site.slug}`);
        const h1 = page.getByRole("heading", { level: 1 });
        await expect(h1).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(results.violations.map((x) => `${template}/${theme}@${width}: ${x.id}`)).toEqual([]);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${template}/${theme}@${width} overflow`).toBeLessThanOrEqual(0);
        if (theme === "light" && width === 1280) {
          looks[template] = await h1.evaluate((el) => ({
            align: getComputedStyle(el).textAlign,
            font: getComputedStyle(el).fontFamily,
          }));
        }
        await page.screenshot({
          path: `test-results/screenshots/${width}/site-${template}-${theme}.png`,
          fullPage: true,
        });
        await ctx.close();
      }
    }
  }
  // Modern is left-aligned and sans; the other two are centred and serif.
  expect(looks.modern?.align).toBe("left");
  expect(looks.classic?.align).toBe("center");
  expect(looks.garden?.align).toBe("center");
  expect(looks.modern?.font).not.toBe(looks.classic?.font);
});

test("RF-04A: the template picker shows three thumbnails and saves the choice", async ({
  page,
}) => {
  const owner = await appUser("site-picker");
  const wedding = await createWedding(owner, { name: "Alex & Morgan" });
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`/app/${wedding}/website`);
  await page.getByLabel(/^Title/).fill("Alex & Morgan");
  const picker = page.getByRole("group", { name: "Template" });
  await expect(picker.getByRole("radio")).toHaveCount(3);
  await expect(picker.getByRole("radio", { name: /Classic/ })).toBeChecked();
  await picker.getByText("Modern", { exact: true }).click();
  await expect(picker.getByRole("radio", { name: /Modern/ })).toBeChecked();
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((x) => x.id)).toEqual([]);
  await page.screenshot({ path: "test-results/screenshots/390/site-template-picker.png" });
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText(/Draft saved/)).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("group", { name: "Template" }).getByRole("radio", { name: /Modern/ }),
  ).toBeChecked();
});
