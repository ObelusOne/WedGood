import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { WorkspacePageHeading } from "@/components/shell/workspace-page-heading";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  SETTINGS_CHANGE_CAPABILITY,
  SETTINGS_SCOPES,
  groupSettingsItems,
  type SettingsScope,
} from "@/domain/wedding/settings-scope";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { workspaceNavigation } from "@/server/workspace/navigation";

export const metadata: Metadata = { title: "Settings" };

/** Who each page reaches, in a few words (the page itself explains in full). */
const PAGE_SCOPE: Record<string, SettingsScope> = {
  "settings/event": "wedding",
  "settings/planning-preferences": "wedding",
  "settings/regions": "wedding",
  "settings/members": "wedding",
  "settings/display": "browser",
};

export default async function SettingsPage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const items = workspaceNavigation(access).settings ?? [];
  const groups = groupSettingsItems(items);
  return (
    <div className="space-y-6">
      <WorkspacePageHeading
        title="Settings"
        description={
          <>
            For <span className="font-semibold text-ink">{access.wedding.name}</span>. Each page
            says who sees a change.
          </>
        }
      />
      {groups.length ? (
        <ul aria-label="Settings tools" className="space-y-6">
          {groups.map((group) => (
            <li key={group.id}>
              <section aria-labelledby={`settings-group-${group.id}`} className="space-y-2">
                <div>
                  <h2 id={`settings-group-${group.id}`} className="font-serif text-headline-sm">
                    {group.title}
                  </h2>
                  {group.description && (
                    <p className="text-body-sm text-ink-muted">{group.description}</p>
                  )}
                </div>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {group.items.map((item) => {
                    const needs = SETTINGS_CHANGE_CAPABILITY[item.path];
                    const viewOnly = needs ? !hasCapability(access, needs) : false;
                    const scope = PAGE_SCOPE[item.path];
                    return (
                      <li key={item.path}>
                        <Link
                          href={`/app/${access.wedding.id}/${item.path}`}
                          className="flex min-h-16 items-center justify-between gap-3 rounded-card border border-border-hairline bg-surface px-4 py-3 hover:bg-surface-sunken"
                        >
                          <span className="min-w-0 space-y-1">
                            <span className="block font-semibold text-action-emphasis">
                              {item.label}
                              {viewOnly && (
                                <Badge tone="neutral" className="ml-2 align-middle">
                                  View only
                                </Badge>
                              )}
                            </span>
                            <span className="block text-body-sm text-ink-muted">
                              {item.description}
                            </span>
                            {scope === "browser" && (
                              <span className="block text-body-sm text-ink-muted">
                                {SETTINGS_SCOPES.browser.label}.
                              </span>
                            )}
                          </span>
                          <ChevronRight
                            aria-hidden="true"
                            className="size-5 shrink-0 text-ink-muted"
                          />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            </li>
          ))}
        </ul>
      ) : (
        <Card>
          <p className="text-body-md text-ink-muted">No settings are available for your role.</p>
        </Card>
      )}
      <Link href="/app?all=1" className="tool-link gap-1 text-action-emphasis">
        All workspaces <ArrowUpRight aria-hidden="true" className="size-4" />
      </Link>
    </div>
  );
}
