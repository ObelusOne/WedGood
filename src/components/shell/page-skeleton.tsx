import { LoadingRegion, Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { PageTemplate, type PageTemplateKind } from "./page-template";

/**
 * What a route shows while its page streams in (RF-01A). It reuses `PageTemplate`, so the width,
 * the heading row and the spacing match the page that replaces it and nothing jumps on arrival.
 * Placeholders use tokens only and no spinner; the shell around them stays interactive.
 *
 * Not wired to any route yet. A route-level `loading.tsx` makes Next stream the page after a 200
 * response, so a page-level `notFound()` would answer 200 instead of 404 and a visitor without
 * scripts would stay on the skeleton. Both break guarantees the e2e suite asserts, so the choice
 * is the owner's (docs/16-IMPLEMENTATION-STATUS.md, RF-01A).
 *
 * - `rows`: a list of records (guests, tasks, payments).
 * - `cards`: a grid of cards (venues, vendors, events).
 * - `canvas`: one large working area (seating, a floor plan, a comparison).
 * - `sections`: a stack of titled sections (a record, a booking, a form).
 */
export type PageSkeletonContent = "rows" | "cards" | "canvas" | "sections";

function HeaderSkeleton({ action }: { action: boolean }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1 basis-56 space-y-2">
        <Skeleton className="h-9 w-3/4 max-w-xs" />
        <Skeleton className="h-4 w-40 max-w-full" />
      </div>
      {action && <Skeleton className="h-12 w-28 shrink-0" />}
    </div>
  );
}

function Rows({ count }: { count: number }) {
  return (
    <div className="record-list" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex min-h-16 items-center gap-3 px-4 py-3">
          <Skeleton className="size-10 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
          <Skeleton className="hidden h-6 w-16 shrink-0 sm:block" />
        </div>
      ))}
    </div>
  );
}

function Cards({ count }: { count: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className="space-y-3 rounded-card border border-border-hairline bg-surface p-3"
        >
          <Skeleton className="aspect-video w-full" />
          <Skeleton className="h-5 w-3/5" />
          <Skeleton className="h-4 w-4/5" />
        </div>
      ))}
    </div>
  );
}

function Sections({ count }: { count: number }) {
  return (
    <div className="space-y-6" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="space-y-3">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-4/5" />
        </div>
      ))}
    </div>
  );
}

export function PageSkeleton({
  template,
  content,
  rail = false,
  action = true,
  filters = false,
  count,
  label,
}: {
  template: PageTemplateKind;
  content: PageSkeletonContent;
  /** A supporting column beside the content from 1024px (list template only). */
  rail?: boolean;
  /** A main action beside the title. */
  action?: boolean;
  /** A search and filter row above the content. */
  filters?: boolean;
  count?: number;
  label?: string;
}) {
  return (
    <LoadingRegion {...(label && { label })}>
      <PageTemplate
        kind={template}
        header={<HeaderSkeleton action={action} />}
        {...(rail && {
          rail: (
            <div className="space-y-4" aria-hidden="true">
              <Skeleton className="h-28 w-full rounded-card" />
              <Skeleton className="h-40 w-full rounded-card" />
            </div>
          ),
        })}
      >
        {filters && (
          <div className="flex gap-2" aria-hidden="true">
            <Skeleton className="h-11 min-w-0 flex-1" />
            <Skeleton className="h-11 w-24 shrink-0" />
          </div>
        )}
        {content === "rows" && <Rows count={count ?? 6} />}
        {content === "cards" && <Cards count={count ?? 6} />}
        {content === "sections" && <Sections count={count ?? 3} />}
        {content === "canvas" && (
          <Skeleton
            className={cn("h-[min(60dvh,36rem)] w-full rounded-card border border-border-hairline")}
          />
        )}
      </PageTemplate>
    </LoadingRegion>
  );
}
