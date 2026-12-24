import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// RF-04B: the couple's photos on the guest website, on Home, and on the reply confirmation. Real
// local stack and real image processing. Every name and picture here is synthetic.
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
const BUCKET = "wedding-site-photos";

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

/** A picture with a visible gradient, optionally carrying EXIF with a location and a name. */
async function jpeg(width: number, height: number, withExif = false): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3;
      raw[i] = (x * 255) / width;
      raw[i + 1] = (y * 255) / height;
      raw[i + 2] = 140;
    }
  }
  let img = sharp(raw, { raw: { width, height, channels: 3 } });
  if (withExif) {
    img = img.withExif({
      IFD0: { Copyright: "Private Person" },
      IFD3: {
        GPSLatitudeRef: "N",
        GPSLatitude: "51/1 30/1 0/1",
        GPSLongitudeRef: "W",
        GPSLongitude: "0/1 7/1 0/1",
      },
    });
  }
  return img.jpeg({ quality: 85 }).toBuffer();
}

const keyOf = (place: "draft" | "published", w: string, id: string, size: number) =>
  `${place}/${w}/${id}/${size}.webp`;

/** Stores a photo's three sizes in one place, as the app does. */
async function storePhoto(
  place: "draft" | "published",
  wedding: string,
  id: string,
  width: number,
  height: number,
) {
  const source = await jpeg(width, height);
  for (const size of [480, 960, 1600]) {
    const bytes = await sharp(source)
      .resize({ width: size, withoutEnlargement: true })
      .webp()
      .toBuffer();
    const up = await adminClient()
      .storage.from(BUCKET)
      .upload(keyOf(place, wedding, id, size), bytes, { contentType: "image/webp", upsert: true });
    if (up.error) throw new Error(up.error.message);
  }
}

type Seeded = {
  owner: TestUser;
  wedding: string;
  slug: string;
  cover: string;
  story: string;
};

/** A published site with a cover and a story photo, set up straight through the database. */
async function publishedSite(
  template: "classic" | "garden" | "modern",
  opts: { theme?: "light" | "dark"; cover?: [number, number]; story?: [number, number] } = {},
): Promise<Seeded> {
  const owner = await appUser(`photo-site-${template}`);
  const wedding = await createWedding(owner, { name: "Alex & Morgan" });
  await rpc(owner, "save_site_draft", {
    p_wedding: wedding,
    p_expected_version: 0,
    p_draft: {
      template,
      title: "Alex & Morgan",
      tagline: "We're getting married",
      date: "2027-06-12",
      location: "Bath",
      story: "We met at a bakery and never left.",
      faq: [],
      registry: [],
      events: [],
    },
  });
  const cover = randomUUID();
  const story = randomUUID();
  const [cw, ch] = opts.cover ?? [1800, 1200];
  const [sw, sh] = opts.story ?? [1200, 1500];
  for (const [slot, id, w, h, alt] of [
    ["cover", cover, cw, ch, "Alex and Morgan on a hillside"],
    ["story", story, sw, sh, "A bakery counter with two coffees"],
  ] as const) {
    await storePhoto("draft", wedding, id, w, h);
    await storePhoto("published", wedding, id, w, h);
    const version = (
      await withSuperuser((db) =>
        db.query("select version from public.wedding_sites where wedding_id=$1", [wedding]),
      )
    ).rows[0].version as number;
    await rpc(owner, "set_site_photo", {
      p_wedding: wedding,
      p_expected_version: version,
      p_slot: slot,
      p_photo: id,
      p_alt: alt,
      p_rights: "own",
      p_width: Math.min(w, 1600),
      p_height: Math.round((Math.min(w, 1600) * h) / w),
    });
  }
  const version = (
    await withSuperuser((db) =>
      db.query("select version from public.wedding_sites where wedding_id=$1", [wedding]),
    )
  ).rows[0].version as number;
  const slug = `ph-${randomUUID().slice(0, 8)}`;
  await rpc(owner, "publish_site", {
    p_wedding: wedding,
    p_expected_version: version,
    p_slug: slug,
  });
  if (opts.theme) await rpc(owner, "set_guest_theme", { p_wedding: wedding, p_theme: opts.theme });
  return { owner, wedding, slug, cover, story };
}

