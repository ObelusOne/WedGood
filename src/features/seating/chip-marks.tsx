import { Baby, Star } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * The small marks on a seat chip: a star for the table captain (top right) and a child figure for a
 * child (bottom right). Decorative: the chip's accessible name already says "captain" and "child",
 * and the floor plan's key names both marks, so meaning never rests on the picture alone.
 */
export function ChipMarks({
  captain,
  child,
  className,
}: {
  captain: boolean;
  child: boolean;
  /** Sizing for the marks, e.g. a fixed size on the tray's chips or a percentage on the floor plan. */
  className?: string;
}) {
  if (!captain && !child) return null;
  const mark =
    "pointer-events-none absolute flex items-center justify-center rounded-full border border-surface";
  return (
    <>
      {captain && (
        <span
          aria-hidden="true"
          data-mark="captain"
          className={cn(
            mark,
            "-top-1 -right-1 bg-status-ceremony-bg text-status-ceremony-fg",
            className,
          )}
        >
          <Star className="size-[70%]" fill="currentColor" strokeWidth={1.5} />
        </span>
      )}
      {child && (
        <span
          aria-hidden="true"
          data-mark="child"
          className={cn(
            mark,
            "-right-1 -bottom-1 bg-status-info-bg text-status-info-fg",
            className,
          )}
        >
          <Baby className="size-[70%]" strokeWidth={2} />
        </span>
      )}
    </>
  );
}
