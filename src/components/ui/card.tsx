import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

type CardElement = "div" | "section" | "article" | "li";

/**
 * A card groups one decision, form or object you can open: white over ivory, a hairline edge and a
 * resting shadow. `interactive` is for a card that opens or selects something as a whole: it lifts
 * under the pointer (ADR-081). A card that only groups content stays still.
 */
export function Card({
  as: Component = "div",
  interactive = false,
  className,
  ...props
}: HTMLAttributes<HTMLElement> & { as?: CardElement; interactive?: boolean }) {
  return (
    <Component
      className={cn(
        "rounded-card border border-border-hairline bg-surface p-5 shadow-ambient-sm sm:p-6",
        interactive && "card-interactive",
        className,
      )}
      {...props}
    />
  );
}

export function CardTitle({
  children,
  as: Heading = "h2",
  id,
  className,
}: {
  children: ReactNode;
  as?: "h2" | "h3";
  id?: string;
  className?: string;
}) {
  return (
    <Heading id={id} className={cn("text-title text-ink", className)}>
      {children}
    </Heading>
  );
}
