"use client";

import { useLinkStatus } from "next/link";
import { cn } from "@/lib/cn";

/**
 * A small dot inside a `<Link>` that appears only if the navigation takes a moment (RF-01A). It is
 * always rendered at a fixed size, so it never shifts the label, and it is hidden from assistive
 * technology: the route's own loading state is what gets announced. Prefetched routes skip it.
 */
export function LinkPending({ className }: { className?: string }) {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden="true"
      data-pending={pending ? "" : undefined}
      className={cn("link-pending", className)}
    />
  );
}
