"use client";

import { Check, Copy } from "lucide-react";
import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { replaceForwardingAddress, type ForwardingActionState } from "@/server/mail/actions";

const idle: ForwardingActionState = { status: "idle" };

function Result({ state }: { state: ForwardingActionState }) {
  return (
    <p
      role={state.status === "error" ? "alert" : "status"}
      className={
        state.status === "error" ? "text-body-md text-danger" : "text-body-md text-ink-muted"
      }
    >
      {state.status === "idle" ? "" : state.message}
    </p>
  );
}

/**
 * The forwarding address with a copy button (INTAKE-8). It wraps on narrow screens, one click
 * selects all of it, and when the browser refuses the clipboard it is selected to copy by hand.
 */
export function ForwardingAddressField({ address }: { address: string }) {
  const [state, setState] = useState<"idle" | "copied" | "refused">("idle");
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    if (state === "refused" && box.current) {
      window.getSelection()?.selectAllChildren(box.current);
    }
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setState("copied");
    } catch {
      setState("refused");
    }
  }

  return (
    <div className="space-y-2">
      <p className="text-body-md font-semibold">Your wedding&apos;s forwarding address</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <code
          ref={box}
          data-testid="forwarding-address"
          className="block min-h-11 w-full min-w-0 rounded-control border border-border-control bg-surface px-3 py-2.5 font-mono text-body-md text-ink select-all wrap-anywhere"
        >
          {address}
        </code>
        <Button type="button" variant="outline" onClick={copy} className="shrink-0">
          {state === "copied" ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Copy aria-hidden className="size-4" />
          )}
          Copy address
        </Button>
      </div>
      <p role="status" className="text-body-sm text-ink-muted">
        {state === "copied"
          ? "Copied. Add it to your contacts so it's easy to forward to."
          : state === "refused"
            ? "Your browser didn't allow copying. The address is selected: copy it yourself."
            : ""}
      </p>
    </div>
  );
}

/**
 * Creates the first address (the page's one filled action) or replaces it after a confirmation
 * step, because the old one stops working at once. One component for both, so the result is still
 * announced after the page refreshes with the new address.
 */
export function ForwardingAddressControls({
  workspaceId,
  current,
  note,
}: {
  workspaceId: string;
  current: { id: string; address: string } | null;
  /** Shown under the address: who may send to it. */
  note?: ReactNode;
}) {
  const [state, action, pending] = useActionState(replaceForwardingAddress, idle);
  const [confirming, setConfirming] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [handled, setHandled] = useState<ForwardingActionState>(idle);

  useEffect(() => {
    if (confirming) question.current?.focus();
  }, [confirming]);

  // After a replace, the confirmation closes and its result is announced.
  if (state !== handled) {
    setHandled(state);
    if (state.status === "ok") setConfirming(false);
  }

  if (!current) {
    return (
      <form action={action} className="space-y-2">
        <input type="hidden" name="workspaceId" value={workspaceId} />
        <input type="hidden" name="current" value="" />
        <Button type="submit" disabled={pending}>
          {pending ? "Creating…" : "Create a forwarding address"}
        </Button>
        <Result state={state} />
      </form>
    );
  }

  return (
    <div className="space-y-3">
      <ForwardingAddressField address={current.address} />
      {note}
      {confirming ? (
        <form action={action} className="space-y-3 rounded-card border border-border-hairline p-4">
          <input type="hidden" name="workspaceId" value={workspaceId} />
          <input type="hidden" name="current" value={current.id} />
          <p ref={question} tabIndex={-1} className="text-body-md">
            Replace the address? The current one stops working straight away: anything sent to it
            afterwards is refused. Update it wherever you saved it.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="outline" disabled={pending}>
              {pending ? "Replacing…" : "Replace the address"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                setConfirming(false);
                requestAnimationFrame(() => opener.current?.focus());
              }}
            >
              Keep this address
            </Button>
          </div>
        </form>
      ) : (
        <Button ref={opener} type="button" variant="outline" onClick={() => setConfirming(true)}>
          Replace the address…
        </Button>
      )}
      <Result state={state} />
    </div>
  );
}
