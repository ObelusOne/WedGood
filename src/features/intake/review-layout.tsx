"use client";

import { useMemo, useState, type ReactNode } from "react";
import { HighlightContext, type HighlightTarget } from "./highlight";
import { cn } from "@/lib/cn";

/**
 * The review screen's two halves (INTAKE-3): the file beside the form on wide screens, and two tabs
 * on phones so the file is one tap away. Both halves stay mounted, so switching tabs never loses
 * what was typed.
 */
export function ReviewLayout({ source, form }: { source: ReactNode; form: ReactNode }) {
  const [tab, setTab] = useState<"form" | "source">("form");
  const [target, setTarget] = useState<HighlightTarget | null>(null);
  // Showing where a value came from opens the file (the tab on phones) at the marked words.
  const highlight = useMemo(
    () => ({
      target,
      show: (t: HighlightTarget) => {
        setTarget((prev) => ({ ...t, seq: (prev?.seq ?? 0) + 1 }));
        setTab("source");
      },
    }),
    [target],
  );
  const tabs = [
    { key: "form", label: "Details" },
    { key: "source", label: "The file" },
  ] as const;
  return (
    <HighlightContext.Provider value={highlight}>
      <div className="space-y-4">
        <div
          role="tablist"
          aria-label="Review"
          className="inline-flex rounded-control border border-border-control p-0.5 lg:hidden"
        >
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`review-tab-${t.key}`}
              aria-controls={`review-panel-${t.key}`}
              aria-selected={tab === t.key}
              tabIndex={tab === t.key ? 0 : -1}
              onClick={() => setTab(t.key)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                  const next = tab === "form" ? "source" : "form";
                  setTab(next);
                  document.getElementById(`review-tab-${next}`)?.focus();
                }
              }}
              className={cn(
                "inline-flex min-h-11 min-w-11 items-center justify-center rounded-control px-4 text-label-lg font-semibold",
                tab === t.key
                  ? "bg-selected text-on-selected"
                  : "text-ink hover:bg-selected-subtle",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-start lg:gap-8">
          <div
            id="review-panel-source"
            role="tabpanel"
            aria-labelledby="review-tab-source"
            className={cn(
              "min-w-0 lg:sticky lg:top-20 lg:block",
              tab === "source" ? "block" : "hidden",
            )}
            data-testid="review-source"
          >
            {source}
          </div>
          <div
            id="review-panel-form"
            role="tabpanel"
            aria-labelledby="review-tab-form"
            className={cn("min-w-0 lg:block", tab === "form" ? "block" : "hidden")}
          >
            {form}
          </div>
        </div>
      </div>
    </HighlightContext.Provider>
  );
}
