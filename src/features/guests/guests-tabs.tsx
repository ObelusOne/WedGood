import { SectionTabs } from "@/components/ui/section-tabs";

export type GuestsTab = "dashboard" | "list" | "invitations";

/** The pages that carry the tab row, by their path in the workspace (the shell reads this too). */
export const GUESTS_TAB_PATHS: Readonly<Record<GuestsTab, string>> = {
  dashboard: "guests/overview",
  list: "guests",
  invitations: "guests/invitations",
};

/**
 * The tab row across Guests (ADR-076, GC-6): the Dashboard, the Guest list and Invitations &
 * replies. Each tab is its own page, so links and Back keep working; Seating, Meals and the Guest
 * website stay tools. Drawn only for people who manage guests (everyone else has the Dashboard
 * alone), at every width (ADR-077, GC-7): on desktop the sidebar lists the same pages too, an
 * accepted exception to RF-06B so the tools stay findable.
 */
export function GuestsTabs({ base, active }: { base: string; active: GuestsTab }) {
  return (
    <SectionTabs
      label="Guests"
      basePath={`${base}/${GUESTS_TAB_PATHS.dashboard}`}
      active={active}
      // One row: two rows at 320px would push the Guest list's first row below the bar (RD-05A).
      scroll
      tabs={[
        { id: "dashboard", label: "Dashboard", href: `${base}/${GUESTS_TAB_PATHS.dashboard}` },
        { id: "list", label: "Guest list", href: `${base}/${GUESTS_TAB_PATHS.list}` },
        {
          id: "invitations",
          label: "Invitations & replies",
          href: `${base}/${GUESTS_TAB_PATHS.invitations}`,
        },
      ]}
    />
  );
}
