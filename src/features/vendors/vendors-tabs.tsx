import { SectionTabs } from "@/components/ui/section-tabs";

export type VendorsTab = "team" | "venues" | "vendors" | "compare" | "boards";

/**
 * The tab row across the Vendors section: the team you've booked, the two lists you're still
 * deciding from, quote comparisons and mood boards (ADR-080). Each tab is its own page, so links
 * and Back keep working. One row that scrolls sideways at 320px.
 * Under 1024px only: the desktop sidebar lists the same pages, so one control owns each level (RF-06B).
 */
export function VendorsTabs({ base, active }: { base: string; active: VendorsTab }) {
  return (
    <SectionTabs
      label="Vendors"
      basePath={`${base}/vendors`}
      active={active}
      className="lg:hidden"
      scroll
      tabs={[
        { id: "team", label: "My team", href: `${base}/vendors` },
        { id: "venues", label: "Venues", href: `${base}/discover/venues` },
        { id: "vendors", label: "Vendors", href: `${base}/discover/vendors` },
        { id: "compare", label: "Compare", href: `${base}/discover/compare` },
        { id: "boards", label: "Mood boards", href: `${base}/design` },
      ]}
    />
  );
}
