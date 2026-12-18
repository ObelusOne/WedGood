"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { AuthState } from "@/server/auth/actions";
import { devSignIn } from "@/server/auth/dev-actions";

type Account = { key: string; label: string; description: string };

/** Local development only: one click signs in as a seeded demo account. */
export function DevLoginPanel({ accounts, next }: { accounts: readonly Account[]; next: string }) {
  const [state, formAction, pending] = useActionState(devSignIn, {
    status: "idle",
  } as AuthState);
  return (
    <section
      aria-labelledby="dev-login-heading"
      className="space-y-3 rounded-card border border-dashed border-border-control bg-surface-muted p-4"
    >
      <div className="space-y-1">
        <h2 id="dev-login-heading" className="text-label-lg font-semibold">
          Developer shortcut
        </h2>
        <p className="text-body-sm text-ink-muted">
          Local development only. Signs in as a seeded demo account (<code>pnpm db:seed</code>).
        </p>
      </div>
      <form action={formAction} className="space-y-2">
        <input type="hidden" name="next" value={next} />
        {accounts.map((a) => (
          <Button
            key={a.key}
            type="submit"
            name="account"
            value={a.key}
            variant="outline"
            disabled={pending}
            className="w-full flex-col items-start gap-0 py-2 text-left"
          >
            <span>Sign in as {a.label}</span>
            <span className="text-body-sm font-normal tracking-normal">{a.description}</span>
          </Button>
        ))}
      </form>
      <div aria-live="polite">
        {state.status === "error" && (
          <p role="alert" className="text-body-sm text-danger">
            {state.message}
          </p>
        )}
      </div>
    </section>
  );
}
