"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { Sample } from "./samples";

/** The words to mark, and a count that changes with each ask, so asking again moves focus again. */
export type MarkTarget = { where: string; seq: number } | null;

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
      data-testid="new-look-mark"
      className="rounded-sm bg-selected px-0.5 text-on-selected outline-none focus-visible:outline-2 focus-visible:outline-focus"
    >
      {children}
    </mark>
  );
}

/** The sample file's text as plain text, with the asked-for words marked (the first place they are). */
export function FilePanel({ file, target }: { file: Sample["file"]; target: MarkTarget }) {
  const lines = file.parts.flatMap((p, pi) => p.lines.map((line, li) => ({ pi, li, line })));
  const hit = target ? lines.find((l) => l.line.includes(target.where)) : undefined;
  return (
    <section
      aria-labelledby="new-look-file"
      className="space-y-4 rounded-card border border-border-hairline bg-surface p-4"
      data-testid="new-look-file"
    >
      <div className="space-y-0.5">
        <h2 id="new-look-file" className="text-title font-semibold wrap-anywhere">
          {file.name}
        </h2>
        <p className="text-body-sm text-ink-muted">{file.kind} · sample file</p>
      </div>
      {file.parts.map((part, pi) => (
        <div key={part.label} className="space-y-2">
          {file.parts.length > 1 && <h3 className="text-label-lg font-semibold">{part.label}</h3>}
          {part.lines.map((line, li) => {
            if (!target || hit?.pi !== pi || hit.li !== li)
              return (
                <p key={li} className="text-body-md wrap-anywhere">
                  {line}
                </p>
              );
            const at = line.indexOf(target.where);
            return (
              <p key={li} className="text-body-md wrap-anywhere">
                {line.slice(0, at)}
                <FocusMark key={target.seq}>{target.where}</FocusMark>
                {line.slice(at + target.where.length)}
              </p>
            );
          })}
        </div>
      ))}
    </section>
  );
}
