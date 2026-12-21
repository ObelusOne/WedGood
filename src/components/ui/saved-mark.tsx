import { Check } from "lucide-react";

/**
 * Beside a field that saves itself (RF-02E): "Saving…", then "Saved ✓" until the next change. The
 * sheet explains once, in its description, that changes save as they are made; each field only
 * shows its own state. The live region is always in the page, so a change is announced. A failure
 * is not shown here: the field's own `error` carries the words and the reason.
 */
export function SavedMark({ pending, saved }: { pending: boolean; saved: boolean }) {
  return (
    <span
      aria-live="polite"
      data-testid="saved-mark"
      className="inline-flex min-h-5 items-center gap-1 text-body-sm text-ink-muted"
    >
      {pending ? (
        "Saving…"
      ) : saved ? (
        <>
          <Check aria-hidden="true" className="size-4 text-action-secondary" />
          Saved
        </>
      ) : null}
    </span>
  );
}
