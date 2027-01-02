"use client";

import { X } from "lucide-react";
import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { buttonClasses } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/*
 * One selection of records on a list page (Venues, Vendors, the guest list; ADR-039, ADR-040,
 * ADR-071). Picks live in this tab's session storage, so a filter, a view switch or a trip to
 * another page keeps them. Without storage (private mode, blocked site data) they last until the
 * page reloads. Picks that no longer exist simply drop out.
 */

const listeners = new Set<() => void>();
const memory = new Map<string, string>();

function readRaw(key: string): string {
  const cached = memory.get(key);
  if (cached !== undefined) return cached;
  let raw = "[]";
  try {
    raw = window.sessionStorage.getItem(key) ?? "[]";
  } catch {
    // Storage unavailable: keep picks in memory only.
  }
  memory.set(key, raw);
  return raw;
}

function writeIds(key: string, ids: readonly string[]) {
  const raw = JSON.stringify(ids);
  memory.set(key, raw);
  try {
    window.sessionStorage.setItem(key, raw);
  } catch {
    // Storage unavailable: the memory copy above is enough for this page.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function parseIds(raw: string, known: ReadonlySet<string>, max: number): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return [
      ...new Set(value.filter((v): v is string => typeof v === "string" && known.has(v))),
    ].slice(0, max);
  } catch {
    return [];
  }
}

type Selection = {
  ids: readonly string[];
  toggle: (id: string, on: boolean) => void;
  setMany: (ids: readonly string[], on: boolean) => void;
  clear: () => void;
};

const SelectionContext = createContext<Selection | null>(null);

/** The selection, or null outside a SelectionProvider (a component used on several pages). */
export function useOptionalSelection(): Selection | null {
  return use(SelectionContext);
}

export function useSelection(): Selection {
  const value = use(SelectionContext);
  if (!value) throw new Error("Selection checkboxes need a SelectionProvider");
  return value;
}

export function SelectionProvider({
  storageKey,
  options,
  initial = [],
  max = 500,
  children,
}: {
  storageKey: string;
  /** Every record, not only the filtered ones, so a hidden pick keeps its name. */
  options: readonly { id: string }[];
  /** Picks from the URL (`?picked=`), used when returning from a comparison link. */
  initial?: readonly string[];
  /** The most picks kept (the bulk limit). */
  max?: number;
  children: ReactNode;
}) {
  const known = useMemo(() => new Set(options.map((o) => o.id)), [options]);
  const raw = useSyncExternalStore(
    subscribe,
    () => readRaw(storageKey),
    () => JSON.stringify(initial),
  );
  // Picks that no longer exist (removed elsewhere, or by a bulk Remove) simply drop out.
  const ids = useMemo(() => parseIds(raw, known, max), [raw, known, max]);
  const initialKey = initial.join(",");

  // A `?picked=` link replaces whatever this tab had picked before.
  useEffect(() => {
    if (initialKey) writeIds(storageKey, initialKey.split(","));
  }, [storageKey, initialKey]);

  const selection = useMemo<Selection>(
    () => ({
      ids,
      toggle: (id, on) => {
        const without = ids.filter((x) => x !== id);
        writeIds(storageKey, on ? [...without, id] : without);
      },
      setMany: (many, on) => {
        const set = new Set(many);
        const without = ids.filter((x) => !set.has(x));
        writeIds(storageKey, on ? [...without, ...many] : without);
      },
      clear: () => writeIds(storageKey, []),
    }),
    [ids, storageKey],
  );

  return <SelectionContext value={selection}>{children}</SelectionContext>;
}

/** The tick box on one row or card. Its label names the record, so it is never anonymous. */
export function SelectCheckbox({
  id,
  name,
  variant = "inline",
  phoneReveal = false,
}: {
  id: string;
  name: string;
  /** "overlay" sits on a card photo; "inline" sits in a row or table cell. */
  variant?: "inline" | "overlay";
  /**
   * Phones show the tick box only once something is picked (picked first from the row's menu), so a
   * dense list keeps its rows short (the guest list, ADR-071). Wider screens always show it.
   */
  phoneReveal?: boolean;
}) {
  const { ids, toggle } = useSelection();
  return (
    <label
      data-phone-hidden={phoneReveal && ids.length === 0 ? "" : undefined}
      className={cn(
        "relative z-10 inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-control",
        variant === "overlay" && "bg-surface/90 px-3 text-label-md font-semibold shadow-ambient-sm",
      )}
      data-testid="select-checkbox"
    >
      {/* Inline, the name is an attribute, not hidden text, so a table's row header reads as the
          record's name alone. */}
      <input
        type="checkbox"
        checked={ids.includes(id)}
        onChange={(event) => toggle(id, event.currentTarget.checked)}
        aria-label={variant === "overlay" ? undefined : `Select ${name}`}
        className="size-6 cursor-pointer accent-action-secondary sm:size-5"
      />
      {variant === "overlay" && (
        <span>
          Select<span className="sr-only"> {name}</span>
        </span>
      )}
    </label>
  );
}

