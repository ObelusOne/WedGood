"use client";

import {
  CalendarHeart,
  ChevronDown,
  House,
  Send,
  Settings,
  Store,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useId, useState } from "react";
import { planReturn } from "@/domain/tasks/return-path";
import { BreadcrumbTrail } from "./breadcrumb-trail";
import { LinkPending } from "./link-pending";
import { useNavRecord } from "./nav-record";
import { cn } from "@/lib/cn";
import {
  navHref,
  workspaceCrumbs,
  workspaceNavLocation,
  type NavGroupKey,
  type NavSection,
  type WorkspaceNavItem,
  type WorkspaceNavItems,
} from "./nav-groups";

const icons: Record<NavGroupKey, LucideIcon> = {
  home: House,
  plan: CalendarHeart,
  guests: Users,
  vendors: Store,
  money: Wallet,
  share: Send,
  settings: Settings,
};

type NavProps = {
  basePath: string;
  items: WorkspaceNavItems;
  sections: readonly NavSection[];
};

function useLocation({ basePath, items, sections }: NavProps) {
  const pathname = usePathname();
  const record = useNavRecord();
  const path = pathname === basePath ? "" : pathname.slice(basePath.length + 1);
  const location = workspaceNavLocation(path, items, sections, record);
  return { path, group: location?.group, item: location?.item, record };
}

function SubpageLinks({
  items,
  basePath,
  activeItem,
  path,
}: {
  items: readonly WorkspaceNavItem[];
  basePath: string;
  activeItem?: WorkspaceNavItem | undefined;
  path: string;
}) {
  return items.map((item) => (
    <li key={item.path}>
      <Link
        href={`${basePath}/${item.path}`}
        aria-current={
          item.path === path ? "page" : activeItem?.path === item.path ? "location" : undefined
        }
        className={cn(
          "flex min-h-11 items-center justify-between gap-2 rounded-control px-3 py-1 text-body-sm font-semibold",
          activeItem?.path === item.path
            ? "bg-nav-selected-bg text-nav-selected"
            : "text-ink-muted hover:bg-surface-muted hover:text-ink",
        )}
      >
        {item.label}
        <LinkPending />
      </Link>
    </li>
  ));
}

