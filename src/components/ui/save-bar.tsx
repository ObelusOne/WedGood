"use client";

import { useEffect, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** Closing or reloading with unsaved changes asks first. (In-app links keep the Unsaved notice.) */
export function useUnsavedGuard(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
}

/**
 * The one Save for a settings form, pinned to the bottom of the screen so it stays in reach however
 * long the form is. It belongs inside the `<form>` it saves and says what that Save covers, so a
 * page of several cards reads as one save boundary. `detail` carries the server's message.
 */
export function SaveBar({
  covers,
  dirty,
  pending,
  failed,
  saved,
  label,
  pendingLabel,
  detail,
}: {
  /** What one press of Save keeps, in a few words: "all three sections". */
  covers: string;
  dirty: boolean;
  pending: boolean;
  failed: boolean;
  /** The server's confirmation of the last save, while nothing has changed since; else null. */
  saved: string | null;
  label: string;
  pendingLabel: string;
  detail?: ReactNode;
}) {
  const status = pending
    ? "Saving…"
    : failed
      ? "Not saved."
      : dirty
        ? "Unsaved changes."
        : (saved ?? "No changes yet.");
  return (
    <div
      role="region"
      aria-label="Save"
      data-testid="save-bar"
      data-sticky-bar
      className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 rounded-card border border-border-hairline bg-surface p-3 shadow-ambient-md sm:p-4 lg:bottom-4 print:hidden"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-48 space-y-0.5" aria-live="polite">
          <p
            className={
              failed ? "text-body-md font-semibold text-danger" : "text-body-md font-semibold"
            }
            data-testid="save-status"
          >
            {status}
          </p>
          <p className="text-body-sm text-ink-muted">Save keeps {covers}.</p>
          {detail}
        </div>
        <Button type="submit" variant="primary" disabled={pending} className="w-full sm:w-auto">
          {pending ? pendingLabel : label}
        </Button>
      </div>
    </div>
  );
}
