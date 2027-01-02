import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { openSection, recordCommand } from "./pick";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// RD-04A: the venue detail reference screen, against the real local Supabase stack. Synthetic
// data only.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for venue detail specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const LONG =
  "The Grand Conservatory and Walled Kitchen Gardens at Wisteria Hollow Estate Vineyards";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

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

/** A wedding with a 150-guest target and one long-named venue that seats 120. */
async function fixture(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, {
    name: "Venue detail",
    date: "2027-06-12",
    guests: 150,
  });
  const { data: id, error } = await owner.client.rpc("create_candidate_with_profile", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: LONG,
    p_locality_name: "Sonoma",
    p_country_code: "US",
    p_subdivision_code: "US-CA",
    p_address_source: "manual",
    p_max_guests: 160,
    p_seated_capacity: 120,
    p_contact_website: "https://wisteria.example",
  });
  if (error) throw new Error(error.message);
  return { owner, wedding, id: id as string };
}

async function rendersAtPoint(page: Page, target: Locator) {
  const box = await target.boundingBox();
  expect(box, "target has a box").not.toBeNull();
  const hit = await target.evaluate(
    (el, [x, y]) => {
      const at = document.elementFromPoint(x!, y!);
      return !!at && (at === el || el.contains(at));
    },
    [box!.x + box!.width / 2, box!.y + box!.height / 2],
  );
  expect(hit, "nothing covers the control").toBe(true);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

async function noOverflowAndAxe(page: Page, label: string) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `${label}: no sideways scroll`,
  ).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${label}: ${v.id}`)).toEqual([]);
}

test("first screen: identity, stage, next action and section at 320, 390 and 1280; every section at 320 drops the photo", async ({
  page,
}) => {
  const { owner, wedding, id } = await fixture("vd-first");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${wedding}/discover/${id}`);
  // A photo, added through the record's menu.
  await recordCommand(page, "Edit venue");
  const tray = page.getByRole("dialog", { name: `Edit ${LONG}` });
  await tray.getByLabel("Upload a photo").setInputFiles({
    name: "hall.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await tray.getByRole("button", { name: "Save changes" }).click();
  await expect(tray).toBeHidden();
  const photo = page.locator(`img[src*="/${id}/photo/"]`);

  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/app/${wedding}/discover/${id}`);
    const header = page.getByTestId("record-header");
    await expect(header.getByRole("heading", { level: 1, name: LONG })).toBeInViewport();
    await expect(page.getByTestId("record-status")).toContainText("Saved");
    await expect(page.getByTestId("record-status")).toBeInViewport();
    // No quote yet: the next step is to add one; commands sit in the menu beside it.
    const next = header.getByRole("link", { name: "Add a quote" });
    await expect(next).toBeInViewport();
    await rendersAtPoint(page, next);
    const more = header.getByRole("button", { name: `More actions for ${LONG}` });
    await expect(more).toBeInViewport();
    await rendersAtPoint(page, more);
    // The full photo belongs to Overview.
    await expect(photo).toHaveCount(1);
    if (width < 768) {
      await expect(page.getByTestId("section-chooser").locator("summary")).toHaveText(
        "Section: Overview",
      );
    } else {
      await expect(
        page.getByRole("navigation", { name: "Record sections" }).getByRole("link", {
          name: "Overview",
        }),
      ).toHaveAttribute("aria-current", "page");
    }
    await noOverflowAndAxe(page, `overview ${width}`);
  }

  // Every destination at 320: a compact header (no photo) with the same identity, stage and
  // next step, and the chooser naming the section.
  await page.setViewportSize({ width: 320, height: 640 });
  for (const [tab, label] of [
    ["details", "Info · Details"],
    ["spaces", "Info · Guests and spaces"],
    ["availability", "Info · Availability"],
    ["included", "Info · What's included"],
    ["quotes", "Quotes"],
    ["scorecard", "Scorecard"],
    ["notes", "Notes"],
    ["files", "Files"],
    ["todos", "To-dos"],
  ] as const) {
    await page.goto(`/app/${wedding}/discover/${id}?tab=${tab}`);
    await expect(photo).toHaveCount(0);
    const header = page.getByTestId("record-header");
    await expect(header.getByRole("heading", { level: 1, name: LONG })).toBeInViewport();
    await expect(header).toContainText("Sonoma, CA, United States");
    await expect(page.getByTestId("record-status")).toBeInViewport();
    const chooser = page.getByTestId("section-chooser").locator("summary");
    await expect(chooser).toHaveText(`Section: ${label}`);
    await expect(chooser).toBeInViewport();
    await rendersAtPoint(page, chooser);
    // Quotes holds its own Add a quote, so the header doesn't repeat it.
    await expect(header.getByRole("link", { name: "Add a quote" })).toHaveCount(
      tab === "quotes" ? 0 : 1,
    );
    if (tab === "quotes")
      await expect(page.getByRole("button", { name: "Add a quote" })).toBeVisible();
    await noOverflowAndAxe(page, `${tab} 320`);
  }
});

test("conflicts stay in reach on every section: an expired hold, capacity and the wedding date", async ({
  page,
}) => {
  const { owner, wedding, id } = await fixture("vd-alerts");
  await owner.client.rpc("add_candidate_available_dates", {
    p_wedding: wedding,
    p_candidate: id,
    p_dates: ["2027-06-13"],
  });
  await withSuperuser((db) =>
    db.query("update public.candidates set held_until = '2026-12-01' where id = $1", [id]),
  );
  await signInViaUi(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const tab of ["", "?tab=availability", "?tab=notes"]) {
      await page.goto(`/app/${wedding}/discover/${id}${tab}`);
      const status = page.getByTestId("record-status");
      // Urgent first. Overview lists every warning; other sections show the most urgent and keep
      // the rest one tap away (ADR-052).
      await expect(status.getByTestId("alert-hold")).toHaveText("Hold ended Dec 1, 2026");
      await expect(status.getByTestId("alert-hold")).toBeVisible();
      if (tab !== "") {
        const more = status.getByTestId("more-alerts");
        await expect(more.locator("summary")).toHaveText("2 more to check");
        await expect(status.getByTestId("alert-capacity")).toBeHidden();
        await more.locator("summary").click();
      }
      await expect(status.getByTestId("alert-capacity")).toHaveText(
        "Seats 120, fewer than your 150 guests",
      );
      await expect(status.getByTestId("alert-capacity")).toBeVisible();
      await expect(status.getByTestId("alert-date")).toHaveText(
        "Jun 12, 2027 isn't one of their free dates",
      );
      await expect(status).toBeInViewport();
      // Said once: At a glance doesn't repeat the date warning.
      if (tab === "") await expect(page.getByTestId("date-match")).toHaveCount(0);
      // A hold is never a booking.
      await expect(status).not.toContainText("Booked");
    }
  }
  // Clearing the hold from Status, on any section, removes the warning.
  await page.goto(`/app/${wedding}/discover/${id}?tab=notes`);
  await page
    .getByTestId("record-status")
    .getByRole("button", { name: /^Status: / })
    .click();
  await page
    .getByRole("dialog", { name: /^Planning for / })
    .getByRole("button", { name: "Clear hold" })
    .click();
  await expect(page.getByTestId("alert-hold")).toHaveCount(0);
});

test("a missing photo, the record menu, edit, to-do and notes", async ({ page }) => {
  const { owner, wedding, id } = await fixture("vd-menu");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${wedding}/discover/${id}?tab=details`);
  // No photo: no image, no broken frame, no notice.
  await expect(page.locator("main img")).toHaveCount(0);
  await expect(page.getByText("Photo saved.")).toHaveCount(0);

  const more = page.getByRole("button", { name: `More actions for ${LONG}` });
  await more.click();
  const menu = page.getByRole("menu", { name: `Actions for ${LONG}` });
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Edit venue",
    "Visit website (opens in a new tab)",
    "Add from a file or message",
    "Add a to-do",
    "Remove venue",
  ]);
  await expect(menu.getByRole("menuitem", { name: /Visit website/ })).toHaveAttribute(
    "href",
    "https://wisteria.example",
  );
  await expect(menu.getByRole("separator")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();

  // Edit renames the record; the other facts keep their own Edit beside them.
  await recordCommand(page, "Edit venue");
  const edit = page.getByRole("dialog", { name: `Edit ${LONG}` });
  await expect(edit.getByLabel(/^City or town/)).toBeHidden();
  await edit.getByLabel(/^Name/).fill("Wisteria Hollow");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Wisteria Hollow" })).toBeVisible();
  await expect(page).toHaveURL(/tab=details/);
  await expect(page.getByRole("button", { name: "Edit where it is" })).toBeVisible();

  // Add a to-do opens To-dos with its tray, linked to the record.
  await recordCommand(page, "Add a to-do");
  const todo = page.getByRole("dialog", { name: "Add a to-do" });
  await expect(todo).toBeVisible();
  await todo.getByLabel(/^Task/).fill("Ask about rain plan");
  await todo.getByRole("button", { name: "Add to-do" }).click();
  await expect(todo).toBeHidden();
  await expect(page.getByTestId("related-tasks")).toContainText("Ask about rain plan");

  // Notes on a phone: through the chooser, posting a dated note.
  await page.setViewportSize({ width: 390, height: 844 });
  await openSection(page, "Notes");
  await page.getByRole("textbox", { name: /^Add a note/ }).fill("Toured: lovely light at 5pm");
  await page.getByRole("button", { name: "Post note" }).click();
  await expect(page.getByRole("main")).toContainText("Toured: lovely light at 5pm");
  await expect(page.getByTestId("section-chooser").locator("summary")).toHaveText(
    "Section: Notes (1)",
  );
  // On a phone the menu is a sheet titled with the record.
  await page.getByRole("button", { name: "More actions for Wisteria Hollow" }).click();
  const sheet = page.getByRole("dialog", { name: "Wisteria Hollow" });
  await expect(sheet.getByRole("button", { name: "Remove venue" })).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
});

