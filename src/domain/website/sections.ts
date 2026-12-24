/**
 * The sections a guest's website shows and the order of its menu (RF-04A). Pure: it reads only the
 * public site, so a section with nothing in it has no heading and no menu entry.
 */
import type { PublicSite } from "./site";

export type SiteMenuId = "events" | "story" | "travel" | "stay" | "registry" | "faq";

export const SITE_MENU_LABELS: Record<SiteMenuId, string> = {
  events: "Events",
  story: "Story",
  travel: "Travel",
  stay: "Stay",
  registry: "Registry",
  faq: "FAQ",
};

/** The element id of a section, shared by the menu link and the heading it points at. */
export const sectionAnchor = (id: SiteMenuId | "rsvp") => `site-${id}`;

export function siteMenu(
  site: Pick<PublicSite, "events" | "story" | "travel" | "hotels" | "registry" | "faq">,
): { id: SiteMenuId; label: string }[] {
  const present: [SiteMenuId, boolean][] = [
    ["events", site.events.length > 0],
    ["story", Boolean(site.story)],
    ["travel", Boolean(site.travel)],
    ["stay", (site.hotels?.length ?? 0) > 0],
    ["registry", site.registry.length > 0],
    ["faq", site.faq.length > 0],
  ];
  return present.filter(([, on]) => on).map(([id]) => ({ id, label: SITE_MENU_LABELS[id] }));
}
