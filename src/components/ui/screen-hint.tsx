"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { SCREEN_COOKIE, SCREEN_MIN_WIDTH, type Screen } from "@/domain/display/view";

/**
 * Tells the server which screen this browser has, for a page whose usual view depends on it
 * (RF-07A: a table on a laptop, a list on a phone). It renders nothing.
 *
 * The server draws for a guess (the saved hint, else the user agent). When the browser's width says
 * otherwise, this stores the right hint in a cookie and refreshes once, so the page redraws in
 * place with no change to the address. The hint is kept for the next visit, so the guess is only
 * ever wrong the first time, and it follows a window resized across the breakpoint. Mount it only
 * while nobody has chosen a view; a chosen view never needs it.
 */
export function ScreenHint({ drawn }: { drawn: Screen }) {
  const router = useRouter();
  useEffect(() => {
    const query = window.matchMedia(`(min-width: ${SCREEN_MIN_WIDTH}px)`);
    const sync = () => {
      const now: Screen = query.matches ? "wide" : "narrow";
      document.cookie = `${SCREEN_COOKIE}=${now}; path=/; max-age=31536000; samesite=lax`;
      if (now !== drawn) router.refresh();
    };
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, [drawn, router]);
  return null;
}
