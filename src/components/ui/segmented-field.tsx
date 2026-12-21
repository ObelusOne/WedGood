import { CircleAlert } from "lucide-react";
import { useId } from "react";
import { cn } from "@/lib/cn";

export type SegmentedOption = {
  value: string;
  label: string;
  /** Said to a screen reader after the label, such as "Everyone pays the same". Not shown. */
  description?: string;
};

/**
 * A short choice inside a form, shown as two to four side-by-side segments (RF-02E). It is a
 * native radio group in a `fieldset`, so it submits with the form, arrow keys move the choice and a
 * screen reader hears "<question>, group; <choice>, radio button, 1 of 3". Use it in place of a
 * dropdown for two to four choices; longer lists stay a `SelectField`. It is the form version of
 * `SegmentedControl`, which switches views with links.
 *
 * Give one option the empty value `""` (such as "Not set") when the question is optional, so the
 * choice can be put back. With no `defaultValue` nothing is chosen and nothing is submitted.
 */
export function SegmentedField({
  label,
  name,
  options,
  defaultValue,
  hint,
  error,
  required,
  disabled,
  className,
  onChange,
}: {
  label: string;
  name: string;
  options: readonly SegmentedOption[];
  defaultValue?: string | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  required?: boolean | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  onChange?: ((value: string) => void) | undefined;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <fieldset
      className={cn("min-w-0 space-y-1.5", className)}
      role="radiogroup"
      aria-invalid={error ? true : undefined}
      aria-required={required || undefined}
      aria-describedby={describedBy}
      disabled={disabled}
      data-testid="segmented-field"
    >
      <legend className="block text-label-lg font-semibold text-ink">
        {label}
        {required && <span className="font-normal text-ink-muted"> (required)</span>}
      </legend>
      <div
        className={cn(
          "flex flex-wrap gap-0.5 rounded-control border bg-surface-sunken p-0.5",
          error ? "border-danger" : "border-border-control",
        )}
      >
        {options.map((option, index) => {
          const optionId = `${id}-${index}`;
          return (
            <div key={option.value} className="flex min-w-0 flex-1 basis-20">
              {/* The radio sits inside its label, so the label is what a pointer (or a test) hits. */}
              <label
                htmlFor={optionId}
                className={cn(
                  "flex min-h-11 w-full cursor-pointer items-center justify-center rounded-control px-3 py-2 text-center text-label-lg font-semibold text-ink",
                  "has-checked:bg-selected has-checked:text-on-selected",
                  "hover:bg-selected-subtle has-checked:hover:bg-selected",
                  "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus",
                  "has-disabled:cursor-not-allowed has-disabled:opacity-55",
                )}
              >
                <input
                  id={optionId}
                  type="radio"
                  name={name}
                  value={option.value}
                  defaultChecked={defaultValue === option.value}
                  required={required && index === 0}
                  aria-describedby={option.description ? `${optionId}-note` : undefined}
                  onChange={onChange ? (event) => onChange(event.currentTarget.value) : undefined}
                  className="sr-only"
                />
                {option.label}
              </label>
              {option.description && (
                <span id={`${optionId}-note`} className="sr-only">
                  {option.description}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {hint && (
        <p id={hintId} className="text-body-sm text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="flex items-start gap-1.5 text-body-sm text-danger">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
    </fieldset>
  );
}
