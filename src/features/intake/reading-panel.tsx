"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useActionState, useEffect, useTransition, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { readItem, type ReadingActionState } from "@/server/intake/reading-actions";

export type ReadingPanelState =
  | { kind: "off"; isOwner: boolean }
  | { kind: "not_set_up"; message: string }
  | { kind: "never" }
  | { kind: "reading" }
  | { kind: "ready"; runId: string; applied: boolean }
  | { kind: "failed"; message: string };

const POLL_MS = 2500;

/**
 * The reading's state on the review screen (INTAKE-6): start it, watch it, and use it. Reading never
 * blocks the form below, which stays open in every state. A reading that finishes while the page
 * is open doesn't replace what was typed: the couple chooses "Fill in from the reading".
 */
export function ReadingPanel({
  workspaceId,
  itemId,
  state,
  canRead,
  settingsHref,
  children,
}: {
  workspaceId: string;
  itemId: string;
  state: ReadingPanelState;
  /** The member may start a reading (documents access; the item is to check). */
  canRead: boolean;
  settingsHref: string;
  /** What the reading found, shown when it is ready. */
  children?: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [, startTransition] = useTransition();
  const [action, formAction, pending] = useActionState<ReadingActionState, FormData>(
    async (prev, form) => {
      const next = await readItem(prev, form);
      if (next.status === "ok") withParam("reading", "pending");
      return next;
    },
    { status: "idle" },
  );

  function withParam(key: string, value: string) {
    const next = new URLSearchParams(params.toString());
    next.set(key, value);
    startTransition(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
  }

  // While reading, check again every few seconds. Marking the address "pending" tells the page
  // that this screen was open before the reading finished, so it won't replace what was typed.
  useEffect(() => {
    if (state.kind !== "reading") return;
    if (params.get("reading") !== "pending") withParam("reading", "pending");
    const timer = window.setInterval(() => startTransition(() => router.refresh()), POLL_MS);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.kind]);

  const readButton = (label: string, variant: "outline" | "quiet" = "outline") =>
    canRead ? (
      <form action={formAction}>
        <input type="hidden" name="workspaceId" value={workspaceId} />
        <input type="hidden" name="itemId" value={itemId} />
        <Button type="submit" variant={variant} size="sm" disabled={pending}>
          {pending ? "Starting…" : label}
        </Button>
      </form>
    ) : null;

  let body: ReactNode;
  switch (state.kind) {
    case "off":
      body = (
        <p className="text-body-md text-ink-muted">
          Reading files is off for this wedding, so fill it in yourself.{" "}
          {state.isOwner ? (
            <Link
              href={settingsHref}
              className="font-semibold text-action-emphasis underline underline-offset-4"
            >
              Turn on reading
            </Link>
          ) : (
            "The owner can turn it on in Settings."
          )}
        </p>
      );
      break;
    case "not_set_up":
      body = (
        <p className="text-body-md text-ink-muted">{state.message} Fill it in yourself below.</p>
      );
      break;
    case "never":
      body = (
        <div className="space-y-2">
          <p className="text-body-md text-ink-muted">
            The app can read this file and fill in what it finds, with where each value came from.
          </p>
          {readButton("Read it for me")}
        </div>
      );
      break;
    case "reading":
      body = (
        <p className="text-body-md">
          Reading the file… This takes up to a minute. You can start filling it in yourself
          meanwhile; when it finishes, you choose whether to use it.
        </p>
      );
      break;
    case "ready":
      body = (
        <div className="space-y-3">
          {state.applied ? (
            <p className="text-body-md">
              Filled in from the file. Check what it found; nothing is saved until you save.
            </p>
          ) : (
            <div className="space-y-2">
              <p className="text-body-md">The reading is done.</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => withParam("reading", state.runId)}
              >
                Fill in from the reading
              </Button>
              <p className="text-body-sm text-ink-muted">
                This replaces what you&apos;ve typed on this screen.
              </p>
            </div>
          )}
          {children}
        </div>
      );
      break;
    case "failed":
      body = (
        <div className="space-y-2">
          <p className="text-body-md">
            <span className="font-semibold">Couldn&apos;t read it.</span> {state.message} You can
            still fill it in yourself below.
          </p>
          {readButton("Try again")}
        </div>
      );
      break;
  }

  return (
    <section
      aria-labelledby="reading-heading"
      className="space-y-3 rounded-card border border-border-hairline bg-surface p-4"
      data-testid="reading-panel"
      data-state={state.kind}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 id="reading-heading" className="text-title font-semibold">
          Reading this file
        </h2>
        {state.kind === "ready" && readButton("Read it again", "quiet")}
      </div>
      <div role="status" aria-live="polite" className="space-y-3">
        {body}
      </div>
      {action.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {action.message}
        </p>
      )}
    </section>
  );
}
