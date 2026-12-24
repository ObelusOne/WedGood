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

// RF-01A (pending navigation hint) and RF-02B (page templates). Drives the real app against the
// local Supabase stack. There are no route-level `loading.tsx` files on purpose: a streamed page
// answers HTTP 200 before it can call `notFound()`, which breaks the 404 contract the other specs
// assert (see the ledger entry for RF-01A).
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for loading specs");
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

/**
 * Holds every in-app navigation request (the page data, not the prefetch) until released, which is
 * what a slow connection does. Returns the release function.
 */
async function holdNavigations(page: Page): Promise<() => void> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(/[?&]_rsc=/, async (route) => {
    const headers = route.request().headers();
    const prefetch =
      headers["next-router-prefetch"] !== undefined ||
      headers["next-router-segment-prefetch"] !== undefined;
    if (!prefetch) await gate;
    await route.continue();
  });
  return release;
}

for (const viewport of [
  { name: "phone", width: 390, height: 800, link: "Guests" },
  { name: "desktop", width: 1280, height: 800, link: "Guests" },
]) {
  test(`a slow navigation shows a pending hint on the link and keeps the page usable (${viewport.name})`, async ({
    page,
  }) => {
    const owner = await appUser(`load-${viewport.name}`);
    const wedding = await createWedding(owner, { name: "Slow Connection" });
    await signInViaUi(page, owner);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto(`/app/${wedding}`);
    await expect(page.getByRole("heading", { level: 1, name: "Slow Connection" })).toBeVisible();

    const release = await holdNavigations(page);
    const link = page.getByRole("link", { name: viewport.link, exact: true });
    await link.click();

    // The click is acknowledged inside the link itself, hidden from assistive technology, while the
    // current page stays on screen and the shell stays interactive.
    const hint = link.locator(".link-pending[data-pending]");
    await expect(hint).toHaveCount(1);
    expect(await hint.getAttribute("aria-hidden")).toBe("true");
    await expect(page.getByRole("heading", { level: 1, name: "Slow Connection" })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);

    release();
    await expect(page.getByRole("heading", { level: 1, name: "Guest list" })).toBeVisible();
    await expect(page.locator(".link-pending[data-pending]")).toHaveCount(0);
  });
}

