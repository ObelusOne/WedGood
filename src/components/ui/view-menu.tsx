"use client";

import { ChevronDown, LayoutGrid, List, Rows3, Rows4, Table } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import {
  LIST_VIEWS,
  LIST_VIEW_LABELS,
  ROW_SPACINGS,
  ROW_SPACING_LABELS,
  spacingHref,
  viewHref,
  type ListView,
  type RowSpacing,
} from "@/domain/display/view";
import type { ColumnMenu } from "@/domain/display/columns";
import { cn } from "@/lib/cn";
import { setTableColumns } from "@/server/display/actions";

const VIEW_ICONS: Record<ListView, typeof List> = { table: Table, list: List, grid: LayoutGrid };
const SPACING_ICONS: Record<RowSpacing, typeof List> = { comfortable: Rows3, compact: Rows4 };

type Query = Readonly<Record<string, string | readonly string[] | undefined>>;

/**
 * The View control: a labelled disclosure ("View: List") holding the layout choices (Table, List,
 * Grid, in that order) and, for the List, row spacing for this visit. Everything inside is a plain
 * link that keeps the rest of the query (filters, sort, archived), so it works before scripts load,
 * survives a refresh and can be shared. A native `<details>`, so it opens without JavaScript; with
 * it, Escape and an outside tap close it.
 *
 * Position it inside a `relative` toolbar row: the panel spans the row on phones and hangs from the
 * row's end from 640px.
 */
