import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// RD-07C: mood boards that lead with their cover, one Add inspiration chooser, missing media,
// failed saves and revoked access, and incoming feedback under Home that returns to the comment.
// Drives the real app against the real local Supabase stack (see membership.spec.ts).
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for design reference specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";

/** A real, visible picture (a soft blush-to-sage gradient), so screenshots show a cover. */
function gradientPng(width = 96, height = 64): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const at = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) {
      const t = x / (width - 1);
      rows[at + 1 + x * 3] = Math.round(216 - 155 * t);
      rows[at + 2 + x * 3] = Math.round(140 - 50 * t + y);
      rows[at + 3 + x * 3] = Math.round(154 - 74 * t);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const PNG = gradientPng();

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

async function rpc<T>(user: TestUser, fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await user.client.rpc(fn, args);
  if (r.error) throw new Error(`${fn}: ${r.error.message}`);
  return r.data as T;
}

async function seedBoard(owner: TestUser, wedding: string, title: string, category?: string) {
  return rpc<string>(owner, "create_design_board", {
    p_wedding: wedding,
    p_title: title,
    p_palette: ["#d88c9a", "#3d5a50"],
    ...(category && { p_category: category }),
  });
}

async function seedImage(owner: TestUser, wedding: string, board: string, title: string) {
  const id = await rpc<string>(owner, "create_design_image_intent", {
    p_wedding: wedding,
    p_board: board,
    p_title: title,
    p_rights: "own",
    p_mime: "image/png",
    p_bytes: PNG.byteLength,
  });
  await adminClient().storage.from("wedding-design").upload(`${wedding}/${id}`, PNG, {
    contentType: "image/png",
  });
  await adminClient().rpc("complete_design_image", {
    p_item: id,
    p_checksum: createHash("sha256").update(PNG).digest("hex"),
    p_bytes: PNG.byteLength,
  });
  return id;
}

async function addNote(owner: TestUser, wedding: string, board: string, title: string) {
  await rpc(owner, "add_design_item", {
    p_wedding: wedding,
    p_board: board,
    p_kind: "note",
    p_title: title,
  });
}

async function comment(
  user: TestUser,
  wedding: string,
  kind: string,
  subject: string,
  body: string,
) {
  return rpc<string>(user, "add_comment", {
    p_wedding: wedding,
    p_kind: kind,
    p_subject: subject,
    p_body: body,
  });
}

const axeTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function overflow(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test("a board leads with its cover and one Add inspiration control", async ({ page }) => {
  const owner = await appUser("rd7c-lead");
  const wedding = await createWedding(owner, { name: "Board lead" });
  const board = await seedBoard(owner, wedding, "Florals", "Ceremony");
  const image = await seedImage(owner, wedding, board, "Garden bouquet");
  await rpc(owner, "add_design_item", {
    p_wedding: wedding,
    p_board: board,
    p_kind: "link",
    p_title: "Arch inspiration",
    p_url: "https://example.com/arch",
  });
  await addNote(owner, wedding, board, "Colour idea");
  await signInViaUi(page, owner);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/design/${board}`);
  const heading = page.getByRole("heading", { level: 1, name: "Florals" });
  const add = page.getByRole("button", { name: "Add inspiration" });
  await expect(heading).toBeInViewport();
  await expect(add).toBeInViewport();
  // The cover is the first thing on the page and shows the board's picture.
  const hero = page.locator(`main img[src$="/image/${image}"]`).first();
  await expect(hero).toBeInViewport();
  await expect
    .poll(() => hero.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
  const heroBox = (await hero.boundingBox())!;
  const headingBox = (await heading.boundingBox())!;
  expect(heroBox.y).toBeLessThan(headingBox.y);
  // One chooser instead of three separate buttons; the board's own commands sit in a menu.
  await expect(add).toHaveCount(1);
  for (const gone of ["Add image", "Save a link", "Add a note", "Edit board"]) {
    await expect(page.getByRole("button", { name: gone, exact: true })).toHaveCount(0);
  }
  await expect(
    page.getByRole("button", { name: "More actions for Florals", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/390/design-board-lead.png" });

  // The card keeps its text alternative, and each kind has its own form in the one chooser.
  await expect(page.locator("article").getByRole("img", { name: "Garden bouquet" })).toBeVisible();
  await add.click();
  const tray = page.getByRole("dialog", { name: "Add inspiration" });
  const photo = tray.getByRole("button", { name: "Photo", exact: true });
  await expect(photo).toHaveAttribute("aria-pressed", "true");
  await expect(tray.getByLabel(/^Image/)).toBeVisible();
  await expect(tray.getByLabel(/^Can you use this image/)).toBeVisible();
  await tray.getByRole("button", { name: "Link", exact: true }).click();
  await expect(tray.getByLabel(/^Link \(required\)/)).toBeVisible();
  await expect(tray.getByLabel(/^Can you use this image/)).toHaveCount(0);
  await tray.getByRole("button", { name: "Note", exact: true }).click();
  await expect(tray.getByLabel(/^Note title/)).toBeVisible();
  await expect(tray.getByLabel(/^Link \(required\)/)).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: "test-results/screenshots/390/design-add-inspiration.png" });
  await tray.getByLabel(/^Note title/).fill("Ribbon colours");
  await tray.getByRole("button", { name: "Add note" }).click();
  await expect(tray).toBeHidden();
  await expect(add).toBeFocused();
  await expect(page.locator("article").filter({ hasText: "Ribbon colours" })).toBeVisible();

  // Categories and archive stay reachable from the board's menu.
  await page.getByRole("button", { name: "More actions for Florals", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: /Florals/ });
  await expect(sheet.getByRole("button", { name: "Edit board" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Archive board" })).toBeVisible();
  await sheet.getByRole("button", { name: "Edit board" }).click();
  await expect(page.getByRole("dialog", { name: "Edit board" }).getByLabel("Category")).toHaveValue(
    "Ceremony",
  );
  await page.keyboard.press("Escape");

  // Wider screens: the same page, with the sections reachable and nothing overflowing.
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${wedding}/design/${board}`);
    await expect(heading).toBeVisible();
    await add.click();
    await expect(page.getByRole("dialog", { name: "Add inspiration" })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
    expect(results.violations.map((x) => `board@${width}: ${x.id}`)).toEqual([]);
    await page.keyboard.press("Escape");
    expect(await overflow(page), `board@${width} overflow`).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: `test-results/screenshots/${width}/design-board-lead.png`,
      fullPage: true,
    });
  }
});

