/**
 * Who a Settings choice reaches (RD-07D). Wedding details change what everyone sees on every
 * device. Display choices are a person's own, kept in one browser: appearance for every wedding
 * opened there, the default list view for one wedding only (ADR-041, ADR-045). Pure text and
 * grouping, so the landing page, each page's heading and the tests agree on one wording.
 */
import type { Capability } from "@/domain/permissions";

export type SettingsScope = "wedding" | "browser" | "browser-wedding";

export const SETTINGS_SCOPES: Record<SettingsScope, { label: string; detail: string }> = {
  wedding: {
    label: "Shared with this wedding",
    detail:
      "Everyone who opens this wedding sees these, on every device. A change reaches them as soon as you save.",
  },
  browser: {
    label: "Just you, in this browser",
    detail:
      "Applies to every wedding you open in this browser. Nobody else sees it, and it does not follow you to another device.",
  },
  "browser-wedding": {
    label: "Just you, in this browser, for this wedding",
    detail:
      "Applies to this wedding only, in this browser. Other weddings keep their own choice, nobody else sees it, and it does not follow you to another device.",
  },
};

export type SettingsGroup = {
  id: "wedding" | "people" | "you";
  title: string;
  description: string;
  paths: readonly string[];
};

export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  {
    id: "wedding",
    title: "This wedding",
    description: "Shared with everyone who opens it.",
    paths: [
      "settings/event",
      "settings/planning-preferences",
      "settings/regions",
      "settings/reading",
      "settings/forwarding",
    ],
  },
  {
    id: "people",
    title: "People",
    description: "Who can open this wedding and what they can do.",
    paths: ["settings/members"],
  },
  {
    id: "you",
    title: "Just for you",
    description: "Kept in this browser. Nobody else sees these.",
    paths: ["settings/display"],
  },
];

/** The capability that lets a member change what a Settings page holds; `null` when anyone may. */
export const SETTINGS_CHANGE_CAPABILITY: Readonly<Record<string, Capability | null>> = {
  "settings/event": "settings.edit",
  "settings/planning-preferences": "settings.edit",
  "settings/regions": "vendors.manage",
  "settings/reading": "workspace.manage",
  "settings/forwarding": "budget.manage",
  "settings/members": "members.manage",
  "settings/display": null,
};

/**
 * Sorts the permitted Settings pages into their groups, keeping each group's own order. A page that
 * no group names still shows, under "More", so a new page is never hidden by an out-of-date list.
 */
export function groupSettingsItems<T extends { path: string }>(
  items: readonly T[],
): { id: string; title: string; description: string; items: T[] }[] {
  const named = new Set(SETTINGS_GROUPS.flatMap((g) => g.paths));
  const groups = SETTINGS_GROUPS.map((g) => ({
    id: g.id as string,
    title: g.title,
    description: g.description,
    items: g.paths.flatMap((path) => items.filter((i) => i.path === path)),
  }));
  const rest = items.filter((i) => !named.has(i.path));
  if (rest.length) groups.push({ id: "more", title: "More", description: "", items: [...rest] });
  return groups.filter((g) => g.items.length > 0);
}
