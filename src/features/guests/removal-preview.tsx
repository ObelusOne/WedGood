"use client";

import { CircleCheck, MinusCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { RemovalEffects } from "@/domain/guests/removal";
import { loadRemovalPreview, type RemovalPreviewData } from "@/server/guests/actions";

/**
 * Before "Remove from [event]" or "Remove from wedding" is confirmed: the seats, meals, counts and
 * finalized plans it changes, per event, then what stays the same (RD-05B). Loaded when the
 * confirmation opens; `fallback` is the general description shown while loading or if the read
 * fails, so the confirmation never claims a detail it could not check.
 */
export function RemovalPreview({
  workspaceId,
  guestId,
  eventId,
  fallback,
}: {
  workspaceId: string;
  guestId: string;
  eventId: string | null;
  fallback: string;
}) {
  const [data, setData] = useState<RemovalPreviewData | null>(null);
  useEffect(() => {
    let live = true;
    loadRemovalPreview(workspaceId, guestId, eventId)
      .then((d) => live && setData(d))
      .catch(
        () => live && setData({ status: "error", message: "Could not load what this changes." }),
      );
    return () => {
      live = false;
    };
  }, [workspaceId, guestId, eventId]);

  if (!data || data.status === "error") {
    return (
      <div className="space-y-2" data-testid="removal-preview">
        <p className="text-body-md">{fallback}</p>
        {data ? (
          <p role="alert" className="text-body-sm text-danger">
            {data.message} The details above are general.
          </p>
        ) : (
          <p role="status" className="text-body-sm text-ink-muted">
            Checking seats and meals…
          </p>
        )}
      </div>
    );
  }

  return (
    <RemovalEffectsList
      effects={data.effects}
      none="They aren’t invited to any event, so no counts, meals or seats change."
    />
  );
}

/** The per-event lines and what stays the same, for one guest's removal or several (ADR-071). */
export function RemovalEffectsList({ effects, none }: { effects: RemovalEffects; none: string }) {
  const { events, unchanged } = effects;
  return (
    <div className="space-y-4" data-testid="removal-preview">
      {events.length === 0 && <p className="text-body-md">{none}</p>}
      {events.map((event, i) => (
        <section key={`${i}-${event.eventName}`} className="space-y-2">
          <h3 className="text-label-lg font-semibold wrap-anywhere">
            What changes at {event.eventName}
          </h3>
          <ul className="space-y-1">
            {event.lines.map((line) => (
              <li key={line} className="flex items-start gap-2 text-body-md">
                <MinusCircle aria-hidden="true" className="mt-1 size-4 shrink-0 text-ink-muted" />
                <span className="min-w-0 break-words">{line}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section className="space-y-2">
        <h3 className="text-label-lg font-semibold">Stays the same</h3>
        <ul className="space-y-1">
          {unchanged.map((line) => (
            <li key={line} className="flex items-start gap-2 text-body-sm text-ink-muted">
              <CircleCheck
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-status-confirmed-fg"
              />
              <span className="min-w-0 break-words">{line}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
