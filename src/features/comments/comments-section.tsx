import { cn } from "@/lib/cn";
import { RichNoteContent } from "@/components/ui/rich-note-content";
import { Card } from "@/components/ui/card";
import { canDeleteComment, type CommentKind } from "@/domain/comments/comment";
import type { MembershipRole } from "@/domain/permissions";
import { loadComments } from "@/server/comments/queries";
import { AddCommentForm, CommentActions } from "./comment-forms";

export function formatCommentDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Comment thread for one subject. Every member, viewers included, can read and post. */
export async function CommentsSection({
  workspaceId,
  role,
  kind,
  subjectId,
  title = "Comments",
  noun = "comment",
  empty = "No comments yet. Share a thought with the people planning with you.",
}: {
  workspaceId: string;
  role: MembershipRole;
  kind: CommentKind;
  subjectId: string;
  /** The thread's heading, such as "Notes" where it holds dated notes. */
  title?: string;
  /** What shows before anything is posted. */
  empty?: string;
  /** What one entry is called: "comment", or "note" for a thread of dated notes. */
  noun?: "comment" | "note";
}) {
  const comments = await loadComments(workspaceId, kind, subjectId);
  return (
    <section aria-labelledby="comments-heading" className="space-y-4">
      <h2 id="comments-heading" className="font-serif text-headline-sm">
        {title}
      </h2>
      {comments.length === 0 ? (
        <p className="text-body-md text-ink-muted">{empty}</p>
      ) : (
        <ul className="space-y-3">
          {comments.map((c) => (
            <li key={c.id}>
              <Card
                className={cn("space-y-2", c.pinned && "border-2 border-accent-gold!")}
                data-pinned={c.pinned || undefined}
              >
                <CommentActions
                  header={
                    <p className="text-label-lg font-semibold">
                      {c.authorName}
                      {c.isMine && <span className="font-normal text-ink-muted"> (you)</span>}
                      <span className="font-normal text-ink-muted">
                        {" · "}
                        <time dateTime={c.createdAt}>{formatCommentDate(c.createdAt)}</time>
                        {c.edited && " · edited"}
                      </span>
                    </p>
                  }
                  workspaceId={workspaceId}
                  commentId={c.id}
                  version={c.version}
                  body={c.body}
                  pinned={c.pinned}
                  noun={noun}
                  canEdit={c.isMine}
                  canDelete={canDeleteComment(role, c.isMine)}
                >
                  <RichNoteContent value={c.body} className="text-body-md" />
                </CommentActions>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <AddCommentForm workspaceId={workspaceId} kind={kind} subjectId={subjectId} noun={noun} />
    </section>
  );
}
