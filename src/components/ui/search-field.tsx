"use client";

import { Search, X } from "lucide-react";
import { useId, useRef, useState, type ComponentProps } from "react";
import { cn } from "@/lib/cn";

type SearchFieldProps = Omit<ComponentProps<"input">, "id" | "type"> & {
  /** The accessible name. Shown above the box only with `showLabel`; the placeholder says it otherwise. */
  label: string;
  showLabel?: boolean;
  hint?: string | undefined;
};

/**
 * A search box with a magnifier and a clear button. Works controlled or uncontrolled: clearing
 * sets the value through the native setter and fires an `input` event, so React's onChange and
 * any listener on the form see it like typing.
 */
export function SearchField({
  label,
  showLabel = false,
  hint,
  className,
  onChange,
  ...props
}: SearchFieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const ref = useRef<HTMLInputElement>(null);
  const controlled = props.value !== undefined;
  const [ownText, setOwnText] = useState(String(props.defaultValue ?? "") !== "");
  const hasText = controlled ? String(props.value) !== "" : ownText;

  function clear() {
    const input = ref.current;
    if (!input) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
  }

  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <label
        htmlFor={id}
        className={showLabel ? "block text-label-lg font-semibold text-ink" : "sr-only"}
      >
        {label}
      </label>
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-ink-muted"
        />
        <input
          ref={ref}
          id={id}
          type="search"
          aria-describedby={hintId}
          autoComplete="off"
          onChange={(e) => {
            if (!controlled) setOwnText(e.currentTarget.value !== "");
            onChange?.(e);
          }}
          className={cn(
            "block min-h-12 w-full rounded-control border border-border-control bg-surface py-2 pr-12 pl-11 text-body-md text-ink placeholder:text-ink-muted focus-visible:border-focus",
            "[&::-webkit-search-cancel-button]:appearance-none",
          )}
          {...props}
        />
        {hasText && (
          <button
            type="button"
            onClick={clear}
            aria-label="Clear search"
            className="absolute top-1/2 right-0.5 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-control text-ink-muted hover:text-ink"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>
      {hint && (
        <p id={hintId} className="text-body-sm text-ink-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
