import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

/**
 * One filled `primary` per screen (RF-02A, ADR-054); every other action is `outline` or `quiet`.
 * `outline` is neutral (ADR-081): ink text on the surface with the control border, so the deep rose
 * stays reserved for the one main action and for links. A pressed toggle fills with blush.
 */
export type ButtonVariant = "primary" | "outline" | "quiet";
export type ButtonSize = "md" | "sm";

const base =
  "inline-flex items-center justify-center gap-2 rounded-control font-sans text-label-lg font-semibold transition-[color,background-color,border-color,box-shadow,text-decoration-color] duration-150 ease-standard select-none disabled:cursor-not-allowed disabled:opacity-55 aria-disabled:cursor-not-allowed aria-disabled:opacity-55";

// Every height is at least 44px (48px default) for comfortable touch targets.
const sizes: Record<ButtonSize, string> = {
  md: "min-h-12 px-6 py-2",
  sm: "min-h-11 px-4 py-2",
};

const variants: Record<ButtonVariant, string> = {
  // Deep rose with white text; a light rose with a dark label in the dark theme.
  primary:
    "bg-action-primary text-on-action-primary shadow-control enabled:hover:bg-action-primary-hover enabled:active:bg-action-primary-pressed [a&]:hover:bg-action-primary-hover [a&]:active:bg-action-primary-pressed",
  // Neutral for every other action (ADR-081). A toggle (aria-pressed) fills with blush while on.
  outline:
    "border border-border-control bg-surface text-ink shadow-control enabled:hover:bg-surface-sunken [a&]:hover:bg-surface-sunken enabled:active:bg-surface-muted [a&]:active:bg-surface-muted aria-pressed:border-action-primary aria-pressed:bg-selected aria-pressed:text-on-selected enabled:aria-pressed:hover:bg-selected-hover",
  // A link-like action: rose ink with a soft underline that firms under the pointer.
  quiet: "px-2 text-action-emphasis underline underline-offset-4",
};

/**
 * A round 44px icon button (search, quick add, scrolling and zoom arrows). The icon names it, so a
 * soft edge is enough; it lifts a step under the pointer (ADR-081). Give it an accessible name.
 */
export const iconButtonClasses =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-border-hairline bg-surface text-ink shadow-control transition-[background-color,border-color] duration-150 ease-standard hover:border-border-hover hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-surface";

export function buttonClasses({
  variant = "primary",
  size = "md",
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string | undefined;
} = {}): string {
  return cn(base, sizes[size], variants[variant], className);
}

type StyleProps = { variant?: ButtonVariant; size?: ButtonSize };

export function Button({
  variant,
  size,
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & StyleProps) {
  return (
    <button
      type={type}
      className={buttonClasses({
        ...(variant && { variant }),
        ...(size && { size }),
        className,
      })}
      {...props}
    />
  );
}

export function ButtonLink({
  variant,
  size,
  className,
  ...props
}: ComponentProps<typeof Link> & StyleProps) {
  return (
    <Link
      className={buttonClasses({
        ...(variant && { variant }),
        ...(size && { size }),
        className,
      })}
      {...props}
    />
  );
}