test("the pending hint is decorative and sits inside the link it belongs to", async ({ page }) => {
  const owner = await appUser("load-hint");
  const wedding = await createWedding(owner, { name: "Pending Hint" });
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${wedding}`);
  const hints = page.locator('nav[aria-label="Workspace"] a .link-pending');
  expect(await hints.count()).toBeGreaterThan(0);
  expect(await hints.first().getAttribute("aria-hidden")).toBe("true");
  // Idle links show nothing, so no label moves.
  await expect(page.locator(".link-pending[data-pending]")).toHaveCount(0);
});

test("Home and the Guest list use the page templates, with no heading in a card", async ({
  page,
}) => {
  const owner = await appUser("templates");
  const date = new Date(Date.now() + 100 * 86_400_000).toISOString().slice(0, 10);
  const wedding = await createWedding(owner, { name: "Template Pilot", date });
  await signInViaUi(page, owner);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of [`/app/${wedding}`, `/app/${wedding}/guests`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const m = await page.evaluate(() => {
        const main = document.querySelector("main#main")!;
        const sizes = new Set<number>();
        let italic = 0;
        const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const text = walker.currentNode;
          const el = text.parentElement;
          if (!text.textContent?.trim() || !el) continue;
          const style = getComputedStyle(el);
          const box = el.getBoundingClientRect();
          if (style.visibility === "hidden" || !box.width || !box.height) continue;
          if (el.closest("[hidden], .sr-only")) continue;
          sizes.add(parseFloat(style.fontSize));
          if (style.fontStyle === "italic") italic += 1;
        }
        const h1 = main.querySelector("h1");
        const template = main.querySelector<HTMLElement>("[data-page-template]");
        return {
          sizes: [...sizes],
          italic,
          template: template?.dataset.pageTemplate,
          templateWidth: template?.getBoundingClientRect().width ?? 0,
          h1InCard: !!h1?.closest(".rounded-card, .rounded-panel"),
        };
      });
      expect(m.template, `${path} at ${width}`).toBe("list");
      // The list template is about 1120px at most, and never wider than the screen.
      expect(m.templateWidth).toBeLessThanOrEqual(1120);
      expect(m.h1InCard).toBe(false);
      expect(m.italic).toBe(0);
      expect(Math.min(...m.sizes)).toBeGreaterThanOrEqual(12);
      expect(
        m.sizes.length,
        `type sizes on ${path} at ${width}: ${m.sizes.join(", ")}`,
      ).toBeLessThanOrEqual(5);
    }
  }
});

// RF-02C, the Guests step: every Guests page draws its heading with the template, never in a card.
test("the Guests pages use the page templates, with no heading in a card and no overflow", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const owner = await appUser("templates-guests");
  const wedding = await createWedding(owner, { name: "Guests Templates" });
  const rpc = async <T>(
    p: PromiseLike<{ data: unknown; error: { message: string } | null }>,
  ): Promise<T> => {
    const r = await p;
    if (r.error) throw new Error(r.error.message);
    return r.data as T;
  };
  await rpc(
    owner.client.rpc("create_event", {
      p_wedding: wedding,
      p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12" },
    }),
  );
  const guest = await rpc<string>(
    owner.client.rpc("create_guest", { p_wedding: wedding, p_guest: { name: "Ada Example" } }),
  );
  await signInViaUi(page, owner);
  const pages = [
    { path: `/app/${wedding}/guests/import`, kind: "reading" },
    { path: `/app/${wedding}/guests/invitations`, kind: "list" },
    { path: `/app/${wedding}/guests/invitations/bulk`, kind: "reading" },
    { path: `/app/${wedding}/guests/messages`, kind: "reading" },
    { path: `/app/${wedding}/guests/${guest}`, kind: "reading" },
  ] as const;
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const { path, kind } of pages) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const m = await page.evaluate(() => {
        const main = document.querySelector("main#main")!;
        const sizes = new Set<number>();
        let italic = 0;
        const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const el = walker.currentNode.parentElement;
          if (!walker.currentNode.textContent?.trim() || !el) continue;
          const style = getComputedStyle(el);
          const box = el.getBoundingClientRect();
          if (style.visibility === "hidden" || !box.width || !box.height) continue;
          if (el.closest("[hidden], .sr-only")) continue;
          sizes.add(parseFloat(style.fontSize));
          if (style.fontStyle === "italic") italic += 1;
        }
        const h1 = main.querySelector("h1");
        const template = main.querySelector<HTMLElement>("[data-page-template]");
        return {
          sizes: [...sizes].sort((a, b) => a - b),
          italic,
          template: template?.dataset.pageTemplate,
          templateWidth: template?.getBoundingClientRect().width ?? 0,
          h1InCard: !!h1?.closest(".rounded-card, .rounded-panel"),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      const where = `${path.replace(wedding, "w")} at ${width}`;
      if (process.env.DEBUG_SIZES) {
        const by = await page.evaluate(() => {
          const out: Record<string, string[]> = {};
          const walker = document.createTreeWalker(
            document.querySelector("main#main")!,
            NodeFilter.SHOW_TEXT,
          );
          while (walker.nextNode()) {
            const el = walker.currentNode.parentElement;
            if (!walker.currentNode.textContent?.trim() || !el || el.closest(".sr-only,[hidden]"))
              continue;
            const st = getComputedStyle(el);
            if (!el.getBoundingClientRect().width) continue;
            (out[st.fontSize] ??= []).push(
              `${el.tagName}.${el.className.toString().slice(0, 60)}: ${walker.currentNode.textContent!.trim().slice(0, 30)}`,
            );
          }
          return out;
        });
        console.log(where, JSON.stringify(by, null, 1));
      }
      expect(m.template, where).toBe(kind);
      expect(m.templateWidth, where).toBeLessThanOrEqual(kind === "reading" ? 720 : 1120);
      expect(m.h1InCard, where).toBe(false);
      expect(m.italic, where).toBe(0);
      expect(Math.min(...m.sizes), `${where}: ${m.sizes.join(", ")}`).toBeGreaterThanOrEqual(12);
      expect(m.sizes.length, `type sizes ${where}: ${m.sizes.join(", ")}`).toBeLessThanOrEqual(5);
      expect(m.overflow, where).toBeLessThanOrEqual(0);
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(
        axe.violations.map((v) => `${where}: ${v.id}`),
        where,
      ).toEqual([]);
      await page.screenshot({
        path: `test-results/screenshots/${width}/guests-${kind}-${path.split("/").slice(4).join("-") || "x"}.png`,
      });
    }
  }
});

// RF-02C, the rest of the sections: Vendors, Plan, Money, Share and Settings draw their headings
// with the templates too, never in a card.
test("the Vendors, Plan, Money, Share and Settings pages use the page templates", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const owner = await appUser("templates-rest");
  const wedding = await createWedding(owner, { name: "Sections Templates" });
  const rpc = async <T>(
    p: PromiseLike<{ data: unknown; error: { message: string } | null }>,
  ): Promise<T> => {
    const r = await p;
    if (r.error) throw new Error(r.error.message);
    return r.data as T;
  };
  const event = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: wedding,
      p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12" },
    }),
  );
  await signInViaUi(page, owner);
  const w = `/app/${wedding}`;
  const pages: { path: string; kind: "reading" | "list" | "canvas" }[] = [
    { path: `${w}/vendors`, kind: "list" },
    { path: `${w}/discover/venues`, kind: "list" },
    { path: `${w}/discover/vendors`, kind: "list" },
    { path: `${w}/discover`, kind: "list" },
    { path: `${w}/discover/compare`, kind: "list" },
    { path: `${w}/discover/import`, kind: "reading" },
    { path: `${w}/plan`, kind: "list" },
    { path: `${w}/plan/overview`, kind: "list" },
    { path: `${w}/plan/events`, kind: "list" },
    { path: `${w}/plan/events/${event}`, kind: "list" },
    { path: `${w}/plan/day-of`, kind: "list" },
    { path: `${w}/plan/day-of/${event}`, kind: "reading" },
    { path: `${w}/plan/attention`, kind: "reading" },
    { path: `${w}/plan/review-dates`, kind: "reading" },
    { path: `${w}/design`, kind: "list" },
    { path: `${w}/money`, kind: "list" },
    { path: `${w}/plan/budget`, kind: "list" },
    { path: `${w}/plan/budget/bookings`, kind: "list" },
    { path: `${w}/share`, kind: "list" },
    { path: `${w}/plan/packages`, kind: "list" },
    { path: `${w}/plan/packages/new`, kind: "reading" },
    { path: `${w}/website`, kind: "reading" },
    { path: `${w}/shared`, kind: "reading" },
    { path: `${w}/seating`, kind: "list" },
    { path: `${w}/plan/meals`, kind: "list" },
    { path: `${w}/settings`, kind: "list" },
    { path: `${w}/settings/event`, kind: "reading" },
    { path: `${w}/settings/planning-preferences`, kind: "reading" },
    { path: `${w}/settings/regions`, kind: "reading" },
    { path: `${w}/settings/display`, kind: "reading" },
    { path: `${w}/settings/members`, kind: "list" },
  ];
  const problems: string[] = [];
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const { path, kind } of pages) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      const m = await page.evaluate(() => {
        const main = document.querySelector("main#main")!;
        const sizes = new Set<number>();
        let italic = 0;
        const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const el = walker.currentNode.parentElement;
          if (!walker.currentNode.textContent?.trim() || !el) continue;
          const style = getComputedStyle(el);
          const box = el.getBoundingClientRect();
          if (style.visibility === "hidden" || !box.width || !box.height) continue;
          // Decorative samples (the website's template thumbnails) are hidden from assistive technology.
          if (el.closest("[hidden], .sr-only, [aria-hidden='true']")) continue;
          sizes.add(parseFloat(style.fontSize));
          if (style.fontStyle === "italic") italic += 1;
        }
        const h1 = main.querySelector("h1");
        const template = main.querySelector<HTMLElement>("[data-page-template]");
        return {
          sizes: [...sizes].sort((a, b) => a - b),
          italic,
          template: template?.dataset.pageTemplate,
          templateWidth: template?.getBoundingClientRect().width ?? 0,
          h1InCard: !!h1?.closest(".rounded-card, .rounded-panel"),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      const where = `${path.replace(wedding, "w")} at ${width}`;
      if (m.template !== kind) problems.push(`${where}: template ${m.template}, wanted ${kind}`);
      if (m.templateWidth > (kind === "reading" ? 720 : 1120))
        problems.push(`${where}: template ${m.templateWidth}px wide`);
      if (m.h1InCard) problems.push(`${where}: heading inside a card`);
      if (m.italic) problems.push(`${where}: italic text`);
      if (Math.min(...m.sizes) < 12) problems.push(`${where}: type under 12px: ${m.sizes}`);
      if (m.sizes.length > 5) problems.push(`${where}: ${m.sizes.length} type sizes: ${m.sizes}`);
      if (m.overflow > 0) problems.push(`${where}: overflows by ${m.overflow}px`);
      if (width === 390 || width === 1280) {
        const axe = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        for (const v of axe.violations) problems.push(`${where}: axe ${v.id}`);
      }
    }
  }
  expect(problems).toEqual([]);
});

test("the pages in the other sections say plainly when a role has no access", async ({ page }) => {
  const owner = await appUser("templates-rest-owner");
  const wedding = await createWedding(owner, { name: "Sections Viewer" });
  const viewer = await appUser("templates-rest-viewer");
  const added = await adminClient()
    .from("memberships")
    .insert({ wedding_id: wedding, user_id: viewer.id, role: "viewer" });
  if (added.error) throw added.error;
  await signInViaUi(page, viewer);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, title, text] of [
      ["discover/import", "Import venues and vendors", /limited to/],
      ["plan/packages/new", "Create a package", /Only the workspace owner/],
      ["website", "Guest website", /managed by the workspace owner/],
    ] as const) {
      await page.goto(`/app/${wedding}/${path}`);
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(page.locator("main#main [data-page-template='reading']")).toContainText(text);
      const inCard = await page
        .getByRole("heading", { level: 1 })
        .evaluate((h) => !!h.closest(".rounded-card, .rounded-panel"));
      expect(inCard, `${path} at ${width}`).toBe(false);
    }
  }
});

test("the Guests pages say plainly when a role has no access", async ({ page }) => {
  const owner = await appUser("templates-guests-owner");
  const wedding = await createWedding(owner, { name: "Guests Viewer" });
  const viewer = await appUser("templates-guests-viewer");
  const added = await adminClient()
    .from("memberships")
    .insert({ wedding_id: wedding, user_id: viewer.id, role: "viewer" });
  if (added.error) throw added.error;
  await signInViaUi(page, viewer);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, title] of [
      ["guests", "Guest list"],
      ["guests/import", "Import guests"],
      ["guests/invitations", "Events and invitations"],
      ["guests/invitations/bulk", "Create links for everyone"],
      ["guests/messages", "Guest emails"],
    ] as const) {
      await page.goto(`/app/${wedding}/${path}`);
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(page.locator("main#main [data-page-template='reading']")).toContainText(
        /limited to/,
      );
      const inCard = await page
        .getByRole("heading", { level: 1 })
        .evaluate((h) => !!h.closest(".rounded-card, .rounded-panel"));
      expect(inCard, `${path} at ${width}`).toBe(false);
    }
  }
});
