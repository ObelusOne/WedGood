"use client";

import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";

/**
 * "From page N" on the review screen (INTAKE-6): a link beside a prefilled field shows the file's
 * words it came from. The layout provides this context; the source panel's text marks the words.
 */

export type HighlightTarget = {
  part: number;
  quote: string;
  cell: string | null;
  /** Changes on every show, so showing the same words again scrolls to them again. */
  seq?: number;
};

type HighlightValue = {
  target: HighlightTarget | null;
  show: (target: HighlightTarget) => void;
};

export const HighlightContext = createContext<HighlightValue>({
  target: null,
  show: () => undefined,
});

export const useHighlight = () => useContext(HighlightContext);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where the quote sits in the text, ignoring case and spacing; null when it isn't there. */
export function findQuote(text: string, quote: string): { start: number; end: number } | null {
  const words = quote.trim().split(/\s+/).filter(Boolean).map(escape);
  if (words.length === 0) return null;
  const match = new RegExp(words.join("\\s+"), "i").exec(text);
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}

/** A mark that scrolls into view and takes focus when it appears. */
function FocusMark({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "center" });
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <mark
      ref={ref}
      tabIndex={-1}
      data-testid="source-highlight"
      className="rounded-sm bg-selected px-0.5 text-on-selected outline-none focus-visible:outline-2 focus-visible:outline-focus"
    >
      {children}
    </mark>
  );
}

/** A part's text, with the highlighted quote marked when it is this part's. */
export function HighlightText({ part, text }: { part: number; text: string }) {
  const { target } = useHighlight();
  const at = target && target.part === part && !target.cell ? findQuote(text, target.quote) : null;
  if (!at) return <>{text}</>;
  return (
    <>
      {text.slice(0, at.start)}
      <FocusMark key={target!.seq ?? 0}>{text.slice(at.start, at.end)}</FocusMark>
      {text.slice(at.end)}
    </>
  );
}

/** A sheet cell, marked whole when it is the highlighted cell. */
export function HighlightCell({ part, cell, text }: { part: number; cell: string; text: string }) {
  const { target } = useHighlight();
  if (!target || target.part !== part || target.cell !== cell) return <>{text}</>;
  return <FocusMark key={target.seq ?? 0}>{text}</FocusMark>;
}
