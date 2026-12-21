import Link from "next/link";
import { LinkPending } from "@/components/shell/link-pending";
import { cn } from "@/lib/cn";
import { ActiveTabIntoView } from "./section-tabs-scroll";

/** `href` makes the tab a link to its own page instead of `?tab=` on this one. */
export type SectionTab = { id: string; label: string; href?: string };

/**
 * Picks the tab named by `?tab=`, falling back to the first one when the value is missing or unknown
 * (a stale link, or a tab this person cannot see).
 */
export function resolveTab(param: string | string[] | undefined, tabs: readonly SectionTab[]) {
  const wanted = Array.isArray(param) ? param[0] : param;
  return tabs.find((t) => t.id === wanted)?.id ?? tabs[0]?.id ?? "";
}

/**
 * Tabs for one page whose sections each show on their own, like the event tabs. They are links, not
 * an ARIA tablist: choosing one reloads the page with `?tab=`, so the URL can be shared and the back
 * button works. The first tab is the default and has no `?tab=`. Other query values in `keep` (such
 * as a view switch) are carried across. The row wraps on a 320px screen instead of scrolling, unless
 * `scroll` is set: then it stays one row that scrolls sideways, with the current tab brought into view.
 */
export function SectionTabs({
  label,
  basePath,
  tabs,
  active,
  keep,
  className,
  scroll = false,
}: {
  label: string;
  basePath: string;
  tabs: readonly SectionTab[];
  active: string;
  keep?: Record<string, string | undefined>;
  className?: string;
  /** One sideways-scrolling row instead of wrapping (pages with many tabs). */
  scroll?: boolean;
}) {
  const hrefFor = (id: string) => {
    const own = tabs.find((t) => t.id === id)?.href;
    if (own) return own;
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(keep ?? {})) if (value) query.set(key, value);
    if (id !== tabs[0]?.id) query.set("tab", id);
    const qs = query.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };
  return (
    <nav aria-label={label} data-testid="section-tabs" className={className}>
      <ul
        className={cn(
          "flex gap-x-1 border-b border-border-hairline",
          scroll ? "flex-nowrap overflow-x-auto overscroll-x-contain" : "flex-wrap",
        )}
      >
        {tabs.map((tab) => {
          const current = tab.id === active;
          return (
            <li key={tab.id} className={scroll ? "shrink-0" : undefined}>
              <Link
                href={hrefFor(tab.id)}
                scroll={false}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "relative -mb-px inline-flex min-h-12 items-center border-b-2 px-3 text-label-lg font-semibold",
                  scroll && "whitespace-nowrap focus-visible:outline-offset-[-3px]",
                  current
                    ? "border-action-emphasis text-action-emphasis"
                    : "border-transparent text-ink-muted hover:border-border-control hover:text-ink",
                )}
              >
                {tab.label}
                <LinkPending className="absolute top-1.5 right-0.5" />
              </Link>
            </li>
          );
        })}
      </ul>
      {scroll && <ActiveTabIntoView />}
    </nav>
  );
}
