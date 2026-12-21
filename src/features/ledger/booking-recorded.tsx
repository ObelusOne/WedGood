"use client";

import { useEffect } from "react";
import { useCelebrate } from "@/components/celebration/celebration-provider";
import { CELEBRATE_COOKIE, isBookingCelebration } from "@/domain/celebrations/celebrations";

/**
 * Celebrates a booking that was just recorded (RF-05D). The server action leaves a short-lived
 * cookie naming the booking right before it redirects here; this reads it once and removes it, so
 * opening the booking later, or in another tab, never replays it. Renders nothing.
 */
export function BookingRecorded({ commitmentId }: { commitmentId: string }) {
  const celebrate = useCelebrate();
  useEffect(() => {
    const entry = document.cookie
      .split("; ")
      .find((part) => part.startsWith(`${CELEBRATE_COOKIE}=`));
    const value = entry ? decodeURIComponent(entry.slice(CELEBRATE_COOKIE.length + 1)) : null;
    if (!isBookingCelebration(value, commitmentId)) return;
    document.cookie = `${CELEBRATE_COOKIE}=; path=/; max-age=0; samesite=lax`;
    celebrate("booking-recorded", `booking-recorded:${commitmentId}`);
  }, [celebrate, commitmentId]);
  return null;
}
