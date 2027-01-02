"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormErrorFocus } from "@/components/ui/form-error-focus";
import { SelectField } from "@/components/ui/select-field";
import { formatBytes } from "@/domain/documents/validate";
import { MIME_LABELS } from "@/domain/intake/file-types";
import { movePage } from "@/domain/intake/phone";
import {
  addSharedToCheck,
  discardSharedFiles,
  type ShareActionState,
} from "@/server/share/actions";
import { CombineChoice, PhotoPages } from "./photo-pages";

const idle: ShareActionState = { status: "idle" };

type SharedFile = { name: string; mime: string; bytes: number };

/**
 * The share page's form (ADR-082, INTAKE-9): which wedding, and for two or more photos whether to
 * keep them as one document and in what order. Whose it is waits for the review screen.
 */
export function ShareForm({
  holdId,
  weddings,
  files,
  text,
  skipped,
}: {
  holdId: string;
  weddings: readonly { id: string; name: string }[];
  files: readonly SharedFile[];
  text: { title: string | null; preview: string } | null;
  skipped: readonly { name: string; reason: string }[];
}) {
  const [state, action, pending] = useActionState(addSharedToCheck, idle);
  const images = files.flatMap((f, i) => (f.mime.startsWith("image/") ? [{ ...f, index: i }] : []));
  const others = files.filter((f) => !f.mime.startsWith("image/"));
  // Positions among the images, in the order they'll be kept.
  const [order, setOrder] = useState(() => images.map((_, position) => position));
  const [combine, setCombine] = useState(true);
  const asPages = combine && images.length >= 2;
  const errors = state.status === "error" ? state.fieldErrors : {};

  const only = weddings.length === 1 ? weddings[0] : undefined;
  return (
    <div className="space-y-6">
      <form action={action} className="space-y-5" noValidate>
        <FormErrorFocus />
        <input type="hidden" name="holdId" value={holdId} />
        <input type="hidden" name="photoOrder" value={order.join(",")} />
        {only ? (
          <>
            <input type="hidden" name="workspaceId" value={only.id} />
            <p className="text-body-md">
              For <span className="font-semibold">{only.name}</span>.
            </p>
          </>
        ) : (
          <SelectField
            label="Which wedding?"
            name="workspaceId"
            required
            defaultValue=""
            error={errors.workspaceId}
          >
            <option value="" disabled>
              Choose a wedding
            </option>
            {weddings.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </SelectField>
        )}

        {(others.length > 0 || text) && (
          <ul aria-label="Shared" className="record-list">
            {others.map((f, i) => (
              <li
                key={`${f.name}-${i}`}
                className="flex items-baseline justify-between gap-3 px-3 py-2 text-body-md"
              >
                <span className="min-w-0 wrap-anywhere">{f.name}</span>
                <span className="shrink-0 text-body-sm text-ink-muted">
                  {MIME_LABELS[f.mime] ?? "File"} · {formatBytes(f.bytes)}
                </span>
              </li>
            ))}
            {text && (
              <li className="space-y-1 px-3 py-2 text-body-md">
                <span className="block font-semibold wrap-anywhere">
                  {text.title ?? "Shared text"}
                </span>
                <span className="block text-body-sm whitespace-pre-line text-ink-muted wrap-anywhere">
                  {text.preview}
                </span>
              </li>
            )}
          </ul>
        )}

        {images.length > 0 && (
          <div className="space-y-2">
            <PhotoPages
              items={order.map((position) => {
                const image = images[position] as (typeof images)[number];
                return { id: String(position), name: image.name, size: image.bytes };
              })}
              asPages={asPages}
              onMove={(id, by) =>
                setOrder((current) => movePage(current, current.indexOf(Number(id)), by))
              }
            />
            {images.length >= 2 && <CombineChoice checked={combine} onChange={setCombine} />}
          </div>
        )}

        {skipped.length > 0 && (
          <div className="space-y-1">
            <h2 className="text-title">Not kept</h2>
            <ul className="space-y-1 text-body-md" data-testid="share-skipped">
              {skipped.map((s, i) => (
                <li key={`${s.name}-${i}`}>
                  <span className="font-semibold wrap-anywhere">{s.name}</span>: {s.reason}
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="text-body-sm text-ink-muted">
          Kept privately with the wedding&apos;s documents and listed under To check.
        </p>
        {state.status === "error" && (
          <p role="alert" className="text-body-md text-danger">
            {state.message}
          </p>
        )}
        <Button type="submit" variant="primary" disabled={pending} className="w-full">
          {pending ? "Adding…" : "Add to To check"}
        </Button>
      </form>
      <form action={discardSharedFiles}>
        <input type="hidden" name="holdId" value={holdId} />
        <Button type="submit" variant="outline" className="w-full">
          Don&apos;t add
        </Button>
      </form>
      <p className="text-body-sm text-ink-muted">
        If it isn&apos;t added within an hour, it&apos;s removed.
      </p>
    </div>
  );
}
