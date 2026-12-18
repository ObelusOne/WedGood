import type { ReactNode } from "react";
import { House, Settings } from "lucide-react";
import Link from "next/link";
import { navGroups, sectionsFor, type WorkspaceNavItems } from "./nav-groups";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { Hallmark } from "./hallmark";
import { BottomNav, SidebarNav, WorkspaceNavigation } from "./workspace-nav";

/**
 * Authenticated-workspace chrome: masthead, desktop sidebar (≥1024px) and
 * mobile/tablet bottom navigation. `notice` renders above page content (used
 * for the sample-data label in the preview).
 */
export function WorkspaceShell({
  basePath,
  navItems,
  workspaceName,
  badge,
  headerAction,
  notice,
  sidebarFooter,
  mastheadAction,
  children,
}: {
  basePath: string;
  navItems?: WorkspaceNavItems;
  workspaceName: string;
  badge?: ReactNode;
  headerAction?: ReactNode;
  notice?: ReactNode;
  sidebarFooter?: ReactNode;
  /** Quick add: a masthead button in reserved space, so it never covers page content (RD-01B). */
  mastheadAction?: ReactNode;
  children: ReactNode;
}) {
  // The sample workspace passes no items: it shows the same sections, with static pages.
  const navigation = {
    basePath,
    items: navItems ?? {},
    sections: navItems
      ? sectionsFor(navItems).filter(
          (section) => section.key !== "settings" || navItems.settings?.length,
        )
      : navGroups,
  };
  const settings = navigation.sections.some((section) => section.key === "settings");
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)] print:block">
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-border-hairline bg-surface px-4 py-6 xl:px-5 lg:flex print:hidden">
        <Hallmark />
        <SidebarNav {...navigation} />
        {sidebarFooter && <div className="mt-auto shrink-0 pt-3">{sidebarFooter}</div>}
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="glass sticky top-0 z-20 border-b border-border-hairline print:hidden">
          <div className="flex min-h-16 items-center justify-between gap-3 px-margin-mobile md:px-8 lg:px-12">
            <div className="flex min-w-0 items-center gap-3">
              <Link
                href={basePath}
                aria-label="Home"
                className="grid size-11 shrink-0 place-items-center rounded-control border border-border-control text-ink hover:bg-surface-sunken lg:hidden"
              >
                <House aria-hidden="true" className="size-5" strokeWidth={1.5} />
              </Link>
              <div className="min-w-0">
                <p className="truncate font-serif text-headline-sm text-ink">{workspaceName}</p>
                {badge && <div className="sm:hidden">{badge}</div>}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <ThemeToggle />
              {settings && (
                <Link
                  href={`${basePath}/settings`}
                  aria-label="Settings"
                  className="grid size-11 shrink-0 place-items-center rounded-control border border-border-control text-ink hover:bg-surface-sunken lg:hidden"
                >
                  <Settings aria-hidden="true" className="size-5" strokeWidth={1.5} />
                </Link>
              )}
              {headerAction}
              {mastheadAction}
              {badge && <div className="hidden sm:block">{badge}</div>}
            </div>
          </div>
        </header>

        {notice}

        <main
          id="main"
          tabIndex={-1}
          className="flex-1 px-margin-mobile pt-6 pb-32 md:px-8 lg:px-12 lg:pb-16 print:p-0"
        >
          <div className="mx-auto w-full max-w-6xl">
            <div className="print:hidden">
              <WorkspaceNavigation {...navigation} />
            </div>
            {children}
          </div>
        </main>
      </div>

      <BottomNav {...navigation} />
    </div>
  );
}
