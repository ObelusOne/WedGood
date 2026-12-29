import { expect, type Locator, type Page } from "@playwright/test";

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Chooses an option in a SearchSelect (the searchable picker): opens it by its label, types
 * to filter, and clicks the option whose name starts with `option`.
 */
export async function pick(scope: Page | Locator, label: string, option: string) {
  await scope.getByRole("button", { name: new RegExp(`^${escape(label)}`) }).click();
  const search = scope.getByRole("combobox", { name: new RegExp(`^Search ${escape(label)}`) });
  await search.fill(option);
  await scope
    .getByRole("option", { name: new RegExp(`^${escape(option)}`) })
    .first()
    .click();
  await expect(search).toHaveCount(0);
}

/** The picker's trigger, whose name is its label followed by the chosen value. */
export function picker(scope: Page | Locator, label: string): Locator {
  return scope.getByRole("button", { name: new RegExp(`^${escape(label)}`) });
}

/**
 * Opens the venue/vendor form's collapsible sections (all of them, or those named) so the
 * fields inside can be filled. Sections that are already open stay open.
 */
export async function openSections(scope: Page | Locator, ...names: string[]) {
  // Quick add shows the website and name only until asked for the rest.
  const more = scope.getByRole("button", { name: "Add more details now" });
  if (await more.isVisible()) await more.click();
  const summaries = scope.locator("details > summary");
  await expect(summaries.first()).toBeVisible();
  for (const summary of await summaries.all()) {
    const title = (await summary.textContent()) ?? "";
    if (names.length > 0 && !names.some((n) => title.startsWith(n))) continue;
    if (!(await summary.evaluate((s) => (s.parentElement as HTMLDetailsElement).open)))
      await summary.click();
  }
}

/**
 * Opens one section's Edit tray on a venue or vendor page, by the tab it is on and the button's
 * name (such as "Edit contact details"), and returns the tray.
 */
export async function editSection(page: Page, tab: string | null, button: string) {
  if (tab) await openSection(page, tab);
  await page.getByRole("button", { name: button, exact: true }).click();
  const tray = page.getByRole("dialog");
  await expect(tray).toBeVisible();
  return tray;
}

/** Fit's sections on a venue or vendor record (RD-04A); the rest are top-level tabs. */
const FIT = /^(Details|Guests and spaces|Events|Availability|What's included)/;

/**
 * Opens one section of a venue or vendor record by its label: on a phone through the "Section"
 * chooser; on wider screens through its tab, or through Fit and then Fit's row for a Fit section.
 */
export async function openSection(page: Page, name: string) {
  const chooser = page.getByTestId("section-chooser");
  if (await chooser.isVisible()) {
    await chooser.locator("summary").click();
    await chooser.getByRole("link", { name, exact: true }).click();
    await expect(page.getByTestId("section-chooser").locator("summary")).toContainText(name);
  } else {
    const nav = page.getByRole("navigation", { name: "Record sections" });
    if (FIT.test(name) && !(await page.getByTestId("fit-sections").isVisible()))
      await nav.getByRole("link", { name: "Info", exact: true }).click();
    await nav.getByRole("link", { name, exact: true }).click();
    await expect(nav.locator('[aria-current="page"]')).toHaveText(name);
  }
}

/** Runs a command from the record's "More actions for [name]" menu (anchored menu or phone sheet). */
export async function recordCommand(page: Page, command: string | RegExp) {
  await page.getByRole("button", { name: /^More actions for / }).click();
  const item = page
    .getByRole("menuitem", { name: command })
    .or(page.getByRole("dialog").getByRole("button", { name: command }));
  await item.click();
}

/** After a quick add the new record opens; this returns to the list it was added from. */
export async function backToList(page: Page, path: string) {
  await page.waitForURL(/\/discover\/[0-9a-f-]{36}$/);
  await page.goto(path);
}

/** Opens the Filters panel of a list's filter bar, if it isn't open already. */
export async function openFilters(page: Page) {
  const toggle = page.getByRole("search").getByRole("button", { name: /^Filters/ });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

/** Opens a list's View control (RD-01D), if the page has one and it isn't open already. */
export async function openView(page: Page) {
  const menu = page.getByTestId("view-menu");
  if ((await menu.count()) === 0) return;
  if (!(await menu.evaluate((d) => (d as HTMLDetailsElement).open))) {
    await menu.locator("summary").click();
  }
  await expect(menu).toHaveJSProperty("open", true);
}

/**
 * Pins a workspace's saved list layout for this browser, the way choosing a default view does, so a
 * spec can test the List without depending on the screen. Without a choice the guest list is a table
 * on a laptop and a list on a phone (RF-07A).
 */
export async function pinLayout(page: Page, workspaceId: string, view: "table" | "list" | "grid") {
  await page.context().addCookies([
    {
      name: `wg-view-${workspaceId}`,
      value: view,
      domain: "localhost",
      path: `/app/${workspaceId}`,
    },
  ]);
}
