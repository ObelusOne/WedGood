import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { tinyPdf } from "../fixtures/mail/build-eml";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  type TestUser,
} from "../integration/helpers";

// INTAKE-9 (ADR-082): photos of a printed brochure kept as one document in page order, and what
// Android's share sheet posts to the installed app (sign-in, a wedding choice, To check). Real
// app, real local stack. The share sheet itself can't run here: its request is posted as Chrome
// sends it, and the real phones are checked by hand (docs/12-TESTING.md).
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp)
  throw new Error("CI must provide the local Supabase stack for phone specs");
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const SHOTS = process.env.E2E_SHOTS_DIR;
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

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

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function jpeg(width: number, height: number, shade: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: shade, g: shade, b: shade } },
  })
    .jpeg()
    .toBuffer();
}

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent: ANDROID_UA,
  });

  test("three photos of a brochure become one document, in the order set by keyboard", async ({
    page,
  }) => {
    const owner = await appUser("phone-photos");
    const wedding = await createWedding(owner, { name: "Photo Pages Wedding" });
    await signInViaUi(page, owner);
    await page.goto(`/app/${wedding}/discover/to-check?addFromFile=1`);
    const tray = page.getByRole("dialog", { name: "Add from a file or message" });
    await expect(tray.getByTestId("intake-android-hint")).toBeVisible();

    const camera = tray.getByTestId("intake-camera");
    for (const [i, shade] of [200, 120, 40].entries()) {
      await camera.setInputFiles({
        name: `IMG_000${i + 1}.jpg`,
        mimeType: "image/jpeg",
        buffer: await jpeg(i === 2 ? 900 : 600, i === 2 ? 600 : 900, shade),
      });
      await expect(tray.getByRole("listitem").filter({ hasText: /Page|IMG|Photo/ })).toHaveCount(
        i + 1,
      );
    }
    await expect(tray.getByText("Take another photo")).toBeVisible();
    const pages = tray.getByRole("list", { name: "Pages, in order" });
    await expect(pages.getByRole("listitem")).toHaveCount(3);
    await expect(tray.getByLabel("Keep the photos as one document, in this order")).toBeChecked();

    // The last photo is the cover: move it to the top with the keyboard.
    await tray.getByRole("button", { name: "Move page 3 up" }).focus();
    await page.keyboard.press("Enter");
    await expect(tray.getByRole("button", { name: "Move page 2 up" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(tray.getByRole("button", { name: "Move page 1 down" })).toBeFocused();
    await expect(pages.getByRole("listitem").first()).toContainText("IMG_0003");
    await noSidewaysScroll(page);
    await axe(page);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-pages-390.png`, fullPage: true });

    await tray.getByRole("button", { name: "Add to To check" }).click();
    await expect(page.getByText("The 3 photos were kept as one document.")).toBeVisible();
    const row = page.getByTestId("to-check-item");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Photos, 3 pages");
    await expect(row).toContainText("PDF");
  });

  test("shared from another app: held for the person, then into the wedding they choose", async ({
    page,
  }) => {
    const owner = await appUser("phone-share");
    const wedding = await createWedding(owner, { name: "Shared Files Wedding" });
    await createWedding(owner, { name: "Another Wedding" });
    await signInViaUi(page, owner);

    const shared = await page.request.post("/share", {
      headers: { "sec-fetch-site": "none" },
      maxRedirects: 0,
      multipart: {
        title: "Harbour Hall",
        text: "Our wedding packages",
        url: "https://harbourhall.example.test/weddings",
        files: {
          name: "brochure.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from(tinyPdf("Harbour Hall packages")),
        },
      },
    });
    expect(shared.status()).toBe(303);
    const location = shared.headers()["location"] ?? "";
    expect(location).toMatch(/^\/share\/[0-9a-f-]{36}$/);

    await page.goto(location);
    await expect(page.getByRole("heading", { level: 1, name: "Add to To check" })).toBeVisible();
    await expect(page.getByText("brochure.pdf")).toBeVisible();
    await expect(page.getByText("Our wedding packages")).toBeVisible();
    await noSidewaysScroll(page);
    await axe(page);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/share-390.png`, fullPage: true });

    // Two weddings: the choice is required.
    await page.getByRole("button", { name: "Add to To check" }).click();
    await expect(page.getByText("Choose a wedding.")).toBeVisible();
    await page.getByLabel(/Which wedding/).selectOption({ label: "Shared Files Wedding" });
    await page.getByRole("button", { name: "Add to To check" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Added to To check" })).toBeVisible();
    await expect(page.getByText("2 items are in To check for Shared Files Wedding.")).toBeVisible();
    await page.getByRole("link", { name: "Open To check" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/${wedding}/discover/to-check`));
    await expect(page.getByTestId("to-check-item")).toHaveCount(2);

    // Opening the share again says it's done; nothing is added twice.
    await page.goto(location);
    await expect(page.getByRole("heading", { level: 1, name: "Added to To check" })).toBeVisible();
  });
});

test("at 320, signed out, from another site: the share page reflows; nothing is kept", async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const owner = await appUser("phone-narrow");
  await createWedding(owner, { name: "Narrow Wedding" });
  await signInViaUi(page, owner);
  const shared = await page.request.post("/share", {
    headers: { "sec-fetch-site": "none" },
    maxRedirects: 0,
    multipart: {
      files: {
        name: "a-very-long-file-name-from-the-phone-gallery-2027-01-01-at-10.42.17.jpg",
        mimeType: "image/jpeg",
        buffer: await jpeg(300, 400, 180),
      },
    },
  });
  await page.goto(shared.headers()["location"] ?? "/");
  await expect(page.getByText("For Narrow Wedding.")).toBeVisible();
  await noSidewaysScroll(page);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/share-320.png`, fullPage: true });
  await page.getByRole("button", { name: "Don't add" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/app"));

  const crossSite = await page.request.post("/share", {
    headers: { "sec-fetch-site": "cross-site", origin: "https://evil.example.test" },
    maxRedirects: 0,
    multipart: { text: "hello" },
  });
  expect(crossSite.status()).toBe(403);

  const stranger = await browser.newContext();
  const signedOut = await stranger.request.post("/share", {
    headers: { "sec-fetch-site": "none" },
    maxRedirects: 0,
    multipart: { text: "hello" },
  });
  expect(signedOut.status()).toBe(303);
  expect(signedOut.headers()["location"]).toBe("/share/signed-out");
  const page2 = await stranger.newPage();
  await page2.setViewportSize({ width: 320, height: 720 });
  await page2.goto("/share/signed-out");
  await expect(
    page2.getByRole("heading", { level: 1, name: "Sign in, then share again" }),
  ).toBeVisible();
  await axe(page2);
  await stranger.close();
});

test.describe("on an iPhone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent: IPHONE_UA,
  });

  test("the add screen explains forwarding instead of sharing", async ({ page }) => {
    const owner = await appUser("phone-iphone");
    const wedding = await createWedding(owner, { name: "iPhone Wedding" });
    await signInViaUi(page, owner);
    await page.goto(`/app/${wedding}/discover/to-check?addFromFile=1`);
    const tray = page.getByRole("dialog", { name: "Add from a file or message" });
    const hint = tray.getByTestId("intake-iphone-hint");
    await expect(hint).toContainText("forward it to your wedding's address");
    await expect(tray.getByTestId("intake-android-hint")).toHaveCount(0);
    await hint.getByRole("link", { name: "Set up forwarding" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/${wedding}/settings/forwarding`));
  });
});

test("the manifest makes the app a share target", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.ok()).toBe(true);
  const manifest = (await res.json()) as {
    share_target?: { action: string };
    icons?: { src: string }[];
  };
  expect(manifest.share_target?.action).toBe("/share");
  for (const icon of manifest.icons ?? []) {
    expect((await request.get(icon.src)).ok()).toBe(true);
  }
});
