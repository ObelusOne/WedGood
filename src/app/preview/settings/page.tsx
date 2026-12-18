import type { Metadata } from "next";
import { getNavGroup } from "@/components/shell/nav-groups";
import { SectionOverview } from "@/components/shell/section-overview";

const group = getNavGroup("settings");

export const metadata: Metadata = { title: group.label };

export default function PreviewSettingsPage() {
  return <SectionOverview group={group} />;
}
