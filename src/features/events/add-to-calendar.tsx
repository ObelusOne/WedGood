"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { guestCalendarFile, type GuestCalendarEvent } from "@/domain/calendar/guest";

/**
 * UX-16: "Add to calendar" on the guest's confirmation. The file is built here in the browser from
 * what the page already shows, so there is no extra public endpoint and the link never appears in
 * the file. An event with a start time is a timed entry in its own zone (RF-03C); any other is
 * all-day. Renders nothing when no attended event has a date.
 */
export function AddToCalendar({
  weddingName,
  events,
}: {
  weddingName: string;
  events: readonly GuestCalendarEvent[];
}) {
  const [done, setDone] = useState(false);
  const attended = events.filter((e) => e.attending && e.localDate);
  if (attended.length === 0) return null;
  const timed = attended.filter((e) => e.startTime).length;

  const download = () => {
    const body = guestCalendarFile(weddingName, events, new Date());
    if (!body) return;
    const url = URL.createObjectURL(new Blob([body], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "wedding.ics";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDone(true);
  };

  return (
    <div className="space-y-2">
      <Button variant="primary" onClick={download}>
        Add to calendar
      </Button>
      <p className="text-body-md text-ink-muted" aria-live="polite">
        {done
          ? "Your calendar file is downloading. Open it to add the date."
          : calendarNote(attended.length, timed)}
      </p>
    </div>
  );
}

/** Says what the file holds, so a guest isn't surprised by an all-day entry or a time. */
function calendarNote(count: number, timed: number): string {
  if (timed === count) {
    return count === 1
      ? "Adds the date and start time to your calendar."
      : `Adds ${count} events with their start times to your calendar.`;
  }
  if (timed === 0) {
    return count === 1
      ? "Adds the date as an all-day event. Times are in your invitation."
      : `Adds ${count} dates as all-day events. Times are in your invitation.`;
  }
  return `Adds ${count} events. ${timed} with a start time, the rest as all-day events.`;
}
