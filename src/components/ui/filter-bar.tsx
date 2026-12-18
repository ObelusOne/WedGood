"use client";

import { SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { buttonClasses } from "./button";
import { SearchField } from "./search-field";

export type FilterChip = {
  key: string;
  label: string;
  /** The same page without this filter. */
  href: string;
};

/**
 * One search box and a Filters button; the filters open in a panel below and apply as soon as one
 * changes (search after a short pause), with no Apply step. Active filters show as chips that
 * remove themselves. A plain GET form underneath, so it works without JavaScript too: the panel
 * then shows and an Apply button appears.
 *
 * Fields are uncontrolled. When the address changes from outside the form (a chip, Clear filters,
 * Back, a shortcut link), the fields remount so they show what now applies.
 */
export function FilterBar({
  action,
  label,
  search,
  keep = {},
  chips,
  clearHref,
  defaultOpen = false,
  prepare,
  scope,
  view,
  children,
}: {
  /** The page's path; the form submits to it. */
  action: string;
  /** Names the search landmark, e.g. "Filter saved venues". */
  label: string;
  search: { name: string; label: string; placeholder: string; defaultValue: string };
  /** Query values to carry over, such as the chosen view or sort. */
  keep?: Record<string, string | null | undefined>;
  chips: readonly FilterChip[];
  /** Where Clear filters goes: the page with only the kept values (scope, view, sort). */
  clearHref: string;
  /** Open on load, e.g. when a filter has an error to show. */
  defaultOpen?: boolean;
  /** Adjust the query before it is applied (drop values that no longer fit). */
  prepare?: ((params: URLSearchParams) => void) | undefined;
  /**
   * Essential scope that stays in view beside the search, such as which event's replies to show.
   * A field of this form, so it applies like a filter, but it is not a filter: no chip, not counted,
   * and Clear filters keeps it (put it in `keep` too).
   */
  scope?: ReactNode;
  /** The View control, at the end of the row (see ViewMenu). Not a field. */
  view?: ReactNode;
  /** The filter fields, shown in the panel. Leave out for a search-only bar. */
  children?: ReactNode;
}) {
  const router = useRouter();
  const current = useSearchParams().toString();
  const [, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const applied = useRef<string | null>(current);
  const [generation, setGeneration] = useState(0);
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  const hasPanel = children !== undefined && children !== null && children !== false;
  const searching = search.defaultValue !== "";
  // Kept in a ref so a new function each render doesn't reset a pending search.
  const prepareRef = useRef(prepare);
  useEffect(() => {
    prepareRef.current = prepare;
  }, [prepare]);

  // Remount the fields when the address changed without them (see above).
  const seen = useRef(current);
  useEffect(() => {
    if (current === seen.current) return;
    seen.current = current;
    if (current !== applied.current) {
      applied.current = current;
      setGeneration((g) => g + 1);
    }
  }, [current]);

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const apply = () => {
      window.clearTimeout(timer.current);
      const params = new URLSearchParams();
      for (const [k, v] of new FormData(form)) {
        if (typeof v === "string" && v.trim() !== "") params.append(k, v.trim());
      }
      prepareRef.current?.(params);
      // A value `prepare` dropped is cleared in its field too, so the field matches the list.
      for (const el of Array.from(form.elements)) {
        if (
          (el instanceof HTMLSelectElement ||
            (el instanceof HTMLInputElement &&
              !["hidden", "checkbox", "radio"].includes(el.type))) &&
          el.name &&
          el.value !== "" &&
          !params.has(el.name)
        )
          el.value = "";
      }
      const query = params.toString();
      if (query === window.location.search.replace(/^\?/, "")) return;
      applied.current = query;
      startTransition(() => {
        router.replace(query ? `${action}?${query}` : action, { scroll: false });
      });
    };
    const named = (t: EventTarget | null) =>
      t instanceof HTMLInputElement || t instanceof HTMLSelectElement ? t.name : "";
    const onInput = (e: Event) => {
      if (named(e.target) !== search.name) return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(apply, 300);
    };
    // Selects, tick boxes and searchable pickers apply at once; typed numbers when committed.
    const onChange = (e: Event) => {
      const name = named(e.target);
      if (name && name !== search.name) apply();
    };
    const onSubmit = (e: SubmitEvent) => {
      e.preventDefault();
      apply();
    };
    form.addEventListener("input", onInput);
    form.addEventListener("change", onChange);
    form.addEventListener("submit", onSubmit);
    return () => {
      window.clearTimeout(timer.current);
      form.removeEventListener("input", onInput);
      form.removeEventListener("change", onChange);
      form.removeEventListener("submit", onSubmit);
    };
  }, [action, router, search.name]);

  // The link navigates; this only drops a pending search so it can't reapply afterwards.
  function clearAll() {
    window.clearTimeout(timer.current);
    applied.current = null;
  }

  const count = chips.length;
  return (
    <form
      ref={formRef}
      action={action}
      method="get"
      role="search"
      aria-label={label}
      className="space-y-3"
    >
      {Object.entries(keep).map(([k, v]) =>
        v ? <input key={k} type="hidden" name={k} value={v} /> : null,
      )}
      <div key={generation} className="space-y-3">
        {/* Wraps at narrow widths: search on its own line, then scope, then Filters and View. */}
        <div className="relative flex flex-wrap items-start gap-2 sm:gap-3">
          <SearchField
            label={search.label}
            name={search.name}
            placeholder={search.placeholder}
            defaultValue={search.defaultValue}
            maxLength={100}
            className="max-w-xl min-w-48 flex-1 basis-64"
          />
          {scope}
          {(hasPanel || view) && (
            <div className="flex items-start gap-2 sm:ml-auto sm:gap-3">
              {hasPanel && (
                <button
                  ref={toggleRef}
                  type="button"
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() => setOpen((o) => !o)}
                  className={cn(
                    "js-only inline-flex min-h-12 shrink-0 items-center gap-2 rounded-control border px-3.5 text-label-lg font-semibold transition-colors sm:px-4",
                    open || count > 0
                      ? "border-action-secondary bg-action-secondary-subtle text-action-secondary"
                      : "border-border-control bg-surface text-ink hover:border-action-secondary",
                  )}
                >
                  <SlidersHorizontal aria-hidden="true" className="size-4" />
                  Filters
                  {count > 0 && (
                    <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-action-secondary px-1.5 text-label-sm text-on-action-secondary tabular-nums">
                      <span className="sr-only">, </span>
                      {count}
                      <span className="sr-only"> on</span>
                    </span>
                  )}
                </button>
              )}
              {view}
            </div>
          )}
        </div>

        {hasPanel && (
          <div
            id={panelId}
            hidden={!open}
            data-filter-panel=""
            className="rounded-card border border-border-hairline bg-surface p-4 sm:p-5"
          >
            {children}
            <div className="mt-4 flex flex-wrap items-center justify-end gap-x-4 gap-y-2 border-t border-border-hairline pt-3">
              <noscript>
                <button
                  type="submit"
                  className={buttonClasses({ variant: "secondary", size: "sm" })}
                >
                  Apply filters
                </button>
              </noscript>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  toggleRef.current?.focus();
                }}
                className={cn(buttonClasses({ variant: "outline", size: "sm" }), "js-only")}
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>

      {(count > 0 || searching) && (
        <div className="flex flex-wrap items-center gap-2">
          {count > 0 && (
            <ul aria-label="Filters on" className="contents">
              {chips.map((chip) => (
                <li key={chip.key}>
                  <Link
                    href={chip.href}
                    replace
                    scroll={false}
                    aria-label={`Remove ${chip.label}`}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border-hairline bg-surface-muted py-1 pr-2.5 pl-3.5 text-body-sm text-ink hover:border-action-secondary"
                  >
                    {chip.label}
                    <X aria-hidden="true" className="size-3.5 text-ink-muted" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link
            href={clearHref}
            replace
            scroll={false}
            onClick={clearAll}
            className="inline-flex min-h-11 items-center px-1 text-body-sm font-semibold text-action-emphasis underline underline-offset-4"
          >
            Clear filters
          </Link>
        </div>
      )}
      <noscript>
        {/* Without JavaScript the panel can't be toggled, so it shows; buttons that need it hide. */}
        <style>{`[data-filter-panel]{display:block!important}.js-only{display:none!important}`}</style>
      </noscript>
    </form>
  );
}
