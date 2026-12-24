import { expect, type Locator, type Page } from "@playwright/test";

/** Opens the guest list's Add new menu and chooses one of its items (ADR-071). */
export async function addNew(page: Page, item: "Add a guest" | "Add a household") {
  await page.getByRole("button", { name: "Add new" }).click();
  await page.getByRole("menuitem", { name: item }).click();
  await expect(page.getByRole("dialog", { name: item })).toBeVisible();
}

/**
 * Chooses a household in the guest trays' household search: an existing one by name, or, when
 * none matches, "Add new household" for that name. "" chooses No household.
 */
export async function chooseHousehold(scope: Page | Locator, name: string) {
  await scope.getByRole("button", { name: /^Household \(optional\)/ }).click();
  const search = scope.getByRole("combobox", { name: /^Search Household/ });
  await search.fill(name === "" ? "No household" : name);
  const existing = scope.getByRole("option", {
    name: name === "" ? "No household" : name,
    exact: true,
  });
  if ((await existing.count()) > 0) await existing.first().click();
  else await scope.getByRole("option", { name: `Add new household “${name}”` }).click();
  await expect(search).toHaveCount(0);
}

/** The household search's button, whose name is its label and the chosen household. */
export const householdField = (scope: Page | Locator) =>
  scope.getByRole("button", { name: /^Household \(optional\)/ });
