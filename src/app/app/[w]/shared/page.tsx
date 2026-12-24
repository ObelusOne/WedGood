import { RichNoteContent } from "@/components/ui/rich-note-content";
import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { KIND_LABELS, commentHref, commentRowId } from "@/domain/comments/comment";
import { ROLE_LABELS, can } from "@/domain/permissions";
import { formatCommentDate } from "@/features/comments/comments-section";
import { requireWorkspace } from "@/server/auth/workspace-guard";
import { loadRecentComments } from "@/server/comments/queries";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { CollectionEmpty } from "@/components/ui/collection-empty";

export const metadata: Metadata = { title: "Shared with you" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";

/**
 * Incoming feedback, under Home (RD-07C): the latest comments first, each one opening the thread it
 * belongs to. The record's way back returns to this comment, so a long list is not lost.
 */
export default async function SharedPage({ params }: { params: Promise<{ w: string }> }) {
  const { w } = await params;
  const access = await requireWorkspace(w);
  const base = `/app/${access.wedding.id}`;
  const { role, grants } = access.membership;
  const recent = await loadRecentComments(access.wedding.id);
  const canChange = can(role, "plan.edit", grants);

  return (
    <PageTemplate
      kind="reading"
      header={
        <PageHeader
          title="Shared with you"
          detail={
            <>
              You&apos;re signed in as <Badge tone="neutral">{ROLE_LABELS[role]}</Badge>.{" "}
              {canChange
                ? "You can view and change the shared plan, and comment anywhere below."
                : "You can look through the shared choices and leave comments. Budgets, guests and documents stay private to the couple."}
            </>
          }
        />
      }
    >
      <section aria-labelledby="recent-heading" className="space-y-3">
        <h2 id="recent-heading" className="font-serif text-headline-sm">
          Recent comments
        </h2>
        {recent.length === 0 ? (
          <CollectionEmpty
            kind="none"
            title="No comments yet"
            help="Open a venue, comparison or mood board to start a conversation."
          />
        ) : (
          <ul className="space-y-3">
            {recent.map((c) => (
              <li key={c.id} id={commentRowId(c.id)} className="scroll-mt-24">
                <Card className="space-y-2">
                  <p className="text-label-lg font-semibold">
                    {c.authorName}
                    <span className="font-normal text-ink-muted">
                      {" · "}
                      <time dateTime={c.createdAt}>{formatCommentDate(c.createdAt)}</time>
                    </span>
                  </p>
                  <RichNoteContent value={c.body} className="line-clamp-4 text-body-md" />
                  <p className="text-body-sm text-ink-muted">
                    {KIND_LABELS[c.kind]}:{" "}
                    <Link
                      href={commentHref(access.wedding.id, c.kind, c.subjectId, c.id)}
                      className={link}
                    >
                      {c.subjectTitle}
                    </Link>
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      <nav aria-labelledby="areas-heading" className="space-y-1">
        <h2 id="areas-heading" className="font-serif text-headline-sm">
          What you can see
        </h2>
        <ul className="text-body-md">
          <li>
            <Link href={`${base}/discover`} className={`${link} inline-flex min-h-11 items-center`}>
              Venues and vendors
            </Link>
          </li>
          <li>
            <Link
              href={`${base}/discover/compare`}
              className={`${link} inline-flex min-h-11 items-center`}
            >
              Comparisons
            </Link>
          </li>
          <li>
            <Link href={`${base}/design`} className={`${link} inline-flex min-h-11 items-center`}>
              Mood boards
            </Link>
          </li>
        </ul>
      </nav>
    </PageTemplate>
  );
}