test("without a quote, Mark as chosen starts from Status, one tray at a time", async ({ page }) => {
  const { owner, wedding, id } = await fixture("vd-status-choose");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  // A comparison's "Mark … as chosen" link (?choose=1) still opens the choose tray directly.
  await page.goto(`/app/${wedding}/discover/${id}?tab=notes&choose=1`);
  const direct = page.getByRole("dialog", { name: `Choose ${LONG}` });
  await expect(direct).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(direct).toBeHidden();
  const header = page.getByTestId("record-header");
  // The header's one main step is Add a quote; choosing isn't a second button beside it.
  await expect(header.getByRole("link", { name: "Add a quote" })).toBeVisible();
  await expect(header.getByRole("button", { name: "Mark as chosen" })).toHaveCount(0);
  const statusButton = page
    .getByTestId("record-status")
    .getByRole("button", { name: "Status: Saved" });
  await rendersAtPoint(page, statusButton);
  await statusButton.click();
  const planning = page.getByRole("dialog", { name: `Planning for ${LONG}` });
  await planning.getByRole("button", { name: "Mark as chosen" }).click();
  await expect(planning).toBeHidden();
  const choose = page.getByRole("dialog", { name: `Choose ${LONG}` });
  await expect(choose).toBeVisible();
  await noOverflowAndAxe(page, "choose from status 390");
  await choose.getByRole("button", { name: "Mark as chosen" }).click();
  await expect(choose).toBeHidden();
  await expect(page.getByTestId("record-status")).toContainText("Chosen");
  await expect(
    page.getByTestId("record-status").getByRole("button", { name: "Status: Chosen" }),
  ).toBeVisible();
});