/** Desktop sidebar navigation (≥1024px). */
export function SidebarNav({ basePath, items, sections }: NavProps) {
  const { group: activeGroup, path, item } = useLocation({ basePath, items, sections });
  const id = useId();
  const [disclosure, setDisclosure] = useState<{
    path: string;
    group: NavGroupKey;
    open: boolean;
  }>();
  const expandedGroup =
    disclosure?.path === path ? (disclosure.open ? disclosure.group : undefined) : activeGroup?.key;
  return (
    <nav aria-label="Workspace" className="mt-6 min-h-0 overflow-y-auto pb-2">
      <ul className="space-y-1">
        {sections.map((group) => {
          const Icon = icons[group.key];
          const active = group.key === activeGroup?.key;
          const pages = items[group.key] ?? [];
          const open = expandedGroup === group.key;
          const idForGroup = `${id}-${group.key}`;
          return (
            <li key={group.key}>
              <div
                className={cn(
                  "flex min-h-11 items-stretch rounded-control",
                  active
                    ? "bg-nav-selected-bg text-nav-selected"
                    : "text-ink-muted hover:bg-surface-muted hover:text-ink",
                )}
              >
                <Link
                  href={navHref(basePath, group)}
                  aria-current={active ? (path === group.segment ? "page" : "location") : undefined}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-control px-3 text-label-lg font-semibold"
                >
                  <Icon aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.5} />
                  {group.label}
                  <LinkPending className="ml-auto" />
                </Link>
                {pages.length > 0 && (
                  <button
                    type="button"
                    aria-label={`${group.label} pages`}
                    aria-expanded={open}
                    aria-controls={idForGroup}
                    className="grid min-h-11 w-11 shrink-0 place-items-center rounded-control hover:bg-surface-sunken"
                    onClick={() => setDisclosure({ path, group: group.key, open: !open })}
                  >
                    <ChevronDown
                      aria-hidden="true"
                      className={cn("size-4", !open && "-rotate-90")}
                    />
                  </button>
                )}
              </div>
              {pages.length > 0 && (
                <ul
                  id={idForGroup}
                  hidden={!open}
                  className="mt-1 ml-4 space-y-0.5 border-l border-border-hairline py-0.5 pr-1 pl-3"
                >
                  <SubpageLinks items={pages} basePath={basePath} activeItem={item} path={path} />
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

const BAR_SECTIONS: readonly NavGroupKey[] = ["home", "plan", "guests", "vendors", "money"];

/** Mobile and tablet bottom navigation (<1024px). */
export function BottomNav({ basePath, items, sections }: NavProps) {
  const { group: activeGroup, path } = useLocation({ basePath, items, sections });
  // Home and the four sections you work in. Share and Settings are in the account menu (RF-06A).
  const destinations = sections.filter(({ key }) => BAR_SECTIONS.includes(key));
  return (
    <nav
      aria-label="Workspace"
      className="glass fixed inset-x-0 bottom-0 z-30 border-t border-border-hairline pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden"
    >
      <ul className="mx-auto grid max-w-xl grid-cols-5">
        {destinations.map((group) => {
          const Icon = icons[group.key];
          const active = group.key === activeGroup?.key;
          return (
            <li key={group.key}>
              <Link
                href={navHref(basePath, group)}
                aria-current={active ? (path === group.segment ? "page" : "location") : undefined}
                className={cn(
                  "relative flex min-h-16 flex-col items-center justify-center gap-1 text-label-md font-semibold tracking-normal",
                  active ? "text-nav-selected" : "text-ink-muted hover:text-ink",
                )}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-nav-selected"
                  />
                )}
                <span
                  className={cn(
                    "flex h-7 w-11 items-center justify-center rounded-full",
                    active && "bg-nav-selected-bg",
                  )}
                >
                  <Icon aria-hidden="true" className="size-5" strokeWidth={1.5} />
                </span>
                {group.label}
                <LinkPending className="absolute top-2 left-1/2 ml-4" />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Sections whose tool pages carry their own row of the section's pages (VendorsTabs on My team,
 * Venues, Vendors and Compare), drawn under 1024px only. There the shell adds no second control for
 * the same level.
 */
const sectionsWithTabs: ReadonlySet<NavGroupKey> = new Set(["vendors"]);

/**
 * Guests' Dashboard, Guest list and Invitations & replies carry GuestsTabs (GC-6) for people who
 * manage guests, the ones whose menu lists the Guest list; its tools (Seating, Meals, Guest
 * website) keep the chooser.
 */
const GUESTS_TAB_PAGES: readonly string[] = ["guests/overview", "guests", "guests/invitations"];
function hasOwnTabs(key: NavGroupKey, path: string, subpages: readonly WorkspaceNavItem[]) {
  if (sectionsWithTabs.has(key)) return true;
  return (
    key === "guests" &&
    GUESTS_TAB_PAGES.includes(path) &&
    subpages.some((page) => page.path === "guests")
  );
}

/**
 * The page-level navigation above each workspace page, one control per level (RD-02A,
 * docs/04-UX-FLOWS.md). The sidebar owns sections on desktop and the bottom bar on phones.
 * - A section's landing, overview or one of its pages: on phones a labeled chooser of the section's
 *   pages, unless the page has the section's own tab row; on desktop nothing, because the sidebar
 *   lists them (RF-06B).
 * - Anything deeper: on phones a short link to the parent; on desktop the full breadcrumb. Both come
 *   from the route, not history, so a direct link still has a safe way up.
 */
export function WorkspaceNavigation({ basePath, items, sections }: NavProps) {
  const { path, group, item, record } = useLocation({ basePath, items, sections });
  const crumbs = workspaceCrumbs(path, items, sections, record);
  if (crumbs.length === 0) return null;
  // Record pages under /discover and a guest's page draw their own breadcrumb naming the record
  // (a guest's returns to the list as it was left).
  if (/^discover\/[0-9a-f-]{36}(?:\/quotes\/[0-9a-f-]{36}|\/book)?$/i.test(path)) return null;
  if (/^guests\/[0-9a-f-]{36}$/i.test(path)) return null;
  const subpages = group ? (items[group.key] ?? []) : [];
  const sectionPage =
    !!group && (path === group.segment || path === group.overview || item?.path === path);
  if (!sectionPage) {
    return (
      <div className="mb-5">
        {/* Static pages (the sample) have no request query, so they keep the route's trail. */}
        <Suspense fallback={<BreadcrumbTrail basePath={basePath} crumbs={crumbs} />}>
          <TrailWithOrigin basePath={basePath} crumbs={crumbs} />
        </Suspense>
      </div>
    );
  }
  // The sidebar lists the section's pages on desktop, so a section page has no second control
  // there and no breadcrumb: a trail starts below the section level (RF-06B). Under 1024px the
  // section's own tab row, or this chooser, is the way between its pages.
  if (hasOwnTabs(group.key, path, subpages) || subpages.length === 0) return null;
  const current = item?.path === path ? item : undefined;
  return (
    <div className="mb-5 lg:hidden">
      <details key={path}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-control border border-border-control bg-surface px-3 text-body-sm font-semibold [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 truncate">
            <span>{group.label} pages</span>
            {current && <span className="font-normal text-ink-muted">: {current.label}</span>}
          </span>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
        </summary>
        <nav
          aria-label={`${group.label} pages`}
          className="mt-1 rounded-control border border-border-hairline bg-surface p-1"
        >
          <ul className="grid gap-1 sm:grid-cols-2">
            <SubpageLinks items={subpages} basePath={basePath} activeItem={item} path={path} />
          </ul>
        </nav>
      </details>
    </div>
  );
}

/**
 * A deeper page opened from the Checklist or Needs attention (`?back=…`, RD-03C): the way up
 * returns to that list as it was left, on the row, instead of the route's parent. Anything else in
 * `back` is ignored and the route's trail stays.
 */
function TrailWithOrigin({
  basePath,
  crumbs,
}: {
  basePath: string;
  crumbs: ReturnType<typeof workspaceCrumbs>;
}) {
  const origin = planReturn(useSearchParams().get("back"));
  const trail =
    origin && crumbs.length > 1
      ? [
          crumbs[0]!,
          { path: origin.path, label: origin.label },
          // The origin list is the way up, even from one tool of a record.
          { path: crumbs[crumbs.length - 1]!.path, label: crumbs[crumbs.length - 1]!.label },
        ]
      : crumbs;
  return <BreadcrumbTrail basePath={basePath} crumbs={trail} />;
}
