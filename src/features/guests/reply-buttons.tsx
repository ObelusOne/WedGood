import Link from "next/link";
import { cn } from "@/lib/cn";

export type ReplyButton = {
  key: string;
  label: string;
  count: number;
  href: string;
  active: boolean;
};

/**
 * The reply filters as buttons, each with its count (RF-07A): All, Attending, Waiting and Declined.
 * Plain links, so they work before scripts load, keep the rest of the query (search, tag, event,
 * view and sort) and survive a refresh. The chosen one is marked for assistive technology
 * (`aria-current`) as well as by colour; the count is part of its name. The reply filter in the
 * Filters panel still offers the rest ("Not invited", "Attending without a meal", and so on).
 */
export function ReplyButtons({
  label,
  buttons,
}: {
  /** Names the group, such as "Reply for Reception". */
  label: string;
  buttons: readonly ReplyButton[];
}) {
  return (
    <nav aria-label={label} data-testid="reply-buttons">
      {/* A phone fits all four in one row, the label over its count; wider screens set them side
          by side. They wrap onto a second row when a narrow window or zoom needs the room. */}
      <ul className="flex flex-wrap gap-1.5 sm:gap-2">
        {buttons.map((b) => (
          <li key={b.key} className="min-w-0 flex-auto sm:flex-none">
            <Link
              href={b.href}
              aria-current={b.active ? "true" : undefined}
              scroll={false}
              className={cn(
                "flex min-h-11 flex-col items-center justify-center rounded-control border px-1 py-1 text-label-md leading-tight font-semibold transition-colors sm:inline-flex sm:flex-row sm:gap-2 sm:rounded-full sm:px-4 sm:text-label-lg",
                b.active
                  ? "border-action-primary bg-selected-subtle text-ink"
                  : "border-border-control bg-surface text-ink hover:border-action-primary",
              )}
            >
              <span>{b.label}</span>
              <span
                className={cn(
                  "inline-flex min-w-6 items-center justify-center rounded-full px-1.5 text-label-sm tabular-nums",
                  b.active ? "bg-selected text-on-selected" : "bg-status-neutral-bg text-ink-muted",
                )}
              >
                {b.count}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