test("next step moves from quote to choice to booking without booking anything", async ({
  page,
}) => {
  const { owner, wedding, id } = await fixture("vd-next");
  await owner.client.rpc("create_proposal", {
    p_wedding: wedding,
    p_candidate: id,
    p_title: "Saturday package",
    p_received_on: "2026-11-03",
  });
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/discover/${id}?tab=availability`);
  const header = page.getByTestId("record-header");
  // With a quote, Mark as chosen opens in place on any section; Planning doesn't repeat it.
  await header.getByRole("button", { name: "Mark as chosen" }).click();
  const choose = page.getByRole("dialog", { name: `Choose ${LONG}` });
  await expect(choose).toBeVisible();
  await choose.getByRole("button", { name: "Mark as chosen" }).click();
  await expect(choose).toBeHidden();
  await expect(page.getByTestId("record-status")).toContainText("Chosen");
  const book = header.getByRole("link", { name: "Record the booking" });
  await expect(book).toHaveAttribute("href", `/app/${wedding}/discover/${id}/book`);
  await page.goto(`/app/${wedding}/discover/${id}`);
  await expect(page.getByRole("link", { name: "Record the booking" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Mark as chosen" })).toHaveCount(0);
  await expect(page.getByTestId("chosen-summary")).toContainText("Not booked yet");
  const stage = await withSuperuser(
    async (db) =>
      (await db.query("select stage from public.candidates where id = $1", [id])).rows[0]?.stage,
  );
  expect(stage).toBe("chosen");
});

test("Back returns to the filtered list on the same row, through any section", async ({ page }) => {
  const { owner, wedding, id } = await fixture("vd-back");
  await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Other Barn",
  });
  await signInViaUi(page, owner);
  const list = `/app/${wedding}/discover/venues?q=Wisteria&layout=table`;
  const expected = (url: URL) =>
    url.pathname === `/app/${wedding}/discover/venues` &&
    url.search === "?q=Wisteria&layout=table" &&
    url.hash === `#candidate-${id}`;

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(list);
  await page.getByRole("link", { name: LONG }).first().click();
  await page.waitForURL(/back=venues/);
  await openSection(page, "Availability");
  await openSection(page, "Notes");
  const back = page.getByRole("link", { name: "Back to Venues" });
  await expect(back).toBeVisible();
  await back.click();
  await expect(page).toHaveURL(expected);
  await expect(page.getByRole("searchbox").first()).toHaveValue("Wisteria");
  await expect(page.locator(`#candidate-${id}`)).toBeInViewport();
  await expect(page.getByText("Other Barn")).toHaveCount(0);

  // Desktop: the crumb names the list and goes to the same place.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(list);
  await page.getByRole("link", { name: LONG }).first().click();
  await page.waitForURL(/back=venues/);
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Venues" })
    .click();
  await expect(page).toHaveURL(expected);

  // A tampered or missing back falls back to the venue list.
  await page.goto(
    `/app/${wedding}/discover/${id}?back=${encodeURIComponent("https://evil.example")}`,
  );
  await expect(
    page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Venues" }),
  ).toHaveAttribute("href", `/app/${wedding}/discover/venues`);
});