async function openSection(page: Page, name: string) {
  await page
    .getByRole("navigation", { name: "Website sections" })
    .getByRole("button", { name })
    .click();
}

/** True once an image has really loaded and drawn. */
const loaded = (page: Page, name: string) =>
  page
    .getByRole("img", { name })
    .evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0);

test("add a cover photo with its refusals, then see it on Home, preview and the public page, and take it down", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = await appUser("photo-flow");
  const wedding = await createWedding(owner, { name: "Alex & Morgan" });
  const slug = `ph-${randomUUID().slice(0, 8)}`;
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`/app/${wedding}/website`);

  // Photos belong to a saved draft; until there is one the form says so and cannot be used.
  await openSection(page, "Photos");
  await expect(page.getByText("Save your draft once, then add photos here.")).toBeVisible();
  const card = page.getByTestId("photo-card-cover");
  await expect(card.getByLabel("Choose a photo")).toBeDisabled();
  await openSection(page, "Basics");
  await page.getByLabel(/^Title/).fill("Alex & Morgan");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText(/Draft saved/)).toBeVisible();

  // Refusals, each explained, nothing stored.
  await openSection(page, "Photos");
  await expect(card.getByLabel("Choose a photo")).toBeEnabled();
  await card.getByRole("button", { name: "Add cover photo" }).click();
  await expect(
    card.getByText(/Describe the photo for guests who can't see it/).first(),
  ).toBeVisible();

  await card.getByLabel(/^Describe the photo/).fill("Alex and Morgan laughing on a hillside");
  await card.getByRole("button", { name: "Add cover photo" }).click();
  await expect(card.getByText("Choose a photo to upload.")).toBeVisible();

  await card.getByLabel("Choose a photo").setInputFiles({
    name: "notes.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from("this is not a picture"),
  });
  await card.getByRole("radio", { name: "I took it, or I own it" }).check();
  await card.getByRole("button", { name: "Add cover photo" }).click();
  await expect(card.getByText("Use a JPEG, PNG or WebP photo.")).toBeVisible();
  // What was typed is still there.
  await expect(card.getByLabel(/^Describe the photo/)).toHaveValue(
    "Alex and Morgan laughing on a hillside",
  );

  await card.getByLabel("Choose a photo").setInputFiles({
    name: "tiny.jpg",
    mimeType: "image/jpeg",
    buffer: await jpeg(300, 200),
  });
  await card.getByRole("radio", { name: "I took it, or I own it" }).check();
  await card.getByRole("button", { name: "Add cover photo" }).click();
  await expect(card.getByText(/at least 600 pixels wide/)).toBeVisible();

  // A good photo, but no rights answer.
  await card.getByLabel("Choose a photo").setInputFiles({
    name: "IMG_0001.jpg",
    mimeType: "image/jpeg",
    buffer: await jpeg(1800, 1200, true),
  });
  await card.getByRole("button", { name: "Add cover photo" }).click();
  await expect(card.getByText("Tell us you may use this photo.")).toBeVisible();

  await card.getByRole("radio", { name: "I took it, or I own it" }).check();
  await card.getByRole("button", { name: "Add cover photo" }).click();
  await expect(card.getByText(/Cover photo saved\. It goes public when you publish/)).toBeVisible();
  await expect(
    card.getByRole("img", { name: "Alex and Morgan laughing on a hillside" }),
  ).toBeVisible();
  await expect(card.getByText("I took it, or I own it", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: /Remove cover photo/ })).toBeVisible();

  // What is stored is three WebP files with no camera or location data, and not the upload.
  const stored = await adminClient().storage.from(BUCKET).list(`draft/${wedding}`);
  expect(stored.data).toHaveLength(1);
  const id = stored.data![0]!.name;
  for (const size of [480, 960, 1600]) {
    const file = await adminClient()
      .storage.from(BUCKET)
      .download(keyOf("draft", wedding, id, size));
    const bytes = Buffer.from(await file.data!.arrayBuffer());
    const meta = await sharp(bytes).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.exif).toBeUndefined();
    expect(bytes.includes(Buffer.from("Private Person"))).toBe(false);
  }
  expect((await adminClient().storage.from(BUCKET).list(`published/${wedding}`)).data).toEqual([]);

  // Typing text after adding a photo still saves: the photo changed the version, and the form follows.
  await openSection(page, "Basics");
  await page.getByLabel("Tagline").fill("We're getting married");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText(/Draft saved/)).toBeVisible();

  // Home waits for publishing: a draft cover is not shown there yet.
  await page.goto(`/app/${wedding}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Alex and Morgan laughing on a hillside" }),
  ).toHaveCount(0);

  // The draft preview does show it.
  await page.goto(`/app/${wedding}/website/preview`);
  await expect(page.getByTestId("site-photo-cover")).toBeVisible();
  expect(await loaded(page, "Alex and Morgan laughing on a hillside")).toBe(true);

  // A draft photo is not public: no page, no photo, and the member route needs a session.
  const anon = await browser.newContext();
  const visitor = await anon.newPage();
  expect((await visitor.goto(`/w/${slug}`))?.status()).toBe(404);
  expect((await anon.request.get(`/w/${slug}/photo/${id}/960`)).status()).toBe(404);
  const noSession = await anon.request.get(`/app/${wedding}/website/photo/${id}/960`);
  expect(noSession.headers()["content-type"] ?? "").not.toContain("image");

  // Publish, through the page.
  await page.goto(`/app/${wedding}/website`);
  await page.getByLabel(/^Web address/).fill(slug);
  await page.getByRole("checkbox", { name: /I.ve checked who can see each part/ }).check();
  await page.getByRole("checkbox", { name: /I.ve previewed the saved draft/ }).check();
  await page.getByRole("button", { name: "Publish website" }).click();
  await expect(page.getByText(/Published\. Your website is now public/)).toBeVisible();
  expect((await adminClient().storage.from(BUCKET).list(`published/${wedding}`)).data).toHaveLength(
    1,
  );

  await page.goto(`/app/${wedding}`);
  await expect(
    page.getByRole("img", { name: "Alex and Morgan laughing on a hillside" }),
  ).toBeVisible();
  expect(await loaded(page, "Alex and Morgan laughing on a hillside")).toBe(true);

  await visitor.goto(`/w/${slug}`);
  await expect(visitor.getByTestId("site-photo-cover")).toBeVisible();
  expect(await loaded(visitor, "Alex and Morgan laughing on a hillside")).toBe(true);
  // Link previews: the cover photo, at its public address, with the couple's description.
  const og = async (name: string, attr = "property") =>
    visitor.locator(`meta[${attr}="${name}"]`).getAttribute("content");
  expect(await og("og:image")).toMatch(new RegExp(`/w/${slug}/photo/${id}/1600$`));
  expect(await og("og:image:alt")).toBe("Alex and Morgan laughing on a hillside");
  expect(await og("twitter:card", "name")).toBe("summary_large_image");
  const preview = await anon.request.get(new URL((await og("og:image"))!).pathname);
  expect(preview.status()).toBe(200);
  const photo = await anon.request.get(`/w/${slug}/photo/${id}/960`);
  expect(photo.status()).toBe(200);
  expect(photo.headers()["content-type"]).toBe("image/webp");
  expect(photo.headers()["x-content-type-options"]).toBe("nosniff");
  // Only the three stored widths, only this site's photos.
  expect((await anon.request.get(`/w/${slug}/photo/${id}/1000`)).status()).toBe(404);
  expect((await anon.request.get(`/w/${slug}/photo/${id}/0960`)).status()).toBe(404);
  expect((await anon.request.get(`/w/${slug}/photo/${randomUUID()}/960`)).status()).toBe(404);
  expect((await anon.request.get(`/w/${slug}x/photo/${id}/960`)).status()).toBe(404);
  // The page never says whose photo it is, where it lives or what the couple confirmed.
  const html = await visitor.content();
  expect(html).not.toContain(wedding);
  expect(html).not.toContain("wedding-site-photos");
  expect(html).not.toMatch(/draft\/|published\/|permission|rights/i);

  // Unpublish: the page and the photo go at once, and the couple's draft photo stays.
  await page.goto(`/app/${wedding}/website`);
  await page.getByRole("button", { name: "Unpublish website" }).click();
  await expect(
    page.getByText("Please confirm that you want to take the website down."),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: /guests will no longer be able to open/ }).check();
  await page.getByRole("button", { name: "Unpublish website" }).click();
  await expect(page.getByText("Unpublished", { exact: true })).toBeVisible();
  expect((await visitor.goto(`/w/${slug}`))?.status()).toBe(404);
  expect((await anon.request.get(`/w/${slug}/photo/${id}/960`)).status()).toBe(404);
  await expect
    .poll(async () => (await adminClient().storage.from(BUCKET).list(`published/${wedding}`)).data)
    .toEqual([]);
  await page.goto(`/app/${wedding}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Alex and Morgan laughing on a hillside" }),
  ).toHaveCount(0);
  await page.goto(`/app/${wedding}/website`);
  await openSection(page, "Photos");
  await expect(
    page.getByTestId("photo-card-cover").getByRole("img", {
      name: "Alex and Morgan laughing on a hillside",
    }),
  ).toBeVisible();

  // Change only the words: no new file needed.
  await page
    .getByTestId("photo-card-cover")
    .getByLabel(/^Describe the photo/)
    .fill("A hillside, golden hour");
  await page
    .getByTestId("photo-card-cover")
    .getByRole("button", { name: "Save cover photo" })
    .click();
  await expect(page.getByText("Cover photo description saved.")).toBeVisible();
  await expect(
    page.getByTestId("photo-card-cover").getByRole("img", { name: "A hillside, golden hour" }),
  ).toBeVisible();

  // Remove it: the files go, Home loses the picture.
  await page
    .getByTestId("photo-card-cover")
    .getByRole("button", { name: /Remove cover photo/ })
    .click();
  await expect(page.getByText("Cover photo removed.")).toBeVisible();
  await expect
    .poll(async () => (await adminClient().storage.from(BUCKET).list(`draft/${wedding}`)).data)
    .toEqual([]);
  await page.goto(`/app/${wedding}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("img", { name: "A hillside, golden hour" })).toHaveCount(0);
  await anon.close();
});

test("replacing a photo deletes the old files, and publishing again replaces the live copy", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const s = await publishedSite("classic");
  await signInViaUi(page, s.owner);
  await page.goto(`/app/${s.wedding}/website`);
  await openSection(page, "Photos");
  const card = page.getByTestId("photo-card-cover");
  await card.getByLabel("Replace the photo").setInputFiles({
    name: "new.jpg",
    mimeType: "image/jpeg",
    buffer: await jpeg(1600, 900),
  });
  await card.getByLabel(/^Describe the photo/).fill("A newer photo");
  await card.getByRole("radio", { name: "I have permission to use it" }).check();
  await card.getByRole("button", { name: "Save cover photo" }).click();
  await expect(card.getByText(/Cover photo saved/)).toBeVisible();

  const draft = (await adminClient().storage.from(BUCKET).list(`draft/${s.wedding}`)).data!.map(
    (f) => f.name,
  );
  expect(draft).toContain(s.story);
  expect(draft).not.toContain(s.cover);
  expect(draft).toHaveLength(2);

  // The live page still shows the photo that was published, until the next publish.
  const anon = await browser.newContext();
  const visitor = await anon.newPage();
  await visitor.goto(`/w/${s.slug}`);
  await expect(visitor.getByRole("img", { name: "Alex and Morgan on a hillside" })).toBeVisible();
  expect((await anon.request.get(`/w/${s.slug}/photo/${s.cover}/960`)).status()).toBe(200);
  await expect(page.getByText("Unpublished changes", { exact: true })).toBeVisible();

  await page.getByLabel(/^Web address/).fill(s.slug);
  await page.getByRole("checkbox", { name: /I.ve checked who can see each part/ }).check();
  await page.getByRole("checkbox", { name: /I.ve previewed the saved draft/ }).check();
  await page.getByRole("button", { name: "Publish changes" }).click();
  await expect(page.getByText(/Published\. Your website is now public/)).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByRole("img", { name: "A newer photo" })).toBeVisible();
  expect((await anon.request.get(`/w/${s.slug}/photo/${s.cover}/960`)).status()).toBe(404);
  const live = (await adminClient().storage.from(BUCKET).list(`published/${s.wedding}`)).data!.map(
    (f) => f.name,
  );
  expect(live).not.toContain(s.cover);
  expect(live).toHaveLength(2);
  await anon.close();
});

test("a viewer sees the published cover on Home but can't read any draft photo", async ({
  page,
}) => {
  const s = await publishedSite("garden");
  const viewer = await appUser("photo-viewer");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      s.wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.goto(`/app/${s.wedding}`);
  await expect(page.getByRole("img", { name: "Alex and Morgan on a hillside" })).toBeVisible();
  expect(await loaded(page, "Alex and Morgan on a hillside")).toBe(true);
  for (const id of [s.cover, s.story, randomUUID()]) {
    expect((await page.request.get(`/app/${s.wedding}/website/photo/${id}/480`)).status()).toBe(
      404,
    );
  }
  // Their own view of the editor is the reserved one, with no photos in it.
  await page.goto(`/app/${s.wedding}/website`);
  await expect(page.getByRole("img")).toHaveCount(0);
});

test("another wedding's member can't read a draft photo", async ({ page }) => {
  const s = await publishedSite("modern");
  const stranger = await appUser("photo-stranger");
  await createWedding(stranger, { name: "Someone else" });
  await signInViaUi(page, stranger);
  const r = await page.request.get(`/app/${s.wedding}/website/photo/${s.cover}/480`);
  expect(r.headers()["content-type"] ?? "").not.toContain("image");
});

test("photos reflow and pass axe on every template, from 320 to 1440, in light and dark", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  for (const template of ["classic", "garden", "modern"] as const) {
    for (const theme of ["light", "dark"] as const) {
      const s = await publishedSite(template, { theme });
      const widths = theme === "light" ? [320, 390, 768, 1280, 1440] : [320, 1440];
      for (const width of widths) {
        const ctx = await browser.newContext({ viewport: { width, height: 900 } });
        const page = await ctx.newPage();
        await page.goto(`/w/${s.slug}`);
        await expect(page.getByTestId("site-photo-cover")).toBeVisible();
        await expect(page.getByTestId("site-photo-story")).toBeVisible();
        await page.getByTestId("site-photo-story").scrollIntoViewIfNeeded();
        expect(await loaded(page, "Alex and Morgan on a hillside")).toBe(true);
        expect(await loaded(page, "A bakery counter with two coffees")).toBe(true);
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(results.violations.map((v) => `${template}/${theme}@${width}: ${v.id}`)).toEqual([]);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${template}/${theme}@${width} overflow`).toBeLessThanOrEqual(0);
        // The cover never spills out of the page's own column.
        const box = await page.getByTestId("site-photo-cover").boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(width + 0.5);
        await page.screenshot({
          path: `test-results/screenshots/${width}/photos-${template}-${theme}.png`,
          fullPage: true,
        });
        await ctx.close();
      }
    }
  }
});

