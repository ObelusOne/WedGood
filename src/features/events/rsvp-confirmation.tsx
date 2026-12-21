import type { ReactNode } from "react";
import { StepHeading } from "@/components/ui/stepper";
import { formatEventDate } from "@/domain/events/event";
import {
  clockLabel,
  mapsUrl,
  placeLine,
  type ConfirmationTone,
  type GuestPlace,
} from "@/domain/events/guest-event";
import { buttonClasses } from "@/components/ui/button";

export type ConfirmedEvent = {
  key: string;
  name: string;
  localDate: string | null;
  startTime: string | null;
  place: GuestPlace | null;
};

const HEADINGS: Record<ConfirmationTone, string> = {
  coming: "We can't wait to see you",
  declined: "Thank you for letting us know",
  thanks: "Thank you",
};

/**
 * The moment after Send (RF-03C): a warm line that fits the guest's answer, then for each event they
 * are attending the day, time and place with a way to find it. What was saved, how to change it and
 * the calendar file follow as `children`. Nothing here repeats a token: the Maps link carries the
 * place's own name and address only.
 */
export function RsvpConfirmation({
  tone,
  focusKey,
  attended,
  missed,
  siteHref,
  children,
}: {
  tone: ConfirmationTone;
  focusKey: number;
  attended: readonly ConfirmedEvent[];
  /** Events the guest answered "not attending" while coming to others. */
  missed: readonly string[];
  /** The published guest website, when there is one. */
  siteHref: string | null;
  children: ReactNode;
}) {
  return (
    <section className="space-y-6">
      <div className="space-y-2">
        <StepHeading title={HEADINGS[tone]} focusKey={focusKey} size="lg" />
        <p className="text-body-lg text-ink">
          {tone === "declined"
            ? "We're sorry you can't be there, and we'll be thinking of you. Your reply is saved."
            : "Your reply is saved."}
        </p>
        {tone === "coming" && missed.length > 0 && (
          <p className="text-body-md text-ink-muted">
            We&apos;ll miss you at {missed.join(" and ")}.
          </p>
        )}
      </div>
      {attended.length > 0 && (
        <ul className="space-y-3">
          {attended.map((e) => {
            const date = formatEventDate(e.localDate);
            const time = clockLabel(e.startTime);
            const when = [date, time].filter(Boolean).join(" at ");
            const place = placeLine(e.place);
            const maps = mapsUrl(e.place);
            return (
              <li
                key={e.key}
                className="space-y-1 rounded-card border border-border-hairline bg-surface p-4"
              >
                <p className="font-serif text-headline-sm text-ink">{e.name}</p>
                {when && <p className="text-body-md">{when}</p>}
                {place && <p className="text-body-md text-ink-muted">{place}</p>}
                {maps && (
                  <a
                    href={maps}
                    target="_blank"
                    rel="noreferrer"
                    className={buttonClasses({ variant: "quiet", size: "sm", className: "-ml-2" })}
                  >
                    Open in Maps
                    <span className="sr-only"> for {e.name} (opens in a new tab)</span>
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {children}
      {siteHref && (
        <p className="text-body-md">
          <a
            href={siteHref}
            className="font-semibold text-action-emphasis underline underline-offset-4"
          >
            See our wedding website
          </a>{" "}
          for the story, travel and more.
        </p>
      )}
    </section>
  );
}
