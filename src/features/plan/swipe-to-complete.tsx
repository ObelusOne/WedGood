"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** How far a row has to travel to the right, in pixels, before letting go completes it. */
const COMMIT_PX = 96;
/** A swipe is mostly sideways: vertical drift beyond this cancels it so scrolling stays scrolling. */
const MAX_DRIFT_PX = 28;

/**
 * Swipe a task row to the right to complete it, on touch screens (RF-07B). It is a shortcut to the
 * row's own checkbox, never a second way to save: letting go presses that checkbox, so the same
 * action, version check and Undo toast apply, and a stale row says so exactly as a tap would. The
 * checkbox is still the accessible way to complete a task; keyboard and mouse never see the swipe.
 * Only open tasks respond; a finished row's control reopens it, so it is left alone. Motion is
 * skipped when the device asks for reduced motion (the row still completes, it just doesn't slide).
 */
export function SwipeToComplete({ children }: { children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let drag: { row: HTMLElement; id: number; x: number; y: number; moved: boolean } | null = null;

    const completer = (row: HTMLElement) =>
      row.querySelector<HTMLButtonElement>('button[aria-label^="Mark "][aria-label$=" done"]');

    const settle = (row: HTMLElement) => {
      row.style.transition = reduced.matches ? "" : "transform 160ms ease-out";
      row.style.transform = "";
      row.removeAttribute("data-swiping");
    };

    const down = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      const row = (e.target as HTMLElement).closest<HTMLElement>("[data-collection-row]");
      if (!row || !completer(row)) return;
      drag = { row, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      const dy = Math.abs(e.clientY - drag.y);
      if (dy > MAX_DRIFT_PX && !drag.moved) {
        drag = null;
        return;
      }
      if (dx > 8) {
        drag.moved = true;
        drag.row.setAttribute("data-swiping", dx >= COMMIT_PX ? "ready" : "");
        if (!reduced.matches) {
          drag.row.style.transition = "";
          drag.row.style.transform = `translateX(${Math.min(dx, COMMIT_PX + 24)}px)`;
        }
      }
    };
    const end = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { row, x, moved } = drag;
      drag = null;
      const ready = moved && e.type === "pointerup" && e.clientX - x >= COMMIT_PX;
      settle(row);
      if (ready) completer(row)?.click();
    };

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
    };
  }, []);

  // Same spacing as the page it sits in, so wrapping the lists moves nothing.
  // `pan-y` hands vertical scrolling to the browser and leaves sideways drags to us.
  return (
    <div ref={host} className="space-y-4 sm:space-y-6 [&_[data-collection-row]]:touch-pan-y">
      {children}
    </div>
  );
}
