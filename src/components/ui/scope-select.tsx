import { ChevronDown } from "lucide-react";
import { useId, type ComponentProps } from "react";
import { cn } from "@/lib/cn";

/**
 * A compact native select for a collection's scope (which event's replies to show, say), sized to
 * sit in the toolbar row beside the search: the label reads inside the same 48px box.
 */
export function ScopeSelect({
  label,
  className,
  children,
  ...props
}: Omit<ComponentProps<"select">, "id"> & { label: string }) {
  const id = useId();
  return (
    <div
      className={cn(
        "relative flex min-h-12 max-w-full min-w-0 items-center rounded-control border border-border-control bg-surface-sunken",
        className,
      )}
    >
      <label
        htmlFor={id}
        className="shrink-0 pl-3.5 text-label-lg font-semibold whitespace-nowrap text-ink"
      >
        {label}
      </label>
      <select
        id={id}
        className="min-h-12 min-w-0 flex-1 cursor-pointer appearance-none truncate bg-transparent py-2 pr-10 pl-2 text-body-md text-ink"
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink-muted"
      />
    </div>
  );
}
