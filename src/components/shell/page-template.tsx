import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * The three page templates (RF-02B, docs/21-UX-REFRESH-PLAN.md). A page picks one for its width and
 * vertical rhythm, then draws its heading with `PageHeader`:
 *
 * - **reading**: a form or a detail page, one column of about 720px.
 * - **list**: a collection, about 1120px, with an optional side rail from 1024px.
 * - **canvas**: seating, floor plans and comparison, at the full width the shell allows.
 *
 * Content stays left-aligned under the shell's trail, so the heading never jumps between pages.
 * Loading skeletons use the same widths (see `page-skeleton.tsx`), so a page does not change shape
 * when it arrives.
 */
export type PageTemplateKind = "reading" | "list" | "canvas";

export const PAGE_TEMPLATE_WIDTH: Record<PageTemplateKind, string> = {
  reading: "max-w-[45rem]",
  list: "max-w-[70rem]",
  canvas: "max-w-none",
};

const RAIL_GRID = "lg:grid-cols-[minmax(0,1fr)_minmax(17rem,21rem)] lg:gap-8";

export function PageTemplate({
  kind,
  header,
  rail,
  railLabel,
  tightOnPhone = false,
  className,
  testId,
  children,
}: {
  kind: PageTemplateKind;
  /** Usually a `PageHeader`. It sits above the content and the rail, never inside a card. */
  header?: ReactNode;
  /** A narrow supporting column, beside the content from 1024px and below it on a phone. List only. */
  rail?: ReactNode;
  /** Names the rail for assistive technology, such as "Summary". */
  railLabel?: string;
  /**
   * A tighter gap between the heading and the content on a phone, for a page whose first record
   * must sit above the bottom bar (the guest list, RD-05A). From 768px the gap is the same.
   */
  tightOnPhone?: boolean;
  className?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-page-template={kind}
      data-testid={testId}
      className={cn(
        "w-full min-w-0 md:space-y-6",
        tightOnPhone ? "space-y-3" : "space-y-5",
        PAGE_TEMPLATE_WIDTH[kind],
        className,
      )}
    >
      {header}
      {rail && kind === "list" ? (
        <div className={cn("grid items-start gap-5", RAIL_GRID)}>
          <div className="min-w-0 space-y-5 md:space-y-6">{children}</div>
          <aside aria-label={railLabel} className="min-w-0 space-y-4">
            {rail}
          </aside>
        </div>
      ) : (
        children
      )}
    </div>
  );
}

/**
 * One heading pattern for every page: the title, an optional line under it (a count or one line of
 * context), optional status badges, one main action and a three-dot menu. It is not a card: space
 * and thin lines separate sections, and cards are kept for things you can open, move or select.
 *
 * `action` is the page's one filled button (ADR-054); `menu` is an `ActionMenu`. A record whose
 * action and menu come as one unit (a booking's next step) passes it as `action`.
 */
export function PageHeader({
  title,
  detail,
  meta,
  action,
  menu,
  testId,
  inline = false,
}: {
  title: ReactNode;
  /** A count ("12 guests") or one line of context. Regular weight, never italic. */
  detail?: ReactNode;
  /** Status badges or similar, on their own row under the title. */
  meta?: ReactNode;
  action?: ReactNode;
  menu?: ReactNode;
  testId?: string;
  /**
   * Keep the action and menu on the title's row on a phone (a short title, such as "Guest list").
   * By default they drop below a title long enough to need the width, so a record's name is never
   * squeezed into a narrow column.
   */
  inline?: boolean;
}) {
  const hasActions = Boolean(action) || Boolean(menu);
  return (
    <header
      data-testid={testId}
      className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-3"
    >
      <div className={cn("min-w-0 flex-1 space-y-1.5", inline ? "basis-24" : "basis-56")}>
        <div className="min-w-0">
          <h1 className="font-serif text-headline-mobile wrap-anywhere md:text-headline-lg">
            {title}
          </h1>
          {detail && <div className="text-body-sm wrap-anywhere text-ink-muted">{detail}</div>}
        </div>
        {meta}
      </div>
      {hasActions && (
        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
          {action}
          {menu}
        </div>
      )}
    </header>
  );
}
