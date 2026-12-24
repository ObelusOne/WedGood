import type { Metadata } from "next";
import type { ReactNode } from "react";
import { WorkspaceShell } from "@/components/shell/workspace-shell";
import { FormErrorFocus } from "@/components/ui/form-error-focus";
import { CelebrationProvider } from "@/components/celebration/celebration-provider";
import { ToastProvider } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { ROLE_LABELS } from "@/domain/permissions";
import { signOut } from "@/server/auth/actions";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { QuickAddMenu, type QuickAddKey } from "@/features/workspace/quick-add-menu";
import { WorkspaceSearch } from "@/features/workspace/workspace-search";
import { searchableKinds } from "@/domain/search";
import { loadOtherWorkspaces } from "@/server/workspace/memberships";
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
  const navItems = workspaceNavigation(access);
  const otherWorkspaces = await loadOtherWorkspaces(access.user.id, access.wedding.id);
  // What the bottom bar no longer holds, for the members who can open it. Each page checks again.
  const accountLinks = [
    // Only for a member who can create packages; the Share page opens onto them.
    ...(navItems.share?.length ? [{ label: "Share", href: `${base}/share` }] : []),
    { label: "Shared with you", href: `${base}/shared` },
    ...(navItems.settings?.length ? [{ label: "Settings", href: `${base}/settings` }] : []),
  ];
  const email = access.user.email ?? "";
  return (
    // Outside the shell so the masthead quick add (a toast user) sits inside it too.
    <ToastProvider>
      <CelebrationProvider>
        <WorkspaceShell
          basePath={base}
          workspaceName={access.wedding.name}
          navItems={navItems}
          account={{
            initial: (email || access.wedding.name).charAt(0),
            title: email || access.wedding.name,
            role: ROLE_LABELS[access.membership.role],
            links: accountLinks,
            workspaces: otherWorkspaces.map(({ id, name }) => ({ id, name, href: `/app/${id}` })),
            allWorkspacesHref: "/app?all=1",
            signOut: (
              <form action={signOut}>
                <Button type="submit" variant="outline" className="w-full">
                  Sign out
                </Button>
              </form>
            ),
          }}
          mastheadAction={
            <>
              <WorkspaceSearch
                workspaceId={access.wedding.id}
                kinds={searchableKinds({ guests: hasCapability(access, "guests.manage") })}
              />
              {quickAdd.length > 0 && (
                <QuickAddMenu workspaceId={access.wedding.id} items={quickAdd} />
              )}
            </>
          }
        >
          <FormErrorFocus />
          {children}
        </WorkspaceShell>
      </CelebrationProvider>
    </ToastProvider>
  );
}