test("a missing image is named, not shown broken, and the board stays usable", async ({ page }) => {
  const owner = await appUser("rd7c-missing");
  const wedding = await createWedding(owner, { name: "Board missing" });
  const board = await seedBoard(owner, wedding, "Attire");
  const image = await seedImage(owner, wedding, board, "Veil detail");
  await addNote(owner, wedding, board, "Fabric swatch");
  // The file is gone from storage while its record remains.
  const removed = await adminClient()
    .storage.from("wedding-design")
    .remove([`${wedding}/${image}`]);
  expect(removed.error).toBeNull();
  await signInViaUi(page, owner);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/design/${board}`);
  const card = page.locator("article").filter({ hasText: "Veil detail" });
  await expect(card.getByText("Photo unavailable: Veil detail")).toBeVisible();
  await expect(card.locator("img")).toHaveCount(0);
  // The heart still works on a missing photo (RF-07F).
  await expect(card.getByRole("button", { name: "Favourite: Veil detail" })).toBeVisible();
  // The cover repeats that picture, so it takes no space; no broken image is left on the page.
  await expect(page.locator("main img")).toHaveCount(0);
  await expect(page.locator("[data-photo-missing]")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1, name: "Attire" })).toBeInViewport();
  await page.screenshot({ path: "test-results/screenshots/390/design-board-missing.png" });
  const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(results.violations.map((x) => x.id)).toEqual([]);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // Everything else still works, including removing the broken item.
  await expect(page.locator("article").filter({ hasText: "Fabric swatch" })).toBeVisible();
  await page.getByRole("button", { name: "More actions for Veil detail", exact: true }).click();
  await page
    .getByRole("dialog", { name: /Veil detail/ })
    .getByRole("button", { name: "Remove from board" })
    .click();
  await page
    .getByRole("dialog", { name: 'Remove "Veil detail" from this board?' })
    .getByRole("button", { name: "Remove from board: Veil detail" })
    .click();
  await expect(page.locator("article").filter({ hasText: "Veil detail" })).toHaveCount(0);

  // The index card falls back the same way.
  const other = await seedBoard(owner, wedding, "Tables");
  const tableImage = await seedImage(owner, wedding, other, "Place setting");
  await adminClient()
    .storage.from("wedding-design")
    .remove([`${wedding}/${tableImage}`]);
  await page.goto(`/app/${wedding}/design`);
  const tile = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: "Tables" }) });
  await expect(tile).toBeVisible();
  await expect(tile.locator("img")).toHaveCount(0);
  await expect(tile.locator("[data-photo-missing]")).toHaveCount(1);
  await expect(tile.getByRole("link", { name: "Tables" })).toBeVisible();
});

// RF-07F: photos keep their own shape in columns, the heart sits in the photo's corner as one
// toggle, and everything else about an item is behind Details in its menu.
test("a board is an image-first masonry with a heart in each photo's corner", async ({ page }) => {
  const owner = await appUser("rf7f-masonry");
  const wedding = await createWedding(owner, { name: "Board masonry" });
  const board = await seedBoard(owner, wedding, "Florals");
  await seedImage(owner, wedding, board, "Peonies");
  await seedImage(owner, wedding, board, "Ranunculus");
  await addNote(owner, wedding, board, "Keep it loose");
  await signInViaUi(page, owner);

  for (const [width, columns] of [
    [390, "1"],
    [768, "2"],
    [1280, "3"],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${wedding}/design/${board}`);
    await expect(page.getByTestId("board-items"), `${width}`).toHaveCSS("column-count", columns);
  }

  const card = page.locator("article").filter({ hasText: "Peonies" });
  const photo = card.getByRole("img", { name: "Peonies" });
  await expect
    .poll(() => photo.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
  // The photo sets its own height: the rendered box has the image's own ratio, not a fixed crop.
  const box = (await photo.boundingBox())!;
  const ratio = await photo.evaluate((el: HTMLImageElement) => el.naturalWidth / el.naturalHeight);
  expect(Math.abs(box.width / box.height - ratio)).toBeLessThanOrEqual(0.02);
  const heart = card.getByRole("button", { name: "Favourite: Peonies", exact: true });
  const h = (await heart.boundingBox())!;
  expect(h.x).toBeGreaterThanOrEqual(box.x);
  expect(h.y).toBeGreaterThanOrEqual(box.y);
  expect(h.x + h.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
  expect(h.y + h.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
  expect(h.width).toBeGreaterThanOrEqual(44);
  // No badges, rights or vendor lines on the card; the note's own text is its content.
  await expect(card.getByText(/Our own image|Cover photo|Favourite$/)).toHaveCount(0);

  // Keyboard: the heart toggles with Space, then Tab reaches the item's menu and its Details.
  await heart.focus();
  await page.keyboard.press("Space");
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("link", { name: /^Favourites \(1\)/ })).toBeVisible();
  await heart.focus();
  await page.keyboard.press("Tab");
  const menu = card.getByRole("button", { name: "More actions for Peonies", exact: true });
  await expect(menu).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Details" })).toBeFocused();
  await page.keyboard.press("Enter");
  const details = page.getByRole("dialog", { name: "Peonies" });
  await expect(details.getByText("Our own image")).toBeVisible();
  await expect(details.getByText("This is the board's cover photo.")).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/1280/design-board-details.png" });
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(menu).toBeFocused();
  await heart.click();
  await expect(heart).toHaveAttribute("aria-pressed", "false");

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/app/${wedding}/design/${board}`);
    await expect(page.getByRole("heading", { level: 1, name: "Florals" })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
    expect(results.violations.map((x) => `masonry@${width}: ${x.id}`)).toEqual([]);
    expect(await overflow(page), `masonry@${width} overflow`).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: `test-results/screenshots/${width}/design-board-masonry.png`,
      fullPage: true,
    });
  }
});

test("an empty board explains itself and the first item can be added", async ({ page }) => {
  const owner = await appUser("rd7c-empty");
  const wedding = await createWedding(owner, { name: "Board empty" });
  const board = await seedBoard(owner, wedding, "Reception");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/design/${board}`);

  await expect(page.getByText("Nothing saved yet")).toBeVisible();
  await expect(page.getByText(/Use Add inspiration for a photo, a link or a note/)).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
  await page.getByRole("link", { name: /^Favourites \(0\)/ }).click();
  await expect(page.getByText("No favourites yet")).toBeVisible();
  await page.getByRole("link", { name: /^All \(0\)/ }).click();
  await page.screenshot({ path: "test-results/screenshots/390/design-board-empty.png" });
  const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(results.violations.map((x) => x.id)).toEqual([]);

  await page.getByRole("button", { name: "Add inspiration" }).click();
  const tray = page.getByRole("dialog", { name: "Add inspiration" });
  await tray
    .getByLabel(/^Image/)
    .setInputFiles({ name: "bouquet.png", mimeType: "image/png", buffer: PNG });
  await tray.getByLabel(/^Can you use this image/).selectOption("own");
  await tray.getByRole("button", { name: "Add image" }).click();
  await expect(tray).toBeHidden();
  const card = page.locator("article").filter({ hasText: "bouquet" });
  await expect(card.getByRole("img", { name: "bouquet" })).toBeVisible();
  // The first photo becomes the cover: it leads the page and is repeated in its card.
  await expect(page.locator("main img")).toHaveCount(2);
  await expect(page.getByText("Nothing saved yet")).toHaveCount(0);
});