test("a viewer sees identity, stage and conflicts with no commands they can't use", async ({
  page,
}) => {
  const { wedding, id } = await fixture("vd-viewer");
  const viewer = await appUser("vd-viewer-member");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.setViewportSize({ width: 320, height: 640 });
  for (const tab of ["", "?tab=details", "?tab=quotes"]) {
    await page.goto(`/app/${wedding}/discover/${id}${tab}`);
    const header = page.getByTestId("record-header");
    await expect(header.getByRole("heading", { level: 1, name: LONG })).toBeVisible();
    await expect(page.getByTestId("alert-capacity")).toBeVisible();
    // No next step to take; the menu offers only the website.
    await expect(header.getByRole("link", { name: /Add a quote|Record/ })).toHaveCount(0);
    await expect(header.getByRole("button", { name: "Mark as chosen" })).toHaveCount(0);
    await page.getByRole("button", { name: `More actions for ${LONG}` }).click();
    const sheet = page.getByRole("dialog", { name: LONG });
    await expect(sheet.getByRole("link", { name: /Visit website/ })).toBeVisible();
    await expect(sheet.getByRole("button", { name: /Edit|Remove/ })).toHaveCount(0);
    await expect(sheet.getByRole("link", { name: "Add a to-do" })).toHaveCount(0);
    await sheet.getByRole("button", { name: "Close" }).click();
  }
  // Files is for members who manage the budget; its old link falls back to Overview.
  await page.goto(`/app/${wedding}/discover/${id}?tab=files`);
  await expect(page.getByTestId("section-chooser").locator("summary")).toHaveText(
    "Section: Overview",
  );
});
