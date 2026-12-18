"use client";

import { useEffect, useRef } from "react";

/**
 * Scrolls a sideways tab row so the current tab is visible, for example "To-dos" at the end of the
 * row on a phone. Renders an empty marker inside the tab `nav` and acts on its parent.
 */
export function ActiveTabIntoView() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const nav = ref.current?.parentElement;
    const current = nav?.querySelector<HTMLElement>("[aria-current='page']");
    const row = current?.closest("ul");
    if (!current || !row) return;
    const left =
      current.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
    if (left < row.scrollLeft || left + current.offsetWidth > row.scrollLeft + row.clientWidth)
      row.scrollLeft = Math.max(0, left - 16);
  });
  return <span ref={ref} hidden />;
}
