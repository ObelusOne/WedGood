"use client";

import { Pin } from "lucide-react";
import { RichNoteField } from "@/components/ui/rich-note-field";
import { useActionState, useState, useTransition, type ReactNode } from "react";
import { ActionMenu, type ActionCommand } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { MAX_COMMENT_LENGTH, type CommentKind } from "@/domain/comments/comment";
import {
  addComment,
  deleteComment,
  editComment,
  setCommentPinned,
  type CommentActionState,
} from "@/server/comments/actions";

const idle: CommentActionState = { status: "idle" };

function Feedback({ state }: { state: CommentActionState }) {
  return (
    <div aria-live="polite" className="min-h-6">
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
      {state.status === "ok" && (
        <p className="text-body-md text-action-secondary">{state.message}</p>
      )}
    </div>
  );
}

function Hidden({ values }: { values: Record<string, string | number> }) {
  return Object.entries(values).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
}

export function AddCommentForm({
  workspaceId,
  kind,
  subjectId,
  noun = "comment",
}: {
  workspaceId: string;
  kind: CommentKind;
  subjectId: string;
  /** What one entry is called here: "comment", or "note" where the thread holds dated notes. */
  noun?: "comment" | "note";
}) {
  const [base] = useState(() => crypto.randomUUID());
  const [attempt, setAttempt] = useState(0);
  const [state, formAction, pending] = useActionState(
    async (prev: CommentActionState, form: FormData) => {
      const next = await addComment(prev, form);
      // A new key only after a finished attempt; a double submit reuses the same key.
      setAttempt((n) => n + 1);
      return next;
    },
    idle,
  );
  const posted = state.status === "ok";
  return (
    <form
      action={formAction}
      className="space-y-3"
      noValidate
      // Remount after success so the box clears; after an error the typed text is echoed back.
      key={posted ? `ok-${attempt}` : "form"}
    >
      <Hidden values={{ workspaceId, kind, subjectId, idempotencyKey: `${base}-${attempt}` }} />
      <RichNoteField
        label={`Add a ${noun}`}
        name="body"
        required
        maxLength={MAX_COMMENT_LENGTH}
        defaultValue={state.status === "error" ? state.body : ""}
        hint={`Everyone in this workspace can read ${noun}s.`}
      />
      <Button type="submit" disabled={pending}>
        {pending ? "Posting…" : `Post ${noun}`}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function CommentActions({
  header,
  children,
  workspaceId,
  commentId,
  version,
  body,
  pinned,
  noun = "comment",
  canEdit,
  canDelete,
}: {
  /** The author and date line; the menu sits at its right. */
  header: ReactNode;
  /** The note's text, shown under the header. */
  children: ReactNode;
  workspaceId: string;
  commentId: string;
  version: number;
  body: string;
  pinned: boolean;
  noun?: "comment" | "note";
  canEdit: boolean;
  canDelete: boolean;
}) {
  const [mode, setMode] = useState<"idle" | "edit" | "confirm">("idle");
  const [editState, editAction, editing] = useActionState(
    async (prev: CommentActionState, form: FormData) => {
      const next = await editComment(prev, form);
      if (next.status === "ok") setMode("idle");
      return next;
    },
    idle,
  );
  const [delState, delAction, deleting] = useActionState(deleteComment, idle);
  const [pinState, pinAction] = useActionState(setCommentPinned, idle);
  const [, startPin] = useTransition();

  const edit: ActionCommand[] = canEdit
    ? [{ key: "edit", label: `Edit ${noun}`, onSelect: () => setMode("edit") }]
    : [];
  const pin: ActionCommand = {
    key: "pin",
    label: pinned ? `Unpin ${noun}` : `Pin ${noun}`,
    onSelect: () => {
      const form = new FormData();
      form.set("workspaceId", workspaceId);
      form.set("commentId", commentId);
      form.set("pinned", String(!pinned));
      startPin(() => pinAction(form));
    },
  };
  const remove: ActionCommand[] = canDelete
    ? [
        {
          key: "delete",
          label: `Delete ${noun}`,
          tone: "danger",
          onSelect: () => setMode("confirm"),
        },
      ]
    : [];

  // The author and date line, with the menu at its right.
  const top = (
    <div className="flex items-start justify-between gap-2">
      {header}
      {mode === "idle" && (
        <div className="-mt-3 -mr-3 flex shrink-0 items-center gap-1">
          {pinned && (
            <span className="inline-flex items-center gap-1 text-label-lg text-ink-muted">
              <Pin aria-hidden="true" className="size-3.5 text-accent-gold" /> Pinned
            </span>
          )}
          <ActionMenu name={`this ${noun}`} groups={[[...edit, pin], remove]} />
        </div>
      )}
    </div>
  );

  if (mode === "edit") {
    return (
      <>
        {top}
        <form action={editAction} className="space-y-3" noValidate>
          <Hidden values={{ workspaceId, commentId, version }} />
          <RichNoteField
            label={`Edit your ${noun}`}
            name="body"
            required
            maxLength={MAX_COMMENT_LENGTH}
            defaultValue={editState.status === "error" ? editState.body : body}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={editing}>
              {editing ? "Saving…" : "Save"}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setMode("idle")}>
              Cancel
            </Button>
          </div>
          <Feedback state={editState} />
        </form>
      </>
    );
  }
  return (
    <>
      {top}
      {children}
      {mode === "confirm" ? (
        <form action={delAction} className="space-y-2">
          <Hidden values={{ workspaceId, commentId }} />
          <p className="text-body-md">Delete this {noun}? This can&apos;t be undone.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={deleting}>
              {deleting ? "Deleting…" : "Yes, delete"}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setMode("idle")}>
              Keep
            </Button>
          </div>
          <Feedback state={delState} />
        </form>
      ) : (
        pinState.status === "error" && (
          <p role="alert" className="text-body-md text-danger">
            {pinState.message}
          </p>
        )
      )}
    </>
  );
}
