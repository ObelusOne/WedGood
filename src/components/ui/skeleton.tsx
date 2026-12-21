import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A quiet placeholder block (RF-01A). It carries no meaning of its own, so it is hidden from
 * assistive technology; wrap a group in `LoadingRegion` to announce the wait once. The pulse stops
 * for people who ask for reduced motion.
 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("rounded-control bg-surface-muted motion-safe:animate-pulse", className)}
    />
  );
}

/** One polite "Loading" announcement for a group of skeletons. */
export function LoadingRegion({
  label = "Loading",
  className,
  children,
}: {
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label}…</span>
      {children}
    </div>
  );
}
