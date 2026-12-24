import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { publicationState, publicPath, suggestSlug } from "@/domain/website/site";
import { GUEST_THEME_LABELS } from "@/domain/display/theme";
import {
  GuestThemeForm,
  GuestTitleForm,
  PublishForm,
  UnpublishForm,
} from "@/features/website/website-forms";
import { AudienceReviewView, ContentReviewView } from "@/features/website/publication-review";
import { SiteEditor } from "@/features/website/site-editor";
import { SitePhotos } from "@/features/website/site-photos";
import { sitePhotoStorageAvailable } from "@/server/website/photo-storage";
import { SiteWorkspace } from "@/features/website/site-workspace";
import { isSectionId, reviewPublication } from "@/domain/website/review";
import { loadGuestTheme } from "@/server/theme/guest-theme";
import { loadGuestTitle } from "@/server/theme/guest-title";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadEventData } from "@/server/events/queries";
import { loadSite } from "@/server/website/queries";
import { lodgingEnabled } from "@/server/lodging/flag";
import { loadLodgingHotels } from "@/server/lodging/queries";
import { emptyDraft } from "@/domain/website/site";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";

export const metadata: Metadata = { title: "Guest website" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";

const STATE_LABEL = {
  draft: ["Draft", "pending"],
  published: ["Published", "confirmed"],
  "published-with-changes": ["Unpublished changes", "pending"],
  unpublished: ["Unpublished", "neutral"],
} as const;

export default async function WebsitePage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<{ section?: string | string[] }>;
}) {
  const access = await requireWorkspace((await params).w);
  const wanted = (await searchParams).section;
  const initialSection = isSectionId(wanted) ? wanted : "basics";
  const wid = access.wedding.id;
  const base = `/app/${wid}`;

  if (!hasCapability(access, "plan.edit") || !hasCapability(access, "guests.manage")) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title="Guest website" />}>
        <p className="text-body-md">
          The guest website is managed by the workspace owner and partner, and by planners they have
          given both Guests and Plan access. You can ask them to share the link once it is
          published.
        </p>
      </PageTemplate>
    );
  }

  const withLodging = lodgingEnabled();
  const [site, eventData, lodging, guestTheme, guestTitle] = await Promise.all([
    loadSite(wid),
    loadEventData(wid),
    withLodging ? loadLodgingHotels(wid) : Promise.resolve(null),
    loadGuestTheme(wid),
    loadGuestTitle(wid),
  ]);
  const shownHotels = lodging?.hotels.filter((h) => h.showToGuests && !h.archived).length ?? 0;
  // Hotels are copied when publishing; later edits in Lodging need a new publish to appear.
  const hotelsStale =
    lodging !== null &&
    site?.published === true &&
    site.draft.hotels === true &&
    site.publishedAt !== null &&
    lodging.lastChangedAt !== null &&
    lodging.lastChangedAt > site.publishedAt;
  const events = eventData.events.map((e) => ({
    id: e.id,
    name: e.name,
    kind: e.kind,
    localDate: e.localDate,
  }));
  const draft = site?.draft ?? emptyDraft(access.wedding.name);
  const state = site
    ? publicationState({
        published: site.published,
        everPublished: site.slug !== null,
        draftRev: site.draftRev,
        publishedDraftRev: site.publishedDraftRev,
      })
    : "draft";
  // A blank website date is a deliberate choice to hide it, so only a different date is flagged.
  const dateDiffers =
    draft.date !== undefined && access.wedding.date !== null && draft.date !== access.wedding.date;
  const [label, tone] = STATE_LABEL[state];
  const version = site?.version ?? 0;
  const review = reviewPublication(draft, events, {
    hotelsMarked: lodging ? shownHotels : null,
    weddingDate: access.wedding.date,
  });
  const canPublish = hasCapability(access, "site.publish");

  const appearance = canPublish ? (
    <div className="space-y-8">
      <GuestTitleForm workspaceId={wid} title={guestTitle.title} fallback={guestTitle.fallback} />
      <GuestThemeForm workspaceId={wid} theme={guestTheme} />
    </div>
  ) : (
    <p className="text-body-md" data-testid="guest-theme-reserved">
      Guest pages are shown in: <strong>{GUEST_THEME_LABELS[guestTheme]}</strong>, titled{" "}
      <strong>{guestTitle.title ?? guestTitle.fallback}</strong>. Only the owner and partner can
      change this.
    </p>
  );

  return (
    <PageTemplate
      kind="reading"
      header={
        <PageHeader
          title="Guest website"
          detail="Private until you publish. Guests only see what you write here."
          meta={
            <p className="flex flex-wrap items-center gap-3" aria-live="polite">
              <Badge tone={tone}>{label}</Badge>
              {site?.published && site.slug && (
                <Link
                  href={publicPath(site.slug)}
                  className={`${link} inline-flex min-h-11 items-center`}
                >
                  Open public page
                </Link>
              )}
            </p>
          }
        />
      }
    >
      <SiteWorkspace>
        <section aria-labelledby="site-edit" className="space-y-4">
          <h2 id="site-edit" className="font-serif text-headline-sm">
            Write the page
          </h2>
          <SiteEditor
            workspaceId={wid}
            version={version}
            draft={draft}
            events={events}
            lodging={lodging ? { shown: shownHotels } : null}
            previewHref={site ? `${base}/website/preview` : null}
            saved={site !== null}
            dateNotice={dateDiffers ? { href: `${base}/settings/event` } : null}
            initialSection={initialSection}
            appearance={appearance}
            photos={
              <SitePhotos
                workspaceId={wid}
                version={version}
                photos={site?.photos ?? {}}
                saved={site !== null}
                storageReady={sitePhotoStorageAvailable()}
              />
            }
          />
        </section>

        {site ? (
          <>
            <section aria-labelledby="site-publish" className="space-y-5">
              <div className="space-y-1">
                <h2 id="site-publish" className="font-serif text-headline-sm">
                  {site.published ? "Publication" : "Publish"}
                </h2>
                <p className="text-body-md text-ink-muted">
                  Publishing copies the saved draft to the public page. Review who will see what,
                  then what it says.
                </p>
              </div>
              {hotelsStale && (
                <p role="status" className="text-body-md">
                  Hotel details changed in Lodging since you last published. Publish again to update
                  the public page.
                </p>
              )}
              {state === "published-with-changes" && (
                <p className="text-body-md">
                  Your public page still shows the version you last published. Publish again to
                  share your latest saved draft.
                </p>
              )}
              {canPublish ? (
                <PublishForm
                  workspaceId={wid}
                  version={version}
                  suggestedSlug={suggestSlug(draft.title)}
                  currentSlug={site.slug}
                  republish={site.published}
                  audience={<AudienceReviewView review={review.audience} />}
                  content={<ContentReviewView review={review} />}
                />
              ) : (
                <>
                  <AudienceReviewView review={review.audience} />
                  <ContentReviewView review={review} />
                  <p className="text-body-md text-ink-muted" data-testid="publish-reserved">
                    Only the owner and partner can publish the website. Save your draft and ask them
                    to publish it.
                  </p>
                </>
              )}
            </section>

            {site.published && (
              <section aria-labelledby="site-unpublish" className="space-y-3">
                <h2 id="site-unpublish" className="font-serif text-headline-sm">
                  Take the website down
                </h2>
                <UnpublishForm workspaceId={wid} version={version} />
              </section>
            )}
          </>
        ) : (
          <p className="text-body-md text-ink-muted">
            Save your first draft to unlock the preview and publishing.
          </p>
        )}
      </SiteWorkspace>
    </PageTemplate>
  );
}