/** "Select all shown": ticks (or clears) every row the current filters show. Mixed when some are. */
export function SelectAllCheckbox({
  shownIds,
  label = "Select all",
  compact = false,
  narrow = false,
}: {
  shownIds: readonly string[];
  label?: string;
  /** Visually hide the words (table header cell). */
  compact?: boolean;
  /** Below 360px show "All" (the name stays "Select all"), for the selection bar. */
  narrow?: boolean;
}) {
  const { ids, setMany } = useSelection();
  const ref = useRef<HTMLInputElement>(null);
  const picked = shownIds.filter((id) => ids.includes(id)).length;
  const all = shownIds.length > 0 && picked === shownIds.length;
  const some = picked > 0 && !all;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some;
  }, [some]);
  return (
    <label className="inline-flex min-h-11 min-w-11 cursor-pointer items-center gap-2 text-label-lg font-semibold text-ink">
      <input
        ref={ref}
        type="checkbox"
        checked={all}
        onChange={() => setMany(shownIds, !all)}
        className="size-6 cursor-pointer accent-action-secondary sm:size-5"
        data-testid="select-all"
      />
      <span className={compact ? "sr-only" : undefined}>
        {narrow ? (
          <>
            <span aria-hidden="true" className="min-[360px]:hidden">
              All
            </span>
            <span className="max-[359px]:sr-only">{label}</span>
          </>
        ) : (
          label
        )}
        <span className="sr-only"> shown ({shownIds.length})</span>
      </span>
    </label>
  );
}

/**
 * Where focus goes when the bar disappears under it (Clear, or a Remove that took every pick):
 * the first tick box still on the page, else the page title.
 */
function focusAfterBarCloses() {
  const active = document.activeElement;
  if (active && active !== document.body) return;
  const box = [
    ...document.querySelectorAll<HTMLElement>('[data-testid="select-checkbox"] input'),
  ].find((el) => el.offsetParent !== null);
  if (box) {
    box.focus();
    return;
  }
  const title = document.querySelector<HTMLElement>("h1");
  if (title) {
    title.tabIndex = -1;
    title.focus();
  }
}

/** How many picked names the detail line lists before it is cut off with an ellipsis. */
const NAMES_SHOWN = 12;

/**
 * The selection bar shared by every list with bulk changes (the guest list, Venues, Vendors;
 * ADR-071, ADR-072). Shown only once something is picked, pinned above the phone's bottom bar.
 *
 * Its shape never depends on the count, so it does not grow or shrink as picks come and go: the
 * count, then exactly one detail line (the hint when there is one, otherwise the picked names on
 * one line), then Select all (what the filters show), the page's one Change menu and Clear. A
 * trailing action (Compare) sits beside the count on phones, so the controls keep one row there as
 * on the guest list, and after Clear on wider screens. Below 360px the controls get shorter faces
 * (All, the X, Compare's icon and count) so the shape holds at 320px too. Select all lives here, not above the list,
 * so a phone keeps the first record above the bottom bar (RD-05A). Announcements come from a
 * region that is always on the page, since one that mounts with its text is often not read.
 */
export function SelectionBarFrame({
  label,
  count,
  status,
  announcement,
  hint,
  names,
  shownIds,
  children,
  trailing,
}: {
  /** The bar's region name, such as "Selected guests". */
  label: string;
  /** How many are picked (records that still exist). */
  count: number;
  /** "3 guests selected, 1 hidden by filters." */
  status: string;
  /** What screen readers hear when the count changes; defaults to the status and hint. */
  announcement?: string | undefined;
  /** One short line: what to do next, or why something is not offered. Wins over the names. */
  hint?: string | null | undefined;
  /** The picked names, shown on the detail line when there is no hint. */
  names: readonly string[];
  shownIds: readonly string[];
  /** The Change menu, before Clear. */
  children?: ReactNode;
  /** Compare on Venues and Vendors: beside the count on phones, after Clear on wider screens. */
  trailing?: ReactNode;
}) {
  const { clear } = useSelection();
  const [prevCount, setPrevCount] = useState(count);
  const [cleared, setCleared] = useState(false);
  if (count !== prevCount) {
    setPrevCount(count);
    setCleared(count === 0 && prevCount > 0);
  }
  useEffect(() => {
    if (cleared) focusAfterBarCloses();
  }, [cleared]);

  const spoken = announcement ?? [status, hint].filter(Boolean).join(" ");
  const shown = names.slice(0, NAMES_SHOWN).join(" · ");

  return (
    <>
      <p className="sr-only" aria-live="polite" data-testid="selection-status">
        {count > 0 ? spoken : cleared ? "Selection cleared." : ""}
      </p>
      {count > 0 && (
        <div
          role="region"
          aria-label={label}
          data-testid="selection-bar"
          data-sticky-bar
          className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 rounded-card border border-border-hairline bg-surface p-3 shadow-ambient-md sm:p-4 lg:bottom-4"
        >
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 sm:flex sm:flex-wrap sm:gap-x-4">
            <div className="min-w-0 sm:flex-1 sm:basis-52">
              <p className="truncate text-body-md font-semibold text-ink">{status}</p>
              {hint ? (
                <p id="selection-bar-hint" className="text-body-sm text-ink-muted">
                  {hint}
                </p>
              ) : (
                <p className="truncate text-body-sm text-ink-muted" data-testid="selection-names">
                  {shown}
                </p>
              )}
            </div>
            {trailing && <div className="col-start-2 row-start-1 sm:order-last">{trailing}</div>}
            <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-2">
              <SelectAllCheckbox shownIds={shownIds} narrow />
              {children}
              <button
                type="button"
                onClick={clear}
                aria-label="Clear selection"
                className={buttonClasses({ variant: "quiet", size: "sm", className: "gap-1 px-3" })}
              >
                <X aria-hidden="true" className="size-4" />
                {/* Below 360px the X stands alone (its name stays "Clear selection") so the
                    controls keep one row. */}
                <span className="max-[359px]:sr-only">Clear</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
