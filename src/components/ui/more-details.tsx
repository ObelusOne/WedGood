"use client";

import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/** The names of the fields inside `root` that hold something, from their labels. */
function filledLabels(root: HTMLElement): string[] {
  const names: string[] = [];
  const add = (label: string | null | undefined) => {
    const clean = label?.replace(/\s*\(required\)\s*$/, "").trim();
    if (clean && !names.includes(clean)) names.push(clean);
  };
  for (const el of root.querySelectorAll<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >("input:not([type=hidden]):not([type=radio]):not([type=checkbox]), select, textarea")) {
    if (el.value.trim()) add(el.labels?.[0]?.textContent);
  }
  // Radio groups and checkboxes: the group's legend, or the checkbox's own label, when set.
  for (const el of root.querySelectorAll<HTMLInputElement>("input[type=radio]:checked")) {
    if (el.value) add(el.closest("fieldset")?.querySelector("legend")?.textContent);
  }
  for (const el of root.querySelectorAll<HTMLInputElement>("input[type=checkbox]:checked"))
    add(el.labels?.[0]?.textContent);
  // A rich note keeps its value in a hidden input beside the editor.
  for (const el of root.querySelectorAll<HTMLElement>("[role=textbox]")) {
    if (el.textContent?.trim())
      add(document.getElementById(el.getAttribute("aria-labelledby") ?? "")?.textContent);
  }
  return names;
}

/**
 * The optional part of a form, folded away until asked for (RF-02E). Required fields come first;
 * what is optional sits under "Add more details", and once something in it is filled in the
 * closed summary says what ("Email, Phone"), so nothing is hidden without a trace. A field with an
 * error opens it (the workspace's `FormErrorFocus` opens a collapsed `<details>` around the field it
 * focuses). Stays in the form when closed, so its fields still submit.
 */
export function MoreDetails({
  children,
  label = "Add more details",
  defaultOpen = false,
  className,
  summary,
}: {
  children: ReactNode;
  label?: string;
  defaultOpen?: boolean;
  className?: string;
  /**
   * Says what the fields hold, in place of "Filled in: …", for fields that always have a value
   * (selects with a default), where naming the filled fields would say nothing. An empty string
   * shows no second line.
   */
  summary?: string;
}) {
  const body = useRef<HTMLDivElement>(null);
  const [filled, setFilled] = useState<string[]>([]);
  const [open, setOpen] = useState(defaultOpen);
  const refresh = useCallback(() => {
    if (!body.current) return;
    const next = filledLabels(body.current);
    setFilled((current) =>
      current.length === next.length && current.every((n, i) => n === next[i]) ? current : next,
    );
  }, []);
  // Saved values (an edit form) are in the fields from the start; read them once mounted.
  useEffect(() => {
    const frame = window.requestAnimationFrame(refresh);
    return () => window.cancelAnimationFrame(frame);
  }, [refresh]);

  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      data-testid="more-details"
      className={cn("group min-w-0 rounded-card border border-border-hairline", className)}
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-card px-4 py-2 hover:bg-surface-sunken [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block text-label-lg font-semibold text-action-emphasis">{label}</span>
          {summary !== undefined
            ? summary !== "" && (
                <span className="block text-body-sm text-ink-muted" data-testid="more-summary">
                  {summary}
                </span>
              )
            : filled.length > 0 && (
                <span
                  className="block truncate text-body-sm text-ink-muted"
                  data-testid="more-summary"
                >
                  Filled in: {filled.join(", ")}
                </span>
              )}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="size-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      {/* Not `display: none` when closed: `<details>` hides it, and the fields still submit. */}
      <div
        ref={body}
        onInput={refresh}
        onChange={refresh}
        className="space-y-5 border-t border-border-hairline p-4"
      >
        {children}
      </div>
    </details>
  );
}
