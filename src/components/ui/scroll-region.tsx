"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A box that scrolls sideways (and, when it is given a height, up and down) and makes that easy to
 * do and easy to see:
 *
 * - **Scrollbar.** Always drawn (`scroll-region`), so a wide table never looks cut off.
 * - **Keyboard.** The box takes focus, and the arrow keys move it; Home and End jump to the first
 *   and last column. Focus shows the usual ring.
 * - **Buttons.** When there is more to the left or the right, two 44px buttons above the box move
 *   it by most of its width. They are not drawn when everything fits.
 * - **Wheel and trackpad.** Native: a trackpad swipe, or Shift with the wheel.
 * - **Middle button.** Hold it and drag to pan. A middle click that does not drag still does what
 *   the browser would do over a link, such as opening the record in a new tab.
 *
 * `label` names the region for screen readers, such as "Guests table".
 */
export function ScrollRegion({
  label,
  className,
  children,
}: {
  label: string;
  className?: string | undefined;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [measure]);

  // Middle button: drag to pan. A click that never moved is left alone.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let start: { x: number; y: number; left: number; top: number } | null = null;
    let dragged = false;
    const onDown = (event: MouseEvent) => {
      if (event.button !== 1) return;
      // Nothing to pan: leave the browser's own middle-click alone.
      if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) return;
      event.preventDefault();
      dragged = false;
      start = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop };
      el.style.cursor = "grabbing";
    };
    const onMove = (event: MouseEvent) => {
      if (!start) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (!dragged && Math.hypot(dx, dy) < 4) return;
      dragged = true;
      el.scrollLeft = start.left - dx;
      el.scrollTop = start.top - dy;
    };
    const onUp = () => {
      if (!start) return;
      start = null;
      el.style.cursor = "";
    };
    // After a drag, the release must not also open whatever link lies under the pointer.
    const onAux = (event: MouseEvent) => {
      if (event.button === 1 && dragged) {
        event.preventDefault();
        event.stopPropagation();
        dragged = false;
      }
    };
    el.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    el.addEventListener("auxclick", onAux, true);
    return () => {
      el.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      el.removeEventListener("auxclick", onAux, true);
    };
  }, []);

  const move = (direction: -1 | 1) => {
    const el = box.current;
    if (!el) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({
      left: direction * Math.max(120, el.clientWidth * 0.8),
      behavior: calm ? "auto" : "smooth",
    });
  };

  const button =
    "inline-flex size-11 items-center justify-center rounded-full border border-border-control bg-surface text-ink hover:bg-surface-sunken disabled:opacity-40 disabled:hover:bg-surface";
  return (
    <div className="space-y-1">
      {(more.left || more.right) && (
        <div className="flex items-center justify-end gap-1 text-body-sm text-ink-muted">
          <span aria-hidden="true">Scroll sideways</span>
          <button
            type="button"
            className={button}
            aria-label={`Scroll ${label} left`}
            disabled={!more.left}
            onClick={() => move(-1)}
          >
            <ChevronLeft aria-hidden="true" className="size-5" />
          </button>
          <button
            type="button"
            className={button}
            aria-label={`Scroll ${label} right`}
            disabled={!more.right}
            onClick={() => move(1)}
          >
            <ChevronRight aria-hidden="true" className="size-5" />
          </button>
        </div>
      )}
      <div
        ref={box}
        role="region"
        aria-label={label}
        tabIndex={0}
        onScroll={measure}
        onKeyDown={(event) => {
          // Home and End jump to the first and last column when the table itself has focus and has
          // no height of its own to scroll; otherwise they keep their usual up and down meaning.
          const el = event.currentTarget;
          if (event.target !== el || el.scrollHeight > el.clientHeight + 1) return;
          if (event.key !== "Home" && event.key !== "End") return;
          event.preventDefault();
          el.scrollTo({ left: event.key === "Home" ? 0 : el.scrollWidth, behavior: "auto" });
        }}
        className={cn(
          "scroll-region relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}
