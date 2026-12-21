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
          h1InCard: !!h1?.closest(".rounded-card, .rounded-panel, .workspace-page-summary"),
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
