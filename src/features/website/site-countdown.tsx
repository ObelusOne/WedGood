"use client";

import { useSyncExternalStore } from "react";
import { localDateOnly, siteCountdownText } from "@/domain/website/countdown";

const noSubscription = () => () => {};

/**
 * Days to go, counted on the visitor's own calendar (the public page carries no time zone). It
 * draws nothing on the server, so the page never shows a count that is a day out, and nothing at
 * all when the date has passed.
 */
export function SiteCountdown({ date, className }: { date: string; className?: string }) {
  const today = useSyncExternalStore(
    noSubscription,
    () => localDateOnly(new Date()),
    () => null,
  );
  const text = siteCountdownText(date, today);
  return text ? <p className={className}>{text}</p> : null;
}
