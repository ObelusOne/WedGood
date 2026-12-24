"use client";

import { Info } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A long caveat folded behind a small Info button (RF-08A). The screen says the short version in
 * plain sight; this holds the qualification ("“Shared” means you told us you shared it, not that it
 * was delivered or read") for whoever wants it. It opens in place, below the line it belongs to,
 * rather than floating, so it works on a phone, at 200% zoom and with a screen reader.
 *
 * `label` names the button and says what it explains, such as "What “Shared” means". Escape closes
 * it and returns focus to the button. Never put the only copy of something a person must read
 * before acting in here: a consequence belongs in plain text beside the action.
 */
export function InfoNote({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const button = useRef<HTMLButtonElement>(null);
  return (
    <span
      className={cn("inline", className)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        className="-my-3 inline-flex size-11 shrink-0 items-center justify-center rounded-full align-middle text-ink-muted hover:text-action-emphasis"
      >
        <Info aria-hidden="true" className="size-4" />
      </button>
      <span
        id={panel}
        hidden={!open}
        className="mt-1 block max-w-prose rounded-control bg-surface-sunken px-3 py-2 text-body-sm font-normal text-ink-muted"
      >
        {children}
      </span>
    </span>
  );
}
