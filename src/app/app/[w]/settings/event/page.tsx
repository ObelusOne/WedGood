import type { Metadata } from "next";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { listTimeZones, minorToMajorInput } from "@/domain/wedding/settings";
import { SettingsScopeNote } from "@/features/workspace/settings-scope-note";
import { SettingsForm } from "@/features/workspace/settings-form";
import { SidesSection } from "@/features/guests/sides-section";
import { loadGuestSides } from "@/server/guests/queries";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadWeddingSettings } from "@/server/workspace/queries";
import { updateWorkspaceSettings } from "@/server/workspace/actions";

export const metadata: Metadata = { title: "Wedding details" };

export default async function EventSettingsPage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const [s, sides] = await Promise.all([
    loadWeddingSettings(access.wedding.id),
    loadGuestSides(access.wedding.id),
  ]);
  const canEdit = hasCapability(access, "settings.edit");
  const zones = listTimeZones();
  return (
    <PageTemplate
      kind="reading"
      header={
        <PageHeader
          title="Wedding details"
          detail="Your names, date, location and targets feed the rest of your plan. Leave anything blank until you know it."
        />
      }
    >
      <SettingsScopeNote scope="wedding" />
      <SettingsForm
        action={updateWorkspaceSettings}
        timeZones={zones.includes(s.timezone) ? zones : [...zones, s.timezone]}
        submitLabel="Save changes"
        pendingLabel="Saving…"
        readOnly={!canEdit}
        hidden={{ workspaceId: s.id, version: String(s.version) }}
        defaults={{
          partnerOneName: s.partnerOneName ?? "",
          partnerTwoName: s.partnerTwoName ?? "",
          name: s.name,
          date: s.date ?? "",
          timezone: s.timezone,
          baseCurrency: s.baseCurrency,
          targetBudget: minorToMajorInput(s.targetBudgetMinor, s.baseCurrency),
          targetGuestCount: s.targetGuestCount === null ? "" : String(s.targetGuestCount),
          location: s.location ?? "",
        }}
      />
      <SidesSection workspaceId={s.id} sides={sides} canEdit={canEdit} />
    </PageTemplate>
  );
}
