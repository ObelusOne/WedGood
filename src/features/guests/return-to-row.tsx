"use client";

import { useEffect } from "react";
import { revealElement } from "@/lib/reveal";

const ROWS = {
  guest: /^guest-[0-9a-f-]{36}$/i,
  task: /^task-[0-9a-f-]{36}$/i,
  attention: /^attention-[\w:.-]{1,160}$/,
} as const;

/**
 * Coming back from a record (its back link ends in `#guest-[id]`, `#task-[id]` or
 * `#attention-[key]`): bring that row into view, opening a folded group if needed, mark it for a
 * moment and put focus on its first control, so keyboard and screen reader users continue where
 * they left off (RD-05A, RD-03C). Does nothing without such a fragment or row.
 */
export function ReturnToRow({ row = "guest" }: { row?: keyof typeof ROWS }) {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!ROWS[row].test(id)) return;
    const el = document.getElementById(id);
    if (!el) return;
    for (let d = el.closest("details"); d; d = d.parentElement?.closest("details") ?? null)
      d.open = true;
    // The row's name when it is a control (a guest's link, a task's edit button), else its first.
    const target =
      el.querySelector<HTMLElement>(":is(h2, h3, h4) :is(a[href], button)") ??
      el.querySelector<HTMLElement>(row === "guest" ? "a[href]" : "a[href], button");
    target?.focus({ preventScroll: true });
    revealElement(id);
  }, [row]);
  return null;
}
