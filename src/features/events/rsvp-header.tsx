import { Ornament } from "@/components/ui/ornament";
import { clockLabel, placeLine, type GuestPlace } from "@/domain/events/guest-event";
import { formatEventDate, formatEventDateShort } from "@/domain/events/event";
import { cn } from "@/lib/cn";

export type HeaderEvent = {
  key: string;
  name: string;
  localDate: string | null;
  startTime: string | null;
  place: GuestPlace | null;
};

/**
 * The top of every RSVP page (RF-03A): the couple's names as the title, in the serif, then who is
 * welcome and each event with its day, time and place. Once the guest is past the first step it
 * shrinks to a slim bar so the questions get the screen. The title is always the page's one `h1`.
 */
export function RsvpHeader({
  title,
  welcome,
  events,
  compact,
}: {
  title: string;
  welcome: string | null;
  events: readonly HeaderEvent[];
  compact: boolean;
}) {
  if (compact) {
    const names = events.map((e) => e.name).join(" · ");
    return (
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-border-hairline pb-3">
        <h1 className="font-serif text-headline-sm text-ink">{title}</h1>
        {names && <p className="text-body-sm text-ink-muted">{names}</p>}
      </header>
    );
  }
  return (
    <header className="space-y-4 text-center sm:text-left">
      <div className="space-y-2">
        <Ornament className="mx-auto sm:mx-0" />
        <h1 className="font-serif text-headline-mobile break-words md:text-headline-lg">{title}</h1>
        {welcome && <p className="text-body-lg text-ink">{welcome}</p>}
      </div>
      <ul className={cn("space-y-3", events.length === 0 && "hidden")}>
        {events.map((e) => {
          const date =
            events.length > 1 ? formatEventDateShort(e.localDate) : formatEventDate(e.localDate);
          const time = clockLabel(e.startTime);
          const place = placeLine(e.place);
          const when = [date, time].filter(Boolean).join(" at ");
          return (
            <li key={e.key} className="space-y-0.5">
              <p className="text-label-lg font-semibold text-ink">{e.name}</p>
              {when && <p className="text-body-md text-ink-muted">{when}</p>}
              {place && <p className="text-body-md text-ink-muted">{place}</p>}
            </li>
          );
        })}
      </ul>
    </header>
  );
}
