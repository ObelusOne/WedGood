"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

const POLL_MS = 3000;

/**
 * Refreshes the To check list every few seconds while a file on it is being read, so its row turns
 * to "Ready to check" without a reload. Renders nothing; stops once nothing is reading.
 */
export function RefreshWhileReading({ active }: { active: boolean }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => startTransition(() => router.refresh()), POLL_MS);
    return () => window.clearInterval(timer);
  }, [active, router]);
  return null;
}
