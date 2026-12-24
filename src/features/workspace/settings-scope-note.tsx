import { Laptop, Users } from "lucide-react";
import { InfoNote } from "@/components/ui/info-note";
import { SETTINGS_SCOPES, type SettingsScope } from "@/domain/wedding/settings-scope";

/**
 * Says who a Settings page's choices reach (RD-07D): the whole wedding, or only this person in
 * this browser. Shown once under a page's heading. The short answer is in plain sight; what it
 * does and does not cover sits behind an Info button (RF-08A).
 */
export function SettingsScopeNote({ scope, name }: { scope: SettingsScope; name?: string }) {
  const Icon = scope === "wedding" ? Users : Laptop;
  const { label, detail } = SETTINGS_SCOPES[scope];
  return (
    <p
      className="flex items-start gap-2 text-body-sm text-ink-muted"
      data-testid="settings-scope"
      data-scope={scope}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>
        <span className="font-semibold text-ink">{label}.</span>{" "}
        {name && scope !== "browser" ? <>For {name}.</> : null}
        <InfoNote label={`What “${label}” means`}>{detail}</InfoNote>
      </span>
    </p>
  );
}
