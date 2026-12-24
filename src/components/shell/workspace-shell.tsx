import { Suspense, type ReactNode } from "react";
import { navGroups, sectionsFor, type WorkspaceNavItems } from "./nav-groups";
import { AccountMenu, type AccountMenuProps } from "./account-menu";
import { Hallmark } from "./hallmark";
import { NavRecordProvider } from "./nav-record";
import { BottomNav, SidebarNav, WorkspaceNavigation } from "./workspace-nav";

/**
 * Authenticated-workspace chrome: masthead, desktop sidebar (≥1024px) and mobile/tablet bottom
 * navigation. The masthead holds the wedding name, quick add and the account menu; the same menu
 * sits at the foot of the sidebar (RF-06A). `notice` renders above page content (used for the
 * sample-data label in the preview).
 */
export function WorkspaceShell({
  basePath,
  navItems,
  workspaceName,
  badge,
  notice,
  account,
  mastheadAction,
  children,
}: {
  basePath: string;
  navItems?: WorkspaceNavItems;
  workspaceName: string;
  /** A label beside the wedding name (the preview's "Sample data"). */
  badge?: ReactNode;
  notice?: ReactNode;
  /** The account menu's content, shown as an avatar in the masthead and at the foot of the sidebar. */
  account?: Omit<AccountMenuProps, "placement">;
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
  return (
    <NavRecordProvider>
      {/* `data-shell-*` marks what focus mode hides or widens (RF-06C, globals.css). */}
      <div
        data-shell-grid
        className="min-h-dvh lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)] print:block"
      >
        <aside
          data-shell-chrome
          className="sticky top-0 hidden h-dvh flex-col border-r border-border-hairline bg-surface px-4 py-6 xl:px-5 lg:flex print:hidden"
        >
          <Hallmark />
          <SidebarNav {...navigation} />
          {account && (
            <div className="mt-auto shrink-0 pt-3">
              <Suspense fallback={null}>
                <AccountMenu {...account} placement="sidebar" />
              </Suspense>
            </div>
          )}
        </aside>

        <div className="flex min-w-0 flex-col">
          {/* Above a table's sticky header (z-20), so the Quick add menu that opens from here is never covered. */}
          <header
            data-shell-chrome
            className="glass sticky top-0 z-30 border-b border-border-hairline print:hidden"
          >
            <div className="flex min-h-16 items-center justify-between gap-3 px-margin-mobile md:px-8 lg:px-12">
              <div className="min-w-0">
                <p className="truncate font-serif text-headline-sm text-ink">{workspaceName}</p>
                {badge && <div className="sm:hidden">{badge}</div>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {badge && <div className="hidden sm:block">{badge}</div>}
                {mastheadAction}
                {account && (
                  <div className="lg:hidden">
                    {/* The tray reads the URL, so a prerendered page (the sample) waits for the browser. */}
                    <Suspense fallback={null}>
                      <AccountMenu {...account} placement="masthead" />
                    </Suspense>
                  </div>
                )}
              </div>
            </div>
          </header>

          {notice}

          <main
            id="main"
            tabIndex={-1}
            className="flex-1 px-margin-mobile pt-6 pb-32 md:px-8 lg:px-12 lg:pb-16 print:p-0"
          >
            <div data-shell-content className="mx-auto w-full max-w-6xl">
              <div data-shell-chrome className="print:hidden">
                <WorkspaceNavigation {...navigation} />
              </div>
              {children}
            </div>
          </main>
        </div>

        <div data-shell-chrome>
          <BottomNav {...navigation} />
        </div>
      </div>
    </NavRecordProvider>
  );
}