test("a failed save keeps what was typed, and a lost role is refused then hidden", async ({
  page,
}) => {
  const owner = await appUser("rd7c-fail");
  const wedding = await createWedding(owner, { name: "Board fail" });
  const editor = await join(wedding, "editor", "rd7c-editor");
  // A planner edits boards once the owner opens the planning area to them.
  await withSuperuser((db) =>
    db.query(
      `update public.memberships set permissions = '{"plan": true}'::jsonb
         where wedding_id=$1 and user_id=$2`,
      [wedding, editor.id],
    ),
  );
  const board = await seedBoard(owner, wedding, "Florals");
  const image = await seedImage(owner, wedding, board, "Bouquet");
  await signInViaUi(page, editor);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/design/${board}`);

  // Someone else edits the board first, so this save is stale.
  await page.getByRole("button", { name: "More actions for Florals", exact: true }).click();
  await page
    .getByRole("dialog", { name: /Florals/ })
    .getByRole("button", { name: "Edit board" })
    .click();
  const edit = page.getByRole("dialog", { name: "Edit board" });
  await edit.getByLabel(/^Board name/).fill("Florals and greenery");
  await withSuperuser((db) =>
    db.query("update public.design_boards set version = version + 1 where id = $1", [board]),
  );
  await edit.getByRole("button", { name: "Save board" }).click();
  await expect(edit.getByRole("alert")).toContainText(/changed|Reload/);
  await expect(edit).toBeVisible();
  await expect(edit.getByLabel(/^Board name/)).toHaveValue("Florals and greenery");
  const title = await withSuperuser(
    async (db) =>
      (await db.query("select title from public.design_boards where id=$1", [board])).rows[0].title,
  );
  expect(title).toBe("Florals");
  await page.screenshot({ path: "test-results/screenshots/390/design-failed-save.png" });
  await page.keyboard.press("Escape");

  // Demoted to viewer while the Add inspiration tray is open: the save is refused, not lost silently.
  await page.reload();
  await page.getByRole("button", { name: "Add inspiration" }).click();
  const tray = page.getByRole("dialog", { name: "Add inspiration" });
  await tray.getByRole("button", { name: "Note", exact: true }).click();
  await tray.getByLabel(/^Note title/).fill("Written after the role changed");
  await withSuperuser((db) =>
    db.query("update public.memberships set role='viewer' where wedding_id=$1 and user_id=$2", [
      wedding,
      editor.id,
    ]),
  );
  await tray.getByRole("button", { name: "Add note" }).click();
  await expect(tray.getByRole("alert")).toContainText(/permission/i);
  await expect(tray.getByLabel(/^Note title/)).toHaveValue("Written after the role changed");
  const saved = await withSuperuser(async (db) =>
    Number(
      (
        await db.query(
          "select count(*)::int as n from public.design_items where board_id=$1 and title=$2",
          [board, "Written after the role changed"],
        )
      ).rows[0].n,
    ),
  );
  expect(saved).toBe(0);
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByText("View only", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Add inspiration|favourite/i })).toHaveCount(0);
  // The item menu is left with Details alone (RF-07F); the board's own menu is gone.
  await expect(page.getByRole("button", { name: "More actions for Florals" })).toHaveCount(0);
  await page.getByRole("button", { name: "More actions for Bouquet", exact: true }).click();
  const viewerMenu = page.getByRole("menu").or(page.getByRole("dialog", { name: /Bouquet/ }));
  await expect(viewerMenu.getByText("Details")).toBeVisible();
  await expect(viewerMenu.getByText(/^(Edit|Move|Remove)/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("article").filter({ hasText: "Bouquet" })).toBeVisible();

  // Removed: the board, its picture and the feedback page are all gone.
  await withSuperuser((db) =>
    db.query("update public.memberships set status='removed' where wedding_id=$1 and user_id=$2", [
      wedding,
      editor.id,
    ]),
  );
  expect((await page.goto(`/app/${wedding}/design/${board}`))?.status()).toBe(404);
  expect((await page.request.get(`/app/${wedding}/design/${board}/image/${image}`)).status()).toBe(
    404,
  );
  expect((await page.goto(`/app/${wedding}/shared`))?.status()).toBe(404);
});

test("incoming feedback sits under Home and returns to the comment it came from", async ({
  page,
}) => {
  const owner = await appUser("rd7c-feedback");
  const wedding = await createWedding(owner, { name: "Feedback" });
  const family = await join(wedding, "viewer", "rd7c-family");
  const venue = await rpc<string>(owner, "create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Garden House",
  });
  const board = await seedBoard(owner, wedding, "Linen and tableware");
  // The venue note is oldest, so on a phone it sits below the fold of a long list.
  const venueNote = await comment(family, wedding, "candidate", venue, "Parking looks tight");
  const ids: string[] = [];
  for (let i = 1; i <= 12; i++) {
    ids.push(await comment(family, wedding, "design_board", board, `Comment ${i} on the linen`));
  }
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });

  // Home links to it; the page leads with the comments and sits under Home.
  await page.goto(`/app/${wedding}`);
  await page.getByRole("link", { name: "Shared choices and comments" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Shared with you" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Recent comments" })).toBeInViewport();
  // It sits under Home, which the menu shows as a plain link (ADR-080): the way up names Home.
  await expect(
    page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Back to Home" }),
  ).toBeVisible();
  const first = page.locator(`#comment-${ids[11]}`);
  await expect(first).toContainText("Comment 12 on the linen");
  await expect(first.getByText("Mood board:")).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/390/shared-with-you.png" });

  // A comment on the board opens the board at its comments, with context.
  await first.getByRole("link", { name: "Linen and tableware" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/design/${board}\\?back=shared%23comment-${ids[11]}#comments-heading`),
  );
  await expect(page.getByRole("heading", { level: 2, name: "Comments" })).toBeInViewport();
  await expect(page.getByText("Comment 12 on the linen")).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to Shared with you" })).toBeVisible();
  await page.getByRole("link", { name: "Back to Shared with you" }).click();
  await expect(page).toHaveURL(new RegExp(`/shared#comment-${ids[11]}$`));
  await expect(first).toBeInViewport();

  // The oldest comment is a venue note: it opens the venue's Notes, and the way back finds the row.
  const oldest = page.locator(`#comment-${venueNote}`);
  await oldest.scrollIntoViewIfNeeded();
  await oldest.getByRole("link", { name: "Garden House" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/discover/${venue}\\?tab=comments&back=shared%23comment-${venueNote}`),
  );
  await expect(page.getByText("Parking looks tight")).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to Shared with you" })).toBeVisible();
  await page.getByRole("link", { name: "Back to Shared with you" }).click();
  await expect(page).toHaveURL(new RegExp(`/shared#comment-${venueNote}$`));
  await expect(oldest).toBeInViewport();

  // On a desktop the trail names Home › Shared with you, not the board's usual section.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/app/${wedding}/shared`);
  await page
    .locator(`#comment-${ids[11]}`)
    .getByRole("link", { name: "Linen and tableware" })
    .click();
  const trail = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(trail.getByRole("link", { name: "Home" })).toBeVisible();
  await expect(trail.getByRole("link", { name: "Shared with you" })).toBeVisible();
  await expect(trail.getByRole("link", { name: "Plan" })).toHaveCount(0);
  await trail.getByRole("link", { name: "Shared with you" }).click();
  await expect(page).toHaveURL(new RegExp(`/shared#comment-${ids[11]}$`));
  await page.screenshot({ path: "test-results/screenshots/1280/shared-with-you.png" });

  // A return value that isn't one of this app's own lists is ignored, never followed.
  await page.goto(
    `/app/${wedding}/design/${board}?back=${encodeURIComponent("https://evil.test/x")}`,
  );
  const parent = page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Mood boards" });
  await expect(parent).toHaveAttribute("href", `/app/${wedding}/design`);

  // A viewer sees the same page and can answer from the record.
  await signInViaUi(page, family);
  await page.goto(`/app/${wedding}/shared`);
  await expect(page.getByText(/leave comments/)).toBeVisible();
  await page
    .locator(`#comment-${ids[0]}`)
    .getByRole("link", { name: "Linen and tableware" })
    .click();
  await page.getByRole("textbox", { name: /^Add a comment/ }).fill("Thanks, I like the ivory");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("Thanks, I like the ivory")).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Shared with you" }),
  ).toBeVisible();
});
