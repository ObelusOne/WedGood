import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A workspace page's single heading. `summary` (default) sits in a card for pages that introduce
 * a topic. `collection` is the working-screen heading (docs/03-DESIGN.md "Anatomy of a screen":
 * title and count, then the primary action): no card, a short count line, and the actions on the
 * title's row whenever they fit, so the records start sooner on a phone.
 */
export function WorkspacePageHeading({
  title,
  description,
  actions,
  variant = "summary",
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  variant?: "summary" | "collection";
}) {
  const collection = variant === "collection";
  return (
    <header
      className={cn(
        "flex flex-wrap justify-between",
        collection
          ? "min-w-0 items-center gap-x-3 gap-y-2"
          : "workspace-page-summary items-end gap-x-6 gap-y-3",
      )}
    >
      <div className={cn("min-w-0", collection ? "flex-1 basis-24" : "max-w-xl")}>
        <h1 className="wrap-anywhere font-serif text-headline-mobile md:text-headline-lg">
          {title}
        </h1>
        {description && (
          <p className={cn("text-ink-muted", collection ? "text-body-sm" : "mt-1 text-body-md")}>
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className={cn("flex flex-wrap items-center", collection ? "gap-1" : "gap-2")}>
          {actions}
        </div>
      )}
    </header>
  );
}
