import { RichNoteContent } from "@/components/ui/rich-note-content";
import { ButtonLink, buttonClasses } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Ornament } from "@/components/ui/ornament";
import { formatDateOnly, isDateOnly } from "@/domain/dates/date-only";
import { formatEventDate } from "@/domain/events/event";
import { mapsUrl } from "@/domain/events/guest-event";
import { formatMinor } from "@/domain/money/money";
import { sectionAnchor, siteMenu, type SiteMenuId } from "@/domain/website/sections";
import {
  photoAspect,
  photoAttributes,
  type PhotoSource,
  type PublicPhoto,
} from "@/domain/website/photo";
import type { PublicSite } from "@/domain/website/site";
import { cn } from "@/lib/cn";
import { SITE_LOOK, type SiteLook } from "./site-look";
import { SiteCountdown } from "./site-countdown";

/** A date-only value as "June 11, 2027"; anything malformed is shown as given. */
const day = (iso: string) => (isDateOnly(iso) ? formatDateOnly(iso) : iso);

function Prose({ children }: { children: string }) {
  // Plain text only: React escapes it, newlines are kept visually.
  return <p className="whitespace-pre-line text-body-lg break-words">{children}</p>;
}

/** An outside link as a button. The name says where it goes and that it opens a new tab. */
function ExternalButton({
  href,
  children,
  hidden,
}: {
  href: string;
  children: string;
  hidden?: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className={buttonClasses({ variant: "outline", size: "sm", className: "max-w-full" })}
    >
      <span className="min-w-0 break-words">{children}</span>
      <span className="sr-only">{hidden ? ` ${hidden}` : ""} (opens in a new tab)</span>
    </a>
  );
}

/**
 * A couple's photo (RF-04B). It reserves its real shape before it loads, so the page does not jump,
 * and says what it shows in the couple's own words. The cover is the page's largest picture, so it
 * loads first; the story photo waits until it is near the screen.
 */
