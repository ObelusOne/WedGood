import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/cn";

export type WorkspaceCrumb = {
  path: string;
  label: string;
  /** One tool of the crumb before it, switched in the page itself: the phone link skips that one. */
  section?: boolean;
};

/**
 * Where a page sits. On desktop the full trail; under 1024px only a short link to the parent, so a
 * phone never stacks a full breadcrumb above the page (docs/04-UX-FLOWS.md, RD-02A). Both come from
 * the route, so a page opened from a direct link still has a safe way up.
 */
export function BreadcrumbTrail({
  basePath,
  crumbs,
}: {
  basePath: string;
  crumbs: readonly WorkspaceCrumb[];
}) {
  if (!crumbs.length) return null;
  const href = (crumb: WorkspaceCrumb) => (crumb.path ? `${basePath}/${crumb.path}` : basePath);
  const last = crumbs[crumbs.length - 1]!;
  const up = last.section && crumbs.length > 2 ? 3 : 2;
  const parent = crumbs.length > 1 ? crumbs[crumbs.length - up] : undefined;
  return (
    <nav aria-label="Breadcrumb">
      {parent && (
        <p className="lg:hidden">
          <Link
            href={href(parent)}
            className="-ml-1 inline-flex min-h-11 max-w-full min-w-0 items-center gap-1 pr-2 text-body-sm font-semibold wrap-anywhere text-action-emphasis underline-offset-4 hover:underline"
          >
            <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
            <span className="sr-only">Back to </span>
            {parent.label}
          </Link>
        </p>
      )}
      <ol
        className={cn(
          "flex-wrap items-center gap-x-2 text-body-sm text-ink-muted",
          parent ? "hidden lg:flex" : "flex",
        )}
      >
        {crumbs.map((crumb, index) => (
          <li key={crumb.path} className="flex max-w-full min-w-0 items-center gap-2">
            {index > 0 && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />}
            {index === crumbs.length - 1 ? (
              <span aria-current="page" className="font-semibold wrap-anywhere text-ink">
                {crumb.label}
              </span>
            ) : (
              <Link
                href={href(crumb)}
                className="inline-flex min-h-11 min-w-0 items-center wrap-anywhere underline-offset-4 hover:underline"
              >
                {crumb.label}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
