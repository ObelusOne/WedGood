"use client";

import { useEffect, useState } from "react";
import { linkFromPath, linkValue } from "@/domain/tasks/links";
import { createTask, loadQuickTaskOptions, type QuickTaskOptions } from "@/server/plan/actions";
import { TaskForm } from "./task-form";

/**
 * The to-do form behind quick add (ADR-040): adds a to-do without leaving the page. On a venue,
 * vendor or event page the to-do is linked to that record by default; the person can change it.
 */
/** Mounted each time the tray opens: fresh idempotency key, choices loaded for this moment. */
export function QuickTaskForm({
  workspaceId,
  pathname,
}: {
  workspaceId: string;
  pathname: string;
}) {
  const [options, setOptions] = useState<QuickTaskOptions | null>(null);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    let live = true;
    loadQuickTaskOptions(workspaceId).then(
      (result) => live && setOptions(result),
      () =>
        live &&
        setOptions({
          status: "error",
          message: "We couldn't load your venues and events. You can still add the task.",
        }),
    );
    return () => {
      live = false;
    };
  }, [workspaceId]);

  if (options === null) {
    return (
      <p role="status" className="text-body-md text-ink-muted">
        Loading…
      </p>
    );
  }

  const links = options.status === "ok" ? options.links : [];
  const here = linkFromPath(pathname);
  const hereValue = here ? linkValue(here) : "";
  const suggested = links.find((o) => o.value === hereValue);

  return (
    <div className="space-y-4">
      {options.status === "error" && (
        <p role="status" className="text-body-md text-ink-muted">
          {options.message}
        </p>
      )}
      {suggested && (
        <p className="text-body-md text-ink-muted">
          Linked to <span className="font-semibold text-ink">{suggested.label}</span>. Change it
          under &ldquo;Related to&rdquo;.
        </p>
      )}
      <TaskForm
        action={createTask}
        rotateKey
        compact
        autoFocusTitle
        assignees={options.status === "ok" ? options.assignees : []}
        links={links}
        submitLabel="Add to-do"
        pendingLabel="Adding…"
        defaults={{
          title: "",
          notes: "",
          dueDate: "",
          assignee: "",
          link: suggested ? suggested.value : "",
        }}
        hidden={{ workspaceId, idempotencyKey }}
      />
    </div>
  );
}