test("a very wide and a very tall photo keep the page steady", async ({ browser }) => {
  const s = await publishedSite("classic", { cover: [4000, 900], story: [900, 4000] });
  for (const width of [320, 1280]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`/w/${s.slug}`);
    const cover = await page.getByTestId("site-photo-cover").boundingBox();
    const story = await page.getByTestId("site-photo-story").boundingBox();
    // Clamped shapes: neither a thin strip nor a column taller than the screen allows.
    expect(cover!.width / cover!.height).toBeGreaterThan(1.2);
    expect(cover!.width / cover!.height).toBeLessThan(2.2);
    expect(story!.width / story!.height).toBeGreaterThan(0.7);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await ctx.close();
  }
});

test("the invitation page and the guest's reply confirmation carry the cover photo", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const s = await publishedSite("classic");
  const guest = await rpc<string>(s.owner, "create_guest", {
    p_wedding: s.wedding,
    p_guest: { name: "Ada Example" },
  });
  const event = await rpc<string>(s.owner, "create_event", {
    p_wedding: s.wedding,
    p_event: { name: "Ceremony", kind: "ceremony", localDate: "2027-06-12" },
  });
  const raw = randomBytes(32).toString("base64url");
  await rpc(s.owner, "create_invitations", {
    p_wedding: s.wedding,
    p_event_id: event,
    p_groups: [{ guestIds: [guest], householdId: null }],
    p_plus_one_quota: 0,
    p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    p_token_hashes: [createHash("sha256").update(raw).digest("hex")],
    p_idempotency_key: `key-${randomUUID()}`,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  // The reply page asks first; the picture belongs to the confirmation, after Send.
  await page.goto(`/rsvp/${raw}`);
  await expect(page.getByRole("img", { name: "Alex and Morgan on a hillside" })).toHaveCount(0);
  await page
    .getByRole("group", { name: "Ada Example" })
    .getByLabel("Attending", { exact: true })
    .check();
  const next = page.getByRole("button", { name: /^Next/ });
  for (let i = 0; i < 8 && (await next.count()) > 0; i += 1) await next.click();
  await page.getByRole("button", { name: "Send my reply" }).click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText("We can't wait to see you");
  await expect(page.getByRole("img", { name: "Alex and Morgan on a hillside" })).toBeVisible();
  expect(await loaded(page, "Alex and Morgan on a hillside")).toBe(true);
  // The picture is the website's public photo route, with no token in its address.
  const src = (await page
    .getByRole("img", { name: "Alex and Morgan on a hillside" })
    .getAttribute("src"))!;
  expect(src).toBe(`/w/${s.slug}/photo/${s.cover}/1600`);
  expect(src).not.toContain(raw);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  await page.screenshot({
    path: "test-results/screenshots/390/photos-confirmation.png",
    fullPage: true,
  });

  // The invited website page carries the same photo.
  await page.goto(`/w/${s.slug}/invite/${raw}`);
  await expect(page.getByTestId("site-photo-cover")).toBeVisible();
});

test("the editor's Photos section reflows at 320 and passes axe", async ({ page }) => {
  const s = await publishedSite("classic");
  await signInViaUi(page, s.owner);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(`/app/${s.wedding}/website`);
  await openSection(page, "Photos");
  await expect(page.getByTestId("photo-card-story")).toBeVisible();
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "test-results/screenshots/320/photos-editor.png", fullPage: true });
  await page.goto(`/app/${s.wedding}`);
  await page.screenshot({ path: "test-results/screenshots/320/photos-home.png", fullPage: true });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
});
