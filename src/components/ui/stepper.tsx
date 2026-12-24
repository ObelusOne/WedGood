"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";

/**
 * Heading for one step of a short guided flow. The step's name is the heading, with an optional
 * question under it, and focus moves to the heading when it mounts or `focusKey` changes, as long
 * as `focusKey` is above 0. Start the key at 0 so a page load never steals focus; bump it on every
 * step change. Steps are named, never numbered: the steps a person sees can change with their
 * answers, so a count could move backwards (RF-03A).
 */
export function StepHeading({
  title,
  prompt,
  focusKey,
  size = "md",
  compactPrompt = false,
  className,
}: {
  title: string;
  prompt?: string | undefined;
  focusKey: number;
  /** "lg" for the one moment that closes a flow, such as a confirmation. */
  size?: "md" | "lg";
  /** A working screen's step: the question in body size, so the page keeps to few type sizes. */
  compactPrompt?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusKey > 0) ref.current?.focus();
  }, [focusKey]);

  return (
    <div className={cn("space-y-1", className)}>
      <h2
        ref={ref}
        tabIndex={-1}
        className={cn(
          "font-serif text-ink",
          size === "lg" ? "text-headline-mobile md:text-headline-lg" : "text-headline-sm",
        )}
      >
        {title}
      </h2>
      {prompt && (
        <p className={cn("text-ink-muted", compactPrompt ? "text-body-md" : "text-body-lg")}>
          {prompt}
        </p>
      )}
    </div>
  );
}
