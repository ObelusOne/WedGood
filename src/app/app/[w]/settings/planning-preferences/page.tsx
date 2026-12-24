import type { Metadata } from "next";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { SettingsScopeNote } from "@/features/workspace/settings-scope-note";
import { PlanningPreferencesForm } from "@/features/workspace/planning-preferences-form";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadWeddingSettings } from "@/server/workspace/queries";

export const metadata: Metadata = { title: "Planning preferences" };

/**
 * What the couple is looking for, kept in one place: dates, regions, needs, priorities, the
 * airport travel limit and estimate, and how venue ratings are weighted. Vendors and venue
 * pages read these; they link here to change them. `?weights=1` opens the scoring weights.
 */
export default async function PlanningPreferencesPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<{ weights?: string | string[] }>;
}) {
  const access = await requireWorkspace((await params).w);
  const [settings, query] = await Promise.all([
    loadWeddingSettings(access.wedding.id),
    searchParams,
  ]);
  return (
    <PageTemplate
      kind="reading"
      header={
        <PageHeader
          title="Planning preferences"
          detail="What you're looking for. Vendors and saved venues are checked against these, and the scoring weights decide how venue ratings add up."
        />
      }
    >
      <SettingsScopeNote scope="wedding" />
      <PlanningPreferencesForm
        workspaceId={settings.id}
        version={settings.version}
        defaults={settings.planningPreferences}
        weights={settings.venueScoreWeights}
        airportEstimate={settings.airportTravelMinutes}
        openWeights={query.weights === "1"}
        readOnly={!hasCapability(access, "settings.edit")}
      />
    </PageTemplate>
  );
}
