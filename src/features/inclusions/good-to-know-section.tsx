import { FileText } from "lucide-react";
import { Card } from "@/components/ui/card";
import { TrayButton } from "@/components/ui/tray";
import type { GoodToKnowItem } from "@/domain/inclusions/good-to-know";
import { GoodToKnowForm } from "./inclusion-forms";

/**
 * Where something saved from a file came from: the file's name (only for members who may open
 * documents; "From a file" otherwise) and, tucked away like a website's, the file's words.
 */
export function FileSourceNote({
  title,
  evidence,
}: {
  title: string | null;
  evidence: string | null;
}) {
  const label = title ? `From ${title}` : "From a file";
  if (!evidence) return <span className="text-body-sm text-ink-muted wrap-anywhere">{label}</span>;
  return (
    <details className="group min-w-0 open:basis-full">
      <summary className="-my-2 inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-body-sm text-ink-muted underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden">
        <FileText aria-hidden="true" className="size-4 shrink-0" />
        <span className="wrap-anywhere">{label}</span>
      </summary>
      <blockquote className="mt-1 border-l-2 border-border-hairline pl-3 text-body-sm text-ink-muted">
        “{evidence}”
      </blockquote>
    </details>
  );
}

/**
 * Good to know on a record's What's included tab (ADR-082 amendment): the rules and limits that
 * aren't about who provides a need, each with where it came from. Members who manage vendors add,
 * change and remove lines; everyone else reads them.
 */
export function GoodToKnowSection({
  workspaceId,
  candidateId,
  name,
  items,
  canManage,
}: {
  workspaceId: string;
  candidateId: string;
  name: string;
  items: readonly GoodToKnowItem[];
  canManage: boolean;
}) {
  return (
    <Card
      as="section"
      aria-labelledby="good-to-know-heading"
      className="min-w-0 space-y-3"
      data-testid="good-to-know"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56 space-y-1">
          <h2 id="good-to-know-heading" className="text-title">
            Good to know
          </h2>
          <p className="text-body-md text-ink-muted">
            {items.length > 0
              ? "Rules and limits to plan around."
              : canManage
                ? "Rules and limits to plan around, such as a curfew or no confetti. Nothing noted yet."
                : "Nothing noted yet."}
          </p>
        </div>
        {canManage && (
          <TrayButton
            label="Add"
            ariaLabel={`Add something good to know about ${name}`}
            title={`Good to know about ${name}`}
            variant="outline"
            size="sm"
          >
            <GoodToKnowForm workspaceId={workspaceId} candidateId={candidateId} />
          </TrayButton>
        )}
      </div>
      {items.length > 0 && (
        <ul className="divide-y divide-border-hairline">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2"
              data-testid="good-to-know-item"
            >
              <div className="min-w-0 flex-1 basis-56 space-y-0.5">
                <p className="text-body-md wrap-anywhere">{item.body}</p>
                {item.source === "file" && (
                  <FileSourceNote title={item.fileTitle} evidence={item.evidence} />
                )}
              </div>
              {canManage && (
                <TrayButton
                  label="Edit"
                  ariaLabel={`Edit “${item.body}”`}
                  title={`Good to know about ${name}`}
                  triggerStyle="link"
                  className="-my-2"
                >
                  <GoodToKnowForm
                    workspaceId={workspaceId}
                    candidateId={candidateId}
                    item={{ id: item.id, body: item.body, version: item.version }}
                  />
                </TrayButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
