import { describe, expect, it } from "vitest";
import { ROLE_DESCRIPTIONS, MEMBERSHIP_ROLES, can } from "@/domain/permissions";
import {
  SETTINGS_CHANGE_CAPABILITY,
  SETTINGS_GROUPS,
  SETTINGS_SCOPES,
  groupSettingsItems,
} from "./settings-scope";

const item = (path: string) => ({ path, label: path });

describe("groupSettingsItems", () => {
  it("groups the permitted pages in the groups' own order", () => {
    const groups = groupSettingsItems([
      item("settings/display"),
      item("settings/members"),
      item("settings/regions"),
      item("settings/event"),
    ]);
    expect(groups.map((g) => g.id)).toEqual(["wedding", "people", "you"]);
    expect(groups[0]?.items.map((i) => i.path)).toEqual(["settings/event", "settings/regions"]);
  });

  it("drops a group the member has no page in", () => {
    const groups = groupSettingsItems([item("settings/event"), item("settings/display")]);
    expect(groups.map((g) => g.id)).toEqual(["wedding", "you"]);
  });

  it("keeps a page no group names, under More", () => {
    const groups = groupSettingsItems([item("settings/event"), item("settings/billing")]);
    expect(groups.at(-1)).toMatchObject({ id: "more", items: [{ path: "settings/billing" }] });
  });

  it("returns nothing when there are no pages", () => {
    expect(groupSettingsItems([])).toEqual([]);
  });

  it("names every grouped page exactly once and declares who may change it", () => {
    const paths = SETTINGS_GROUPS.flatMap((g) => g.paths);
    expect(new Set(paths).size).toBe(paths.length);
    for (const path of paths) expect(SETTINGS_CHANGE_CAPABILITY).toHaveProperty([path]);
  });
});

describe("scopes and role descriptions", () => {
  it("separates the browser-wide and the per-wedding browser choice", () => {
    expect(SETTINGS_SCOPES.browser.detail).toMatch(/every wedding/);
    expect(SETTINGS_SCOPES["browser-wedding"].detail).toMatch(/this wedding only/);
    expect(SETTINGS_SCOPES.wedding.label).not.toMatch(/browser/);
  });

  it("describes every role, and only an owner or an allowed partner is said to manage people", () => {
    for (const role of MEMBERSHIP_ROLES) expect(ROLE_DESCRIPTIONS[role].length).toBeGreaterThan(20);
    expect(ROLE_DESCRIPTIONS.viewer).toMatch(/cannot change anything/i);
    // The wording is only honest while the matrix says the same thing.
    expect(can("viewer", "plan.edit")).toBe(false);
    expect(can("partner", "site.publish")).toBe(true);
    expect(ROLE_DESCRIPTIONS.partner).toMatch(/publish the guest website/);
    expect(can("partner", "members.manage")).toBe(false);
    expect(can("partner", "members.manage", { manage_members: true })).toBe(true);
    expect(can("editor", "site.publish")).toBe(false);
    expect(ROLE_DESCRIPTIONS.editor).toMatch(/only the areas an owner opens/);
  });
});
