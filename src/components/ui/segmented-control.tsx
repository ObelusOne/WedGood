import Link from "next/link";
import { cn } from "@/lib/cn";

export type Segment = { label: string; href: string; active: boolean };

/**
 * The one control for switching modes inside a canvas, such as Seating's floor plan and list
 * (RF-02D). Two to four plain links, so the switch works before scripts load and the address can be
 * shared. The current mode is blush and carries `aria-current`; the others are quiet. A collection's
 * Table, List and Grid layouts use the View menu instead.
 *
 * RF-02E adds the form version, a radio group, for short choices inside a form.
 */
export function SegmentedControl({
  label,
  segments,
  className,
}: {
  /** What the segments switch, such as "Seating view". */
  label: string;
  segments: readonly Segment[];
  className?: string;
}) {
  return (
    <nav aria-label={label} className={cn("flex", className)} data-testid="segmented-control">
      <ul className="inline-flex rounded-control border border-border-control p-0.5">
        {segments.map((s) => (
          <li key={s.label} className="flex">
            <Link
              href={s.href}
              replace
              scroll={false}
              aria-current={s.active ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 min-w-11 items-center justify-center rounded-control px-4 text-label-lg font-semibold",
                s.active ? "bg-selected text-on-selected" : "text-ink hover:bg-selected-subtle",
              )}
            >
              {s.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
