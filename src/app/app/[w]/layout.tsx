import type { Metadata } from "next";
import type { ReactNode } from "react";
import { WorkspaceShell } from "@/components/shell/workspace-shell";
import { FormErrorFocus } from "@/components/ui/form-error-focus";
import { ToastProvider } from "@/components/ui/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ROLE_LABELS } from "@/domain/permissions";
import { signOut } from "@/server/auth/actions";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { QuickAddMenu, type QuickAddKey } from "@/features/workspace/quick-add-menu";
import { workspaceNavigation } from "@/server/workspace/navigation";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ w: string }>;
}) {
  const { w } = await params;
  // Guards every page beneath this layout; pages and actions re-check on their own.
  const access = await requireWorkspace(w);
  const base = `/app/${access.wedding.id}`;
  // Quick add offers only what this member may do; each page and action checks again.
  const quickAdd = (
    [
      ["todo", "plan.edit"],
      ["venue", "vendors.manage"],
      ["vendor", "vendors.manage"],
      ["guest", "guests.manage"],
      ["event", "guests.manage"],
      ["cost", "budget.manage"],
    ] as const
  ).flatMap(([key, capability]): QuickAddKey[] => (hasCapability(access, capability) ? [key] : []));
  return (
    // Outside the shell so the masthead quick add (a toast user) sits inside it too.
    <ToastProvider>
      <WorkspaceShell
        basePath={base}
        workspaceName={access.wedding.name}
        navItems={workspaceNavigation(access)}
        badge={<Badge tone="neutral">{ROLE_LABELS[access.membership.role]}</Badge>}
        mastheadAction={
          quickAdd.length > 0 ? (
            <QuickAddMenu workspaceId={access.wedding.id} items={quickAdd} />
          ) : undefined
        }
        sidebarFooter={
          <form action={signOut} className="space-y-2">
            <p className="truncate text-body-sm text-ink-muted">{access.user.email}</p>
            <Button type="submit" variant="outline" size="sm" className="w-full">
              Sign out
            </Button>
          </form>
        }
      >
        <FormErrorFocus />
        {children}
      </WorkspaceShell>
    </ToastProvider>
  );
}
