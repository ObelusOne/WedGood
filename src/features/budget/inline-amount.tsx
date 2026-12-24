"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { currencySymbol } from "@/domain/money/money";
import type { ItemField } from "@/domain/budget/input";
import { updateItem, type BudgetActionState } from "@/server/budget/actions";

const idle: BudgetActionState = { status: "idle" };

/**
 * A cost's single amount, edited in place (RF-07C). It posts the whole item to the same
 * `updateItem` action the edit tray uses, with the version the page was drawn from, so a change
 * made elsewhere is refused with the same "Someone changed this" message instead of being
 * overwritten. Only for a one-amount cost that is not booked; everything else keeps the tray.
 *
 * Blank is allowed and means "not known yet", never zero. Enter saves, Escape cancels, and focus
 * returns to the button either way.
 */
export function InlineAmount({
  workspaceId,
  itemId,
  version,
  itemName,
  currency,
  display,
  values,
}: {
  workspaceId: string;
  itemId: string;
  version: number;
  itemName: string;
  currency: string;
  /** What the amount reads as when not editing ("$950", "Not known yet"). */
  display: string;
  /** The item's current form values; `amount` is the one that changes. */
  values: Record<ItemField, string>;
}) {
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const restore = useRef(false);
  const [state, formAction, pending] = useActionState(
    async (prev: BudgetActionState, form: FormData) => {
      const next = await updateItem(prev, form);
      if (next.status === "ok") {
        restore.current = true;
        setEditing(false);
        toast({ message: "Saved." });
      }
      return next;
    },
    idle,
  );

  useEffect(() => {
    if (editing) input.current?.select();
    else if (restore.current) {
      restore.current = false;
      button.current?.focus();
    }
  }, [editing]);

  const cancel = () => {
    restore.current = true;
    setEditing(false);
  };

  if (!editing) {
    return (
      <button
        ref={button}
        type="button"
        onClick={() => setEditing(true)}
        aria-label={`Change the amount for ${itemName}. Now ${display}.`}
        data-testid="inline-amount-button"
        className="-my-1 inline-flex min-h-11 max-w-full items-center justify-end rounded-control px-1 text-right font-semibold underline decoration-border-control decoration-dotted underline-offset-4 hover:bg-surface-sunken wrap-anywhere"
      >
        {display}
      </button>
    );
  }

  const error = state.status === "error" ? state : null;
  const fieldError = error?.fieldErrors.amount;
  const echoed = error?.values.amount;
  const hidden: Record<string, string> = {
    ...values,
    workspaceId,
    itemId,
    version: String(version),
  };
  delete hidden.amount;
  return (
    <form
      action={formAction}
      noValidate
      className="ml-auto max-w-72 space-y-1"
      data-testid="inline-amount-form"
      data-inline-amount-form=""
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          cancel();
        }
      }}
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <label className="block text-left text-body-sm text-ink-muted" htmlFor={`amt-${itemId}`}>
        Amount for {itemName} ({currency})
      </label>
      <div className="flex items-center gap-1">
        <span aria-hidden="true" className="text-ink-muted">
          {currencySymbol(currency)}
        </span>
        <input
          ref={input}
          id={`amt-${itemId}`}
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={echoed ?? values.amount}
          placeholder="Not known yet"
          aria-invalid={fieldError ? true : undefined}
          aria-describedby={error ? `amt-${itemId}-error` : undefined}
          autoFocus
          className="min-h-11 w-full min-w-0 rounded-control border border-border-control bg-surface px-2 text-right text-body-md tabular-nums"
        />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={cancel}>
          Cancel
        </Button>
      </div>
      <div aria-live="polite">
        {error && (
          <p id={`amt-${itemId}-error`} role="alert" className="text-left text-body-sm text-danger">
            {fieldError ?? error.message}
          </p>
        )}
      </div>
    </form>
  );
}