function SitePhoto({
  photo,
  source,
  look,
  kind,
}: {
  photo: PublicPhoto;
  source: PhotoSource;
  look: SiteLook;
  kind: "cover" | "story";
}) {
  const sizes =
    kind === "cover" ? "(min-width: 800px) 768px, 100vw" : "(min-width: 800px) 640px, 100vw";
  const img = photoAttributes(source, photo, sizes);
  const [min, max] = kind === "cover" ? [1.25, 2.1] : [0.8, 1.8];
  const aspect = Math.min(Math.max(photoAspect(photo), min), max);
  return (
    <figure className={cn("overflow-hidden", look.frame)} data-testid={`site-photo-${kind}`}>
      {/* A plain img: the files are already sized, and the route sets their caching. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        {...img}
        alt={photo.alt}
        loading={kind === "cover" ? "eager" : "lazy"}
        fetchPriority={kind === "cover" ? "high" : "auto"}
        decoding="async"
        style={{ aspectRatio: aspect }}
        className={cn("block h-auto w-full object-cover object-[50%_35%]", look.picture)}
      />
    </figure>
  );
}

export type SiteViewProps = {
  site: PublicSite;
  /** Shown as a banner above the page; never part of the public output. */
  banner?: string;
  /** Present only on the invitation route: where the guest answers. */
  rsvpHref?: string;
  /** The menu follows the reader down the page. Off in the in-app preview, which has its own bar. */
  stickyMenu?: boolean;
  /** Where this page's photos are served from. Without it the page shows no photos. */
  photoSource?: PhotoSource;
};

/** The one renderer for the draft preview, the public page and the invitation page. */
export function SiteView({
  site,
  banner,
  rsvpHref,
  stickyMenu = true,
  photoSource,
}: SiteViewProps) {
  const look = SITE_LOOK[site.template];
  const date = site.date ? formatEventDate(site.date) : null;
  const menu = siteMenu(site);
  const heading = (id: SiteMenuId, text: string) => (
    <h2 id={sectionAnchor(id)} className={cn("scroll-mt-20", look.heading)}>
      {text}
    </h2>
  );
  const section = (id: SiteMenuId | "rsvp") => ({
    "aria-labelledby": sectionAnchor(id),
    className: "space-y-4 scroll-mt-20",
  });
  return (
    <div>
      {menu.length > 1 && (
        <nav
          aria-label="Sections of this page"
          className={cn(
            "glass border-b border-border-hairline print:hidden",
            stickyMenu && "sticky top-0 z-10",
          )}
        >
          <ul className={cn("mx-auto flex max-w-3xl gap-1 overflow-x-auto px-1", look.menu)}>
            {menu.map((m) => (
              <li key={m.id} className="shrink-0">
                <a
                  href={`#${sectionAnchor(m.id)}`}
                  className="inline-flex min-h-11 items-center rounded-control px-3 text-label-lg font-semibold text-ink hover:bg-selected-subtle"
                >
                  {m.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <div className={cn("mx-auto px-4 py-8 sm:py-12", look.page)}>
        {banner && (
          <p
            role="note"
            className="rounded-control border border-border-control bg-surface-muted p-3 text-body-md"
          >
            {banner}
          </p>
        )}
        <header className={cn("flex flex-col gap-4", look.hero)}>
          {look.ornament && <Ornament />}
          <h1 className={cn("break-words text-ink", look.title)}>{site.title}</h1>
          {site.tagline && (
            <p className="text-body-lg text-ink-muted break-words">{site.tagline}</p>
          )}
          {(date || site.location || site.date) && (
            <div className={cn("flex flex-col gap-1", look.meta)}>
              {(date || site.location) && (
                <p className="text-label-lg font-semibold text-ink break-words">
                  {[date, site.location].filter(Boolean).join(" · ")}
                </p>
              )}
              {site.date && (
                <SiteCountdown date={site.date} className="text-body-md text-action-emphasis" />
              )}
            </div>
          )}
          {site.invitation && (
            <p className="text-body-md text-action-emphasis">
              Welcome, {site.invitation.label}. Here are your details.
            </p>
          )}
          {rsvpHref && (
            <ButtonLink href={rsvpHref} variant="primary">
              Reply to your invitation
            </ButtonLink>
          )}
        </header>

        {site.photos?.cover && photoSource && (
          <SitePhoto photo={site.photos.cover} source={photoSource} look={look} kind="cover" />
        )}

        {site.events.length > 0 && (
          <section {...section("events")}>
            {heading("events", site.events.length === 1 ? "The event" : "The events")}
            <ul className="space-y-4">
              {site.events.map((e, i) => {
                const when = e.localDate ? formatEventDate(e.localDate) : null;
                const dayAndTime = [when, e.when].filter(Boolean).join(" · ");
                const maps = e.where ? mapsUrl({ name: e.where, address: null }) : null;
                return (
                  <li key={`${e.name}-${i}`}>
                    <Card className={cn("space-y-2", look.card)}>
                      {dayAndTime && (
                        <p className="text-label-lg font-semibold text-action-emphasis break-words">
                          {dayAndTime}
                        </p>
                      )}
                      <CardTitle as="h3">{e.name}</CardTitle>
                      {e.where && <p className="text-body-md break-words">{e.where}</p>}
                      {maps && (
                        <ExternalButton href={maps} hidden={`for ${e.name}`}>
                          Open in Maps
                        </ExternalButton>
                      )}
                      {e.notes && <RichNoteContent value={e.notes} className="text-body-md" />}
                      {e.visibility === "invited" && (
                        <p className="text-body-sm text-ink-muted">
                          Shared with invited guests only.
                        </p>
                      )}
                    </Card>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {site.story && (
          <section {...section("story")}>
            {heading("story", "Our story")}
            {site.photos?.story && photoSource && (
              <SitePhoto photo={site.photos.story} source={photoSource} look={look} kind="story" />
            )}
            <Prose>{site.story}</Prose>
          </section>
        )}

        {site.travel && (
          <section {...section("travel")}>
            {heading("travel", "Travel")}
            <Prose>{site.travel}</Prose>
          </section>
        )}

        {site.hotels && site.hotels.length > 0 && (
          <section {...section("stay")}>
            {heading("stay", "Where to stay")}
            <ul className="space-y-4">
              {site.hotels.map((h, i) => (
                <Card as="li" key={`${h.name}-${i}`} className={cn("space-y-3", look.card)}>
                  <CardTitle as="h3">{h.name}</CardTitle>
                  {h.address && <p className="text-body-md break-words">{h.address}</p>}
                  {h.phone && <p className="text-body-md break-words">{h.phone}</p>}
                  {h.note && <RichNoteContent value={h.note} className="text-body-md" />}
                  {h.blocks.map((b, j) => (
                    <div
                      key={`${b.checkIn}-${j}`}
                      className="space-y-2 border-t border-border-hairline pt-3"
                    >
                      <p className="text-label-lg font-semibold break-words">
                        {b.label ? `${b.label}: ` : "Room block: "}
                        {day(b.checkIn)} to {day(b.checkOut)}
                      </p>
                      {b.nightlyRateMinor !== undefined && b.currency && (
                        <p className="text-body-md">
                          Group rate {formatMinor(b.nightlyRateMinor, b.currency)} a night
                        </p>
                      )}
                      {b.bookBy && (
                        <p className="text-body-md">
                          Book by {day(b.bookBy)} to get the group rate.
                        </p>
                      )}
                      {b.bookingCode && (
                        <p className="text-body-md break-words">
                          Booking code: <span className="font-semibold">{b.bookingCode}</span>
                        </p>
                      )}
                      {b.bookingUrl && (
                        <ExternalButton href={b.bookingUrl} hidden={`at ${h.name}`}>
                          Book a room
                        </ExternalButton>
                      )}
                    </div>
                  ))}
                  {h.websiteUrl && (
                    <div>
                      <ExternalButton href={h.websiteUrl} hidden={h.name}>
                        Hotel website
                      </ExternalButton>
                    </div>
                  )}
                </Card>
              ))}
            </ul>
          </section>
        )}

        {site.registry.length > 0 && (
          <section {...section("registry")}>
            {heading("registry", "Registry")}
            <ul className="space-y-3">
              {site.registry.map((r, i) => (
                <Card as="li" key={`${r.url}-${i}`} className={cn("space-y-3", look.card)}>
                  <CardTitle as="h3" className="break-words">
                    {r.label}
                  </CardTitle>
                  <ExternalButton href={r.url} hidden={`: ${r.label}`}>
                    Open registry
                  </ExternalButton>
                </Card>
              ))}
            </ul>
          </section>
        )}

        {site.faq.length > 0 && (
          <section {...section("faq")}>
            {heading("faq", "Questions")}
            <dl className="space-y-4">
              {site.faq.map((f, i) => (
                <div key={`${f.q}-${i}`} className="space-y-1">
                  <dt className="text-label-lg font-semibold break-words">{f.q}</dt>
                  <dd className="whitespace-pre-line text-body-md text-ink-muted break-words">
                    {f.a}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        <section {...section("rsvp")}>
          <h2 id={sectionAnchor("rsvp")} className={cn("scroll-mt-20", look.heading)}>
            Reply
          </h2>
          {rsvpHref ? (
            <div className={cn("space-y-3", look.align)}>
              <p className="text-body-md">Let the couple know whether you can come.</p>
              <ButtonLink href={rsvpHref} variant="outline">
                Reply now
              </ButtonLink>
            </div>
          ) : (
            <p className={cn("text-body-md", look.align)}>
              To reply, use the link or QR code in your invitation. It is made for you, so it opens
              your own reply page.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
