import { SectionTabs } from "@/components/ui/section-tabs";

export type VendorsTab = "team" | "venues" | "vendors" | "compare";

/**
 * The tab row across the Vendors section: the team you've booked, the two lists you're still
 * deciding from, and quote comparisons. Each tab is its own page, so links and Back keep working.
 */
export function VendorsTabs({ base, active }: { base: string; active: VendorsTab }) {
  return (
    <SectionTabs
      label="Vendors"
      basePath={`${base}/vendors`}
      active={active}
      scroll
      tabs={[
        { id: "team", label: "My team", href: `${base}/vendors` },
        { id: "venues", label: "Venues", href: `${base}/discover/venues` },
        { id: "vendors", label: "Vendors", href: `${base}/discover/vendors` },
        { id: "compare", label: "Compare", href: `${base}/discover/compare` },
      ]}
    />
  );
}
