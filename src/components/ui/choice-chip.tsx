import type { ReactNode } from "react";

/**
 * A rounded chip that is a real checkbox underneath: Space turns it on and off, a screen reader
 * hears "<label>, checkbox, checked", and it fills with blush while on (ADR-054's selection colour).
 * Used for the RSVP's food and access needs and for picking events (EVT-3). Each chip is at least
 * 44px tall. Put several in a `fieldset` with a legend that asks the question.
 */
export function ChoiceChip({
  checked,
  onChange,
  disabled,
  children,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border-control bg-surface px-4 py-2 text-label-lg text-ink has-[:checked]:border-selected has-[:checked]:bg-selected has-[:checked]:font-semibold has-[:checked]:text-on-selected has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-55 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus">
      <input
        type="checkbox"
        className="sr-only"
        checked={checked}
        onChange={onChange}
        disabled={disabled}
      />
      {children}
    </label>
  );
}
