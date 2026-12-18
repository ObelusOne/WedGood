import { Laptop, Users } from "lucide-react";
import { SETTINGS_SCOPES, type SettingsScope } from "@/domain/wedding/settings-scope";

/**
 * Says who a Settings page's choices reach (RD-07D): the whole wedding, or only this person in
 * this browser. Shown under each page's heading and on each Display card.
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
        {name && scope !== "browser" ? <>For {name}. </> : null}
        {detail}
      </span>
    </p>
  );
}
