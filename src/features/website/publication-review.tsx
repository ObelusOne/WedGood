import { Badge } from "@/components/ui/badge";
import {
  SITE_SECTIONS,
  sectionLabel,
  type AudienceReview,
  type ContentLine,
  type PublicationReview,
} from "@/domain/website/review";
import { EditSectionButton } from "./site-workspace";

const groupTitle = "text-label-lg font-semibold";

function EventRows({ rows }: { rows: { name: string; details: string }[] }) {
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.name} className="min-w-0">
          <span className="font-semibold break-words">{r.name}</span>
          <span className="block text-body-sm text-ink-muted break-words">{r.details}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Step one of publishing: who will be able to read each part. Only events can be limited to invited
 * guests; everything else written in the editor is public once published.
 */
export function AudienceReviewView({ review }: { review: AudienceReview }) {
  const a = review;
  return (
    <div className="space-y-4" data-testid="audience-review">
      <div className="space-y-2">
        <p className="flex flex-wrap items-center gap-2">
          <Badge tone="info">Public</Badge>
          <span className={groupTitle}>Anyone with the web address</span>
        </p>
        <p className="text-body-md">
          Everything written in Basics, Travel, Story, FAQs and Registry.{" "}
          {a.dateShown ? "The date is shown." : "The date is hidden on purpose."}
          {a.registryLinks > 0 &&
            ` ${a.registryLinks} registry ${a.registryLinks === 1 ? "link" : "links"} open in a new tab.`}
          {a.hotels === "shown" && " The hotels you marked for guests."}
        </p>
        {a.everyone.length > 0 ? (
          <EventRows rows={a.everyone} />
        ) : (
          <p className="text-body-md text-ink-muted">No event is shown to everyone.</p>
        )}
      </div>

      <div className="space-y-2">
        <p className="flex flex-wrap items-center gap-2">
          <Badge tone="pending">Invited guests only</Badge>
          <span className={groupTitle}>Shown with an invitation link</span>
        </p>
        {a.invitedOnly.length > 0 ? (
          <>
            <p className="text-body-md">
              A guest sees one of these only through an invitation link for that event. It never
              appears on the public page.
            </p>
            <EventRows rows={a.invitedOnly} />
          </>
        ) : (
          <p className="text-body-md text-ink-muted">No event is limited to invited guests.</p>
        )}
      </div>

      {a.hidden.length > 0 && (
        <div className="space-y-2">
          <p className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral">Not on the website</Badge>
          </p>
          <p className="text-body-md break-words">{a.hidden.join(", ")}</p>
        </div>
      )}
      <EditSectionButton section="events">Change who sees events</EditSectionButton>
    </div>
  );
}

function ContentGroup({
  section,
  lines,
}: {
  section: ContentLine["section"];
  lines: ContentLine[];
}) {
  return (
    <div className="space-y-1 border-t border-border-hairline pt-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <p className={groupTitle}>{sectionLabel(section)}</p>
        <EditSectionButton section={section}>Edit</EditSectionButton>
      </div>
      <dl className="space-y-1.5">
        {lines.map((l) => (
          <div key={l.label} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-x-3">
            <dt className="text-body-md text-ink-muted">{l.label}</dt>
            <dd className={l.filled ? "text-body-md break-words" : "text-body-md text-ink-muted"}>
              {l.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Step two: what the page will say, section by section, and what will not appear at all. */
export function ContentReviewView({ review }: { review: PublicationReview }) {
  const sections = SITE_SECTIONS.map((s) => s.id).filter((id) =>
    review.content.some((l) => l.section === id),
  );
  return (
    <div className="space-y-4" data-testid="content-review">
      <div className="space-y-3">
        {sections.map((id) => (
          <ContentGroup
            key={id}
            section={id}
            lines={review.content.filter((l) => l.section === id)}
          />
        ))}
      </div>
      {review.checks.length > 0 && (
        <div className="space-y-1" data-testid="review-checks">
          <p className={groupTitle}>
            Worth a second look ({review.checks.length}). Publishing is still allowed.
          </p>
          <ul className="space-y-1">
            {review.checks.map((c) => (
              <li key={c.message} className="flex flex-wrap items-center gap-x-3 text-body-md">
                <span className="min-w-0 break-words">{c.message}</span>
                <EditSectionButton section={c.section}>Change</EditSectionButton>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
