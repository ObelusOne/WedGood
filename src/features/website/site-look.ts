import type { SiteTemplate } from "@/domain/website/site";

/**
 * How each template looks (RF-04A). Type, spacing and ornament only, built from semantic tokens so
 * both guest themes work. The site and the editor's template thumbnails read the same table, so a
 * thumbnail cannot drift from the page it stands for.
 */
export type SiteLook = {
  /** The page's width and the space between sections. */
  page: string;
  hero: string;
  /** The names: size and weight. */
  title: string;
  /** The date, place and countdown block under the names. */
  meta: string;
  /** A section's heading. */
  heading: string;
  /** An event, hotel or registry card. */
  card: string;
  /** Text alignment for short blocks under a heading. */
  align: string;
  /** The menu's alignment inside its bar. */
  menu: string;
  ornament: boolean;
  /** The frame around a photo: a mat, a soft panel, or none. */
  frame: string;
  /** The picture's own corners. */
  picture: string;
};

export const SITE_LOOK: Record<SiteTemplate, SiteLook> = {
  // Centred and calm: a gold ornament, generous serif names, hairline cards.
  classic: {
    page: "max-w-2xl space-y-12",
    hero: "items-center text-center py-6",
    title: "font-serif text-display-mobile md:text-display-lg",
    meta: "items-center",
    heading: "text-center font-serif text-headline-md",
    card: "",
    align: "text-center",
    menu: "sm:justify-center",
    ornament: true,
    frame: "rounded-card border border-border-hairline bg-surface p-2 shadow-sm",
    picture: "rounded-[0.75rem]",
  },
  // Soft colour and rounded shapes: a tinted hero panel and sunken, softer cards.
  garden: {
    page: "max-w-2xl space-y-10",
    hero: "items-center rounded-card bg-action-secondary-subtle px-5 py-12 text-center",
    title: "font-serif text-display-mobile italic md:text-display-lg",
    meta: "items-center",
    heading: "text-center font-serif text-headline-md",
    card: "bg-surface-sunken shadow-none",
    align: "text-center",
    menu: "sm:justify-center",
    ornament: true,
    frame: "",
    picture: "rounded-[2rem]",
  },
  // Left-aligned and airy: no ornament, large type, hairline rules instead of boxes.
  modern: {
    page: "max-w-3xl space-y-12",
    hero: "items-start pb-4 pt-4 text-left",
    title: "font-sans text-display-mobile font-light tracking-tight md:text-display-lg",
    meta: "items-start",
    heading:
      "border-t border-border-hairline pt-4 text-left font-sans text-label-lg font-semibold uppercase tracking-[0.12em]",
    card: "rounded-none border-0 bg-transparent p-0! shadow-none",
    align: "text-left",
    menu: "",
    ornament: false,
    frame: "",
    picture: "rounded-none",
  },
};
