import type { ReactNode } from "react";
import { CalendarDays, ChevronRight, MapPin, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Ornament } from "@/components/ui/ornament";
import { heroCountdown } from "@/domain/home/hero";
import { photoAttributes, publicPhotoSource, type PublicPhoto } from "@/domain/website/photo";

export function DashboardHero({
  name,
  partners,
  date,
  location,
  days,
  settings,
  photo,
}: {
  name: string;
  /** "Alex & Sam", when the wedding's name doesn't already say it (RF-05B). */
  partners?: string | null;
  date: string | null;
  location?: string | null;
  days: number | null;
  settings?: { href: string; label: string };
  /** The website's published cover photo, with the site's address (RF-04B). */
  photo?: { slug: string; photo: PublicPhoto } | null;
}) {
  const countdown = heroCountdown(days);
  const picture = photo
    ? photoAttributes(
        publicPhotoSource(photo.slug),
        photo.photo,
        "(min-width: 1024px) 720px, 100vw",
      )
    : null;
  return (
    // Not a card (RF-02B): the wedding's name is the page heading. Phones: name and facts, then the
    // countdown and the details link share one row (RD-03A). Wider: the countdown sits to the right,
    // set off by a thin line.
    <header className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-8">
      {picture && (
        // The couple's own photo, a fixed-height band so the page never jumps as it loads. It
        // carries their description; it is not decoration.
        <figure className="col-span-2 mb-3 h-36 overflow-hidden rounded-card border border-border-hairline sm:h-48">
          {/* A plain img: the files are already sized and served by the website's public photo route. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            {...picture}
            alt={picture.alt}
            loading="eager"
            decoding="async"
            className="size-full object-cover object-[50%_35%]"
          />
        </figure>
      )}
      <div className="col-span-2 min-w-0 sm:col-span-1 sm:row-start-1">
        {partners && (
          <p className="text-label-lg font-semibold tracking-wide text-ink-muted wrap-anywhere">
            {partners}
          </p>
        )}
        <h1 className="font-serif text-headline-mobile wrap-anywhere sm:text-headline-lg">
          {name}
        </h1>
        <div className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-1 text-body-sm text-ink-muted">
          <p className="flex min-w-0 items-start gap-1.5">
            <CalendarDays aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {date ?? "Date to be decided"}
          </p>
          {location && (
            <p className="flex min-w-0 items-start gap-1.5 wrap-anywhere">
              <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {location}
            </p>
          )}
        </div>
      </div>
      {settings && (
        <Link
          href={settings.href}
          className="tool-link justify-self-start text-action-emphasis max-sm:col-start-2 max-sm:row-start-2 max-sm:justify-self-end sm:col-start-1 sm:row-start-2"
        >
          {settings.label}
        </Link>
      )}
      <Ornament className="col-span-2 mt-1 h-3 w-28 opacity-80 sm:col-span-1 sm:row-start-3" />
      {countdown.kind === "none" && (
        // No date, no countdown, and no second link: Next up already offers "Add your date".
        <p className="mt-1 max-w-48 text-body-sm text-ink-muted max-sm:col-start-1 max-sm:row-start-2 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:border-l sm:border-border-hairline sm:pl-8">
          Your countdown starts when you add a date.
        </p>
      )}
      {days !== null && (
        <div className="mt-1 min-w-0 shrink-0 justify-self-start rounded-full bg-nav-selected-bg px-3 py-0.5 text-action-emphasis max-sm:col-start-1 max-sm:row-start-2 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:rounded-none sm:border-l sm:border-border-hairline sm:bg-transparent sm:py-1 sm:pr-0 sm:pl-8">
          {days === 0 ? (
            <p className="font-serif text-headline-sm">Wedding day</p>
          ) : (
            <p className="flex items-baseline gap-2 sm:block">
              <span className="font-serif text-headline-sm tabular-nums sm:block sm:text-headline-lg">
                {Math.abs(days)}
              </span>{" "}
              <span className="text-body-sm font-semibold">
                {Math.abs(days) === 1 ? "day" : "days"} {days > 0 ? "to go" : "ago"}
              </span>
            </p>
          )}
        </div>
      )}
    </header>
  );
}

export function DashboardMetrics({
  children,
  stacked = false,
}: {
  children: ReactNode;
  /** One column at every width, for a narrow supporting rail (Home, RD-03A). */
  stacked?: boolean;
}) {
  return (
    <ul
      aria-label="Planning overview"
      className={
        stacked
          ? "record-list grid divide-y"
          : "record-list grid divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0"
      }
    >
      {children}
    </ul>
  );
}

export function DashboardMetric({
  icon: Icon,
  label,
  value,
  note,
  href,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  note?: string | undefined;
  href?: string;
}) {
  const content = (
    <>
      <span className="grid size-8 shrink-0 place-items-center text-action-secondary sm:size-9">
        <Icon aria-hidden="true" className="size-4" strokeWidth={1.7} />
      </span>
      <span className="min-w-0 grow">
        <span className="block text-body-sm font-semibold text-ink-muted">{label}</span>
        <span className="block font-serif text-headline-sm wrap-anywhere tabular-nums">
          {value}
        </span>
        {note && <span className="block text-body-sm text-ink-muted">{note}</span>}
      </span>
    </>
  );
  const layout = "flex h-full items-start gap-3 rounded-control p-3 sm:px-4 sm:py-4";
  return (
    <li className="min-w-0">
      {href ? (
        <Link href={href} className={`${layout} hover:bg-surface-sunken`}>
          {content}
          <ChevronRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-action-emphasis" />
        </Link>
      ) : (
        <div className={layout}>{content}</div>
      )}
    </li>
  );
}
