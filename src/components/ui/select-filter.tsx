"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useTransition, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { buttonClasses } from "./button";

/**
 * One filter as a compact dropdown that applies as soon as a choice is made, for pages with a
 * single filter (a whole filter bar would be too much). Other query values are kept. A plain GET
 * form, so it also works without JavaScript (the Show button appears only then).
 */
export function SelectFilter({
  path,
  query,
  name,
  label,
  value,
  className,
  children,
}: {
  path: string;
  query: Record<string, string | string[] | undefined>;
  name: string;
  label: string;
  value: string;
  className?: string;
  /** The options; the one with value "" means no filter. */
  children: ReactNode;
}) {
  const id = useId();
  const router = useRouter();
  const [, startTransition] = useTransition();
  const selectRef = useRef<HTMLSelectElement>(null);
  // Back/forward or a link changed the address: show the filter that now applies.
  useEffect(() => {
    if (selectRef.current && selectRef.current.value !== value) selectRef.current.value = value;
  }, [value]);

  const kept = Object.entries(query).flatMap(([k, v]) =>
    k === name || v === undefined ? [] : (Array.isArray(v) ? v : [v]).map((x) => [k, x]),
  );

  function go(next: string) {
    const params = new URLSearchParams(kept);
    if (next) params.set(name, next);
    const qs = params.toString();
    startTransition(() => router.push(qs ? `${path}?${qs}` : path, { scroll: false }));
  }

  return (
    <form
      action={path}
      method="get"
      className={cn("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5", className)}
    >
      {kept.map(([k, v], i) => (
        <input key={`${k}-${i}`} type="hidden" name={k} value={v} />
      ))}
      <label htmlFor={id} className="text-label-lg font-semibold text-ink">
        {label}
      </label>
      <select
        ref={selectRef}
        id={id}
        name={name}
        defaultValue={value}
        onChange={(e) => go(e.currentTarget.value)}
        className={cn(
          "block min-h-11 max-w-full min-w-0 flex-1 rounded-control border bg-surface px-3 py-2 text-body-md text-ink focus-visible:border-focus sm:w-64 sm:flex-none",
          value ? "border-action-secondary" : "border-border-control",
        )}
      >
        {children}
      </select>
      <noscript>
        <button type="submit" className={buttonClasses({ variant: "outline", size: "sm" })}>
          Show
        </button>
      </noscript>
    </form>
  );
}
