import { plainNote } from "@/domain/notes/rich-notes";
import { planBack, withBack } from "@/domain/tasks/return-path";

/** Comment rules shared by the form, the server action and (re-checked) the database. */

export const COMMENT_KINDS = ["candidate", "comparison", "design_board"] as const;
export type CommentKind = (typeof COMMENT_KINDS)[number];
export const MAX_COMMENT_LENGTH = 2000;

export function isCommentKind(value: unknown): value is CommentKind {
  return typeof value === "string" && (COMMENT_KINDS as readonly string[]).includes(value);
}

export const KIND_LABELS: Record<CommentKind, string> = {
  candidate: "Venue or vendor",
  comparison: "Comparison",
  design_board: "Mood board",
};

export type ParsedComment = { ok: true; body: string } | { ok: false; error: string };

/** Trims, rejects empty and over-long text. The renderer supports the shared restricted note format. */
export function parseCommentBody(raw: string): ParsedComment {
  const body = raw.replace(/\r\n?/g, "\n").trim();
  if (!plainNote(body)) return { ok: false, error: "Write a comment first." };
  if ([...body].length > MAX_COMMENT_LENGTH) {
    return { ok: false, error: `Keep comments under ${MAX_COMMENT_LENGTH} characters.` };
  }
  return { ok: true, body };
}

/** In-app route for a comment subject; always under the caller's own workspace path. */
export function subjectPath(workspaceId: string, kind: CommentKind, subjectId: string): string {
  const base = `/app/${workspaceId}`;
  switch (kind) {
    case "candidate":
      return `${base}/discover/${subjectId}`;
    case "comparison":
      return `${base}/discover/compare/${subjectId}`;
    case "design_board":
      return `${base}/design/${subjectId}`;
  }
}

/**
 * The link from a comment on Shared with you to the thread it belongs to (RD-07C): the record's
 * own comments, and `back` so the way up returns to that comment instead of the record's usual
 * parent. A venue or vendor keeps its comments on the Notes section.
 */
export function commentHref(
  workspaceId: string,
  kind: CommentKind,
  subjectId: string,
  commentId: string,
): string {
  const path = subjectPath(workspaceId, kind, subjectId);
  const section = kind === "candidate" ? "?tab=comments" : "";
  return withBack(
    `${path}${section}#comments-heading`,
    planBack("shared", "", `comment-${commentId}`),
  );
}

/** The DOM id of a comment's row on Shared with you. */
export const commentRowId = (commentId: string) => `comment-${commentId}`;

/** Whether `actor` may delete: authors always, owner and partner as moderators. */
export function canDeleteComment(
  role: "owner" | "partner" | "editor" | "viewer",
  isMine: boolean,
): boolean {
  return isMine || role === "owner" || role === "partner";
}
