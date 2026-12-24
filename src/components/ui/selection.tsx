"use client";

import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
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
        className="size-5 cursor-pointer accent-action-secondary"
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
}: {
  shownIds: readonly string[];
  label?: string;
  /** Visually hide the words (table header cell). */
  compact?: boolean;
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
        className="size-5 cursor-pointer accent-action-secondary"
        data-testid="select-all"
      />
      <span className={compact ? "sr-only" : undefined}>
        {label}
        <span className="sr-only"> shown ({shownIds.length})</span>
      </span>
    </label>
  );
}