export function ViewMenu({
  label,
  path,
  query,
  view,
  spacing,
  placement = "row",
  columns,
  titleLabel,
}: {
  /** Names the choices, such as "Guest list view". */
  label: string;
  path: string;
  query: Query;
  view: ListView;
  /** The list's current spacing. Leave out where the page offers no spacing choice. */
  spacing?: RowSpacing | undefined;
  /**
   * "row" (default): the panel spans a toolbar row on phones and hangs from its end, so the control
   * must sit in a `relative` row. "auto": the panel is a fixed width under the button, on whichever
   * side keeps it on screen, for a control that sits alone or beside a title.
   */
  placement?: "row" | "auto";
  /** The table's column choices (ADR-077, from `chooseColumns`); shown with the Table layout. */
  columns?: ColumnMenu | undefined;
  /** The table's name column, which always shows, such as "Guest". */
  titleLabel?: string | undefined;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const layoutId = useId();
  const spacingId = useId();
  const columnsId = useId();

  useEffect(() => {
    const details = ref.current;
    if (!details) return;
    const summary = details.querySelector("summary");
    const close = (restore: boolean) => {
      if (!details.open) return;
      details.open = false;
      if (restore) summary?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (e.target instanceof Node && !details.contains(e.target)) close(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && details.open) {
        e.preventDefault();
        close(true);
      }
    };
    // On a phone the panel can open under the bottom bar; bring it into view (see scroll-mb).
    const onToggle = () => {
      if (!details.open) return;
      const panel = details.querySelector("nav");
      if (!panel) return;
      if (placement === "auto" && summary) {
        // Hang from the button's end unless that would run off the left of the screen.
        const room = summary.getBoundingClientRect().right;
        panel.dataset.side = room >= panel.offsetWidth + 8 ? "end" : "start";
      }
      panel.scrollIntoView({ block: "nearest" });
    };
    document.addEventListener("pointerdown", onPointer);
    details.addEventListener("keydown", onKey);
    details.addEventListener("toggle", onToggle);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      details.removeEventListener("keydown", onKey);
      details.removeEventListener("toggle", onToggle);
    };
  }, [placement]);

  // A choice navigates in place, so close the panel and leave focus on the control.
  const chosen = () => {
    const details = ref.current;
    if (!details) return;
    details.open = false;
    details.querySelector("summary")?.focus();
  };

  const option = (on: boolean) =>
    cn(
      "flex min-h-11 items-center gap-3 rounded-control px-3 text-body-md",
      on ? "bg-selected-subtle font-semibold text-ink" : "text-ink hover:bg-surface-sunken",
    );

  return (
    <details ref={ref} className="group" data-testid="view-menu">
      <summary
        className={cn(
          "inline-flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-control border border-border-control bg-surface px-3.5 text-label-lg font-semibold text-ink shadow-control transition-colors duration-150 hover:bg-surface-sunken sm:px-4 [&::-webkit-details-marker]:hidden",
          "group-open:border-ink-muted group-open:bg-surface-sunken",
        )}
      >
        {(() => {
          const Icon = VIEW_ICONS[view];
          return <Icon aria-hidden="true" className="size-4" />;
        })()}
        <span>
          View<span className="sr-only">:</span>{" "}
          <span className="font-normal">{LIST_VIEW_LABELS[view]}</span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <nav
        aria-label={label}
        data-pop=""
        className={cn(
          "absolute top-full z-30 mt-2 scroll-mb-28 space-y-3 rounded-card border border-border-hairline bg-surface p-3 shadow-ambient-md",
          placement === "auto"
            ? "w-64 max-w-[calc(100vw-2.5rem)] data-[side=end]:right-0 data-[side=start]:left-0"
            : "inset-x-0 sm:right-0 sm:left-auto sm:w-64",
        )}
      >
        <div className="space-y-1">
          <p id={layoutId} className="px-3 text-body-sm font-semibold text-ink-muted">
            Layout
          </p>
          <ul aria-labelledby={layoutId} className="space-y-0.5">
            {LIST_VIEWS.map((v) => {
              const Icon = VIEW_ICONS[v];
              const on = v === view;
              return (
                <li key={v}>
                  <Link
                    href={viewHref(path, query, v)}
                    scroll={false}
                    aria-current={on ? "page" : undefined}
                    onClick={chosen}
                    className={option(on)}
                  >
                    <Icon aria-hidden="true" className="size-5 shrink-0" />
                    {LIST_VIEW_LABELS[v]}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
        {spacing && view === "list" && (
          <div className="space-y-1 border-t border-border-hairline pt-3">
            <p id={spacingId} className="px-3 text-body-sm font-semibold text-ink-muted">
              Row spacing
            </p>
            <ul aria-labelledby={spacingId} className="space-y-0.5">
              {ROW_SPACINGS.map((s) => {
                const Icon = SPACING_ICONS[s];
                const on = s === spacing;
                return (
                  <li key={s}>
                    <Link
                      href={spacingHref(path, query, s)}
                      scroll={false}
                      aria-current={on ? "true" : undefined}
                      onClick={chosen}
                      className={option(on)}
                    >
                      <Icon aria-hidden="true" className="size-5 shrink-0" />
                      {ROW_SPACING_LABELS[s]}
                    </Link>
                  </li>
                );
              })}
            </ul>
            <p className="px-3 text-body-sm text-ink-muted">For this visit only.</p>
          </div>
        )}
        {columns && view === "table" && columns.choices.length > 0 && (
          <ColumnsForm id={columnsId} columns={columns} titleLabel={titleLabel} />
        )}
      </nav>
    </details>
  );
}

/**
 * View › Columns (ADR-077): a tick box per column of the table. Each tick saves at once for this
 * browser and this page; Reset goes back to the page's defaults. The name column always shows, so it
 * is stated, not offered. Not a form of its own: the View menu often sits inside a filter form, and
 * forms cannot nest, so the boxes carry no name and call the server action directly.
 */
function ColumnsForm({
  id,
  columns,
  titleLabel,
}: {
  id: string;
  columns: ColumnMenu;
  titleLabel: string | undefined;
}) {
  // What each box shows: the saved choice, updated at once on a tick and again when the page
  // comes back (Reset changes every box), without remounting the box that has focus.
  const saved = columns.choices.map((c) => (c.shown ? "1" : "0")).join("");
  const [shown, setShown] = useState(saved);
  const [seen, setSeen] = useState(saved);
  const [, startTransition] = useTransition();
  if (seen !== saved) {
    setSeen(saved);
    setShown(saved);
  }
  const save = (next: string | null) => {
    const form = new FormData();
    form.set("workspaceId", columns.workspaceId);
    form.set("page", columns.page);
    if (next === null) form.set("reset", "1");
    else columns.choices.forEach((c, i) => next[i] === "1" && form.append("show", c.key));
    startTransition(() => setTableColumns(form));
  };
  return (
    <div className="space-y-1 border-t border-border-hairline pt-3" data-testid="column-chooser">
      <fieldset aria-describedby={`${id}-hint`}>
        <legend id={id} className="px-3 text-body-sm font-semibold text-ink-muted">
          Columns
        </legend>
        <p id={`${id}-hint`} className="px-3 pb-1 text-body-sm text-ink-muted">
          {titleLabel ? `${titleLabel} always shows. ` : ""}Saved in this browser.
        </p>
        <ul className="space-y-0.5">
          {columns.choices.map((c, i) => (
            <li key={c.key}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control px-3 text-body-md text-ink hover:bg-surface-sunken">
                <input
                  type="checkbox"
                  checked={shown[i] === "1"}
                  onChange={(e) => {
                    const next =
                      shown.slice(0, i) +
                      (e.currentTarget.checked ? "1" : "0") +
                      shown.slice(i + 1);
                    setShown(next);
                    save(next);
                  }}
                  className="size-5 shrink-0 accent-action-secondary"
                />
                {c.label}
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {columns.customized && (
        <div className="px-3 pt-1">
          <button
            type="button"
            onClick={() => save(null)}
            className="min-h-11 rounded-control px-2 text-label-lg font-semibold text-action-emphasis underline underline-offset-4"
          >
            Reset columns
          </button>
        </div>
      )}
    </div>
  );
}
