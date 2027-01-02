"use client";

import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { iconButtonClasses } from "@/components/ui/button";
import { formatBytes } from "@/domain/documents/validate";

export type PageItem = { id: string; name: string; size: number };

/**
 * Photos in the order they'll be kept (ADR-082, INTAKE-9). As pages, each row has Move up and
 * Move down (the keyboard and screen-reader alternative to dragging); focus follows the moved
 * page. Remove is offered when `onRemove` is given.
 */
export function PhotoPages({
  items,
  asPages,
  onMove,
  onRemove,
}: {
  items: readonly PageItem[];
  asPages: boolean;
  onMove: (id: string, by: -1 | 1) => void;
  onRemove?: (index: number) => void;
}) {
  const moved = useRef<{ id: string; by: -1 | 1 } | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  // After a move, focus follows the page to its new place (or the other button at an end).
  useEffect(() => {
    const last = moved.current;
    if (!last) return;
    moved.current = null;
    const index = items.findIndex((p) => p.id === last.id);
    const atEnd = last.by === -1 ? index === 0 : index === items.length - 1;
    const direction = atEnd ? (last.by === -1 ? "down" : "up") : last.by === -1 ? "up" : "down";
    buttons.current.get(`${last.id}:${direction}`)?.focus();
  }, [items]);

  const keep = (key: string) => (el: HTMLButtonElement | null) => {
    if (el) buttons.current.set(key, el);
    else buttons.current.delete(key);
  };
  const move = (id: string, by: -1 | 1) => {
    moved.current = { id, by };
    onMove(id, by);
  };

  return (
    <ol aria-label={asPages ? "Pages, in order" : "Photos"} className="record-list">
      {items.map((item, index) => {
        const label = asPages ? `Page ${index + 1}` : item.name || "Photo";
        return (
          <li
            key={item.id}
            className="flex items-center justify-between gap-3 px-3 py-1.5 text-body-md"
          >
            <span className="min-w-0">
              <span className="block wrap-anywhere">{label}</span>
              <span className="block truncate text-body-sm text-ink-muted">
                {asPages && item.name ? `${item.name} · ` : ""}
                {formatBytes(item.size)}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              {asPages && (
                <>
                  <button
                    type="button"
                    className={iconButtonClasses}
                    aria-label={`Move page ${index + 1} up`}
                    disabled={index === 0}
                    ref={keep(`${item.id}:up`)}
                    onClick={() => move(item.id, -1)}
                  >
                    <ArrowUp aria-hidden="true" className="size-5" />
                  </button>
                  <button
                    type="button"
                    className={iconButtonClasses}
                    aria-label={`Move page ${index + 1} down`}
                    disabled={index === items.length - 1}
                    ref={keep(`${item.id}:down`)}
                    onClick={() => move(item.id, 1)}
                  >
                    <ArrowDown aria-hidden="true" className="size-5" />
                  </button>
                </>
              )}
              {onRemove && (
                <button
                  type="button"
                  className={iconButtonClasses}
                  aria-label={`Remove ${asPages ? `page ${index + 1}` : label}`}
                  onClick={() => onRemove(index)}
                >
                  <X aria-hidden="true" className="size-5" />
                </button>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** "Keep the photos as one document, in this order", shown for two or more photos. */
export function CombineChoice({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 items-start gap-3 text-body-md">
      <input
        type="checkbox"
        name="combinePhotos"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 size-5 shrink-0 accent-[var(--color-focus)]"
      />
      <span>
        Keep the photos as one document, in this order
        <span className="block text-body-sm text-ink-muted">
          For the pages of one brochure or menu. Saved as a PDF.
        </span>
      </span>
    </label>
  );
}
