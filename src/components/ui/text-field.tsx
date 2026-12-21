import { CircleAlert } from "lucide-react";
import { useId, type ReactNode, type ComponentProps } from "react";
import { cn } from "@/lib/cn";

type TextFieldProps = Omit<ComponentProps<"input">, "id" | "prefix"> & {
  label: string;
  labelAction?: ReactNode;
  hint?: string | undefined;
  error?: string | undefined;
  /**
   * A unit shown inside the input before the value, such as a currency symbol ("$"). Display only:
   * it is not part of the value that is submitted. Keep it to a few characters.
   */
  prefix?: string | undefined;
  /** A unit shown inside the input after the value, such as "guests" or "%". Display only. */
  suffix?: string | undefined;
};

/** Room for a unit inside the input: its width in characters, plus the padding either side of it. */
const unitPad = (unit: string) => `calc(1rem + ${unit.length}ch + 0.5rem)`;

/** Labelled input with hint and error text wired to aria-describedby. */
export function TextField({
  label,
  labelAction,
  hint,
  error,
  prefix,
  suffix,
  className,
  required,
  style,
  ...props
}: TextFieldProps) {
  const id = useId();
  const prefixId = prefix ? `${id}-prefix` : undefined;
  const suffixId = suffix ? `${id}-suffix` : undefined;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [prefixId, suffixId, hintId, errorId].filter(Boolean).join(" ") || undefined;
  const adornment =
    "pointer-events-none absolute inset-y-0 flex items-center text-body-md text-ink-muted";

  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <label htmlFor={id} className="block text-label-lg font-semibold text-ink">
          {label}
          {required && <span className="font-normal text-ink-muted"> (required)</span>}
        </label>
        {labelAction}
      </div>
      <div className="relative">
        {prefix && (
          <span id={prefixId} className={cn(adornment, "left-4")}>
            {prefix}
          </span>
        )}
        <input
          id={id}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          style={{
            ...(prefix ? { paddingLeft: unitPad(prefix) } : {}),
            ...(suffix ? { paddingRight: unitPad(suffix) } : {}),
            ...style,
          }}
          className={cn(
            "block min-h-12 w-full rounded-control border bg-surface-sunken px-4 py-2 text-body-md text-ink placeholder:text-ink-muted placeholder:italic",
            "focus-visible:border-focus",
            error ? "border-danger" : "border-border-control",
          )}
          {...props}
        />
        {suffix && (
          <span id={suffixId} className={cn(adornment, "right-4")}>
            {suffix}
          </span>
        )}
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
    </div>
  );
}
