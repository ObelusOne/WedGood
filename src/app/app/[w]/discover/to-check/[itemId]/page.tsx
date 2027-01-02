import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { ButtonLink } from "@/components/ui/button";
import { formatBytes } from "@/domain/documents/validate";
import { MIME_LABELS } from "@/domain/intake/file-types";
import { INTAKE_STATUS_LABELS } from "@/domain/intake/paste";
import { documentTypeLabel, isDocumentType, type DocumentType } from "@/domain/intake/review";
import { IntakeStatusForm } from "@/features/intake/intake-status-form";
import { ReviewForm, type ReviewSaved } from "@/features/intake/review-form";
import { ReviewLayout } from "@/features/intake/review-layout";
import { SourcePanel } from "@/features/intake/source-panel";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { todayInZone } from "@/domain/dates/date-only";
import { prefillFromReading, type Prefill } from "@/domain/intake/prefill";
import { ReadingPanel, type ReadingPanelState } from "@/features/intake/reading-panel";
import { HowThisWasRead, ReadingFindings } from "@/features/intake/reading-findings";
import { parseAiConfig } from "@/server/ai/config";
import { readingServerState } from "@/server/intake/reading";
import {
  loadIntakeItem,
  loadIntakeQueue,
  loadIntakeRecordOptions,
  loadLatestRun,
  loadReadingEnabled,
  loadReviewRecordState,
  loadSourceParts,
  type IntakeItemRecord,
  type ReadingRun,
} from "@/server/intake/queries";
import { unscannedDownloadsAllowed } from "@/server/supabase/admin";
import { loadWeddingSettings } from "@/server/workspace/queries";

export const metadata: Metadata = { title: "Enter from this file" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const link = "font-semibold text-action-emphasis underline underline-offset-4";
const STATUS_HEADING = "review-status-heading";

/**
 * Whose it is, from the address, else from what was said when the file was added, else the
 * reading's guess.
 */
function recordParamFor(
  requested: string | undefined,
  item: IntakeItemRecord,
  guess: string | null,
): string {
  if (requested === "none" || requested === "new:venue" || requested === "new:vendor")
    return requested;
  if (requested?.startsWith("saved:") && UUID.test(requested.slice(6))) return requested;
  if (item.record.kind === "saved") return `saved:${item.record.id}`;
  if (item.record.kind === "new") return `new:${item.record.recordKind}`;
  return guess ?? "";
}

/** The debug panel: only with AI_DEBUG=on outside a production build (the configuration refuses it there). */
function debugOn(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  try {
    return parseAiConfig().debug;
  } catch {
    return false;
  }
}

function panelState(args: {
  enabled: boolean;
  isOwner: boolean;
  run: ReadingRun | null;
  applied: boolean;
}): ReadingPanelState {
  const { enabled, run } = args;
  if (run?.status === "reading") return { kind: "reading" };
  if (run?.status === "ready") return { kind: "ready", runId: run.id, applied: args.applied };
  if (!enabled) return { kind: "off", isOwner: args.isOwner };
  const server = readingServerState();
  if (!server.ok) return { kind: "not_set_up", message: server.message };
  if (run?.status === "failed")
    return { kind: "failed", message: run.message ?? "Something went wrong." };
  return { kind: "never" };
}

/**
 * The review screen (INTAKE-3, ADR-082): the file's text beside what it is, whose it is and the
 * forms it fills, with one save. Same access as documents to read it (budget.manage); saving also
 * needs vendors.manage, because it writes venue and vendor details.
 */
export default async function ReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string; itemId: string }>;
  searchParams: Promise<{ type?: string; record?: string; reading?: string; from?: string }>;
}) {
  const { w, itemId } = await params;
  const access = await requireWorkspace(w);
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  if (!hasCapability(access, "budget.manage")) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title="Enter from this file" />}>
        <p className="text-body-md">
          Files and messages to check are private, like Documents: only the owner, a partner or an
          editor trusted with the budget can see them.
        </p>
      </PageTemplate>
    );
  }
  if (!UUID.test(itemId)) notFound();
  const item = await loadIntakeItem(wid, itemId);
  if (!item || item.document.archived) notFound();
  const query = await searchParams;
  const [parts, settings, records, run, enabled, queue] = await Promise.all([
    loadSourceParts(wid, item.document.id),
    loadWeddingSettings(wid),
    loadIntakeRecordOptions(wid),
    loadLatestRun(wid, item.id),
    loadReadingEnabled(wid),
    loadIntakeQueue(wid),
  ]);
  // Where this file sits among those waiting, and the one after it (from the top again at the end).
  const at = queue.indexOf(item.id);
  const others = queue.filter((id) => id !== item.id);
  const nextId = others.length === 0 ? null : at >= 0 ? (queue[at + 1] ?? others[0]!) : others[0]!;
  const nextHref = nextId ? `${base}/discover/to-check/${nextId}` : null;
  // A reading fills the form when it was ready as the page opened, or when the couple chose to use
  // it; one that finished while the screen was open ("pending") waits, so nothing typed is lost.
  const applied =
    run?.status === "ready" &&
    run.answer !== null &&
    (query.reading === run.id || query.reading === undefined);
  const prefill: Prefill | null =
    applied && run?.answer
      ? prefillFromReading({
          answer: run.answer,
          evidence: run.evidence,
          weddingCurrency: settings.baseCurrency,
          recordIds: run.recordIds,
          savedIds: new Set(records.map((r) => r.id)),
          today: todayInZone(settings.timezone),
        })
      : null;
  const recordParam = recordParamFor(query.record, item, prefill?.record.param || null);
  const savedId = recordParam.startsWith("saved:") ? recordParam.slice(6) : null;
  const state = savedId ? await loadReviewRecordState(wid, savedId) : null;
  const downloadable = unscannedDownloadsAllowed() || item.document.scanStatus === "clean";
  const isPhoto = item.document.mime.startsWith("image/");
  const what = [
    item.isMessageText
      ? item.source === "email"
        ? "Forwarded email"
        : "Pasted text"
      : (MIME_LABELS[item.document.mime] ?? (isPhoto ? "Photo" : "File")),
    item.isMessageText ? null : formatBytes(item.document.bytes),
    item.textSummary,
    item.sender ? `From ${item.sender}` : null,
    item.subject ? `Subject: ${item.subject}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const source = (
    <SourcePanel
      title={item.document.title}
      what={what}
      parts={parts}
      downloadHref={downloadable ? `${base}/plan/documents/${item.document.id}/download` : null}
      photoHref={isPhoto && downloadable ? `${base}/discover/to-check/${item.id}/photo` : null}
    />
  );
  const header = (
    <PageHeader
      title="Enter from this file"
      detail={
        <>
          <span className="wrap-anywhere">{item.document.title}</span>
          {item.status === "to_check" && at >= 0 && (
            <span data-testid="review-position">
              {" "}
              · {at + 1} of {queue.length} to check
            </span>
          )}
        </>
      }
      action={
        item.status === "to_check" && nextHref ? (
          <ButtonLink href={nextHref} variant="outline" size="sm">
            Next file
            <ChevronRight aria-hidden="true" className="size-4" />
          </ButtonLink>
        ) : undefined
      }
    />
  );

  if (item.status !== "to_check") {
    return (
      <PageTemplate kind="list" header={header}>
        <ReviewLayout
          source={source}
          form={
            <section
              aria-labelledby={STATUS_HEADING}
              className="space-y-4"
              data-testid="review-closed"
            >
              <h2 id={STATUS_HEADING} tabIndex={-1} className="text-title font-semibold">
                {INTAKE_STATUS_LABELS[item.status]}
              </h2>
              <Outcome item={item} base={base} />
              <IntakeStatusForm
                workspaceId={wid}
                itemId={item.id}
                version={item.version}
                status="to_check"
                title={item.document.title}
                focusAfter={STATUS_HEADING}
              />
            </section>
          }
        />
      </PageTemplate>
    );
  }

  const saved: ReviewSaved | null = state;
  const missing = savedId !== null && state === null;
  const requestedType = query.type;
  const initialType: DocumentType | "" = isDocumentType(requestedType)
    ? requestedType
    : (item.documentType ?? "");

  return (
    <PageTemplate kind="list" header={header}>
      <ReviewLayout
        source={source}
        form={
          <div className="space-y-4">
            {missing && (
              <p role="status" className="text-body-md text-danger">
                The record this file was added for is no longer available. Choose whose it is.
              </p>
            )}
            {item.status === "to_check" && (
              <ReadingPanel
                workspaceId={wid}
                itemId={item.id}
                state={panelState({
                  enabled,
                  isOwner: hasCapability(access, "workspace.manage"),
                  run,
                  applied,
                })}
                canRead={enabled && readingServerState().ok}
                settingsHref={`${base}/settings/reading`}
              >
                {prefill && <ReadingFindings prefill={prefill} />}
              </ReadingPanel>
            )}
            {run && run.status !== "reading" && debugOn() && <HowThisWasRead run={run} />}
            <ReviewForm
              // A different record, or using a reading, starts the form again with those details.
              key={`${missing ? "" : recordParam}:${prefill ? run?.id : "typed"}`}
              workspaceId={wid}
              itemId={item.id}
              itemVersion={item.version}
              currency={settings.baseCurrency}
              recordParam={missing ? "" : recordParam}
              saved={saved}
              records={records}
              initialType={initialType}
              canSave={hasCapability(access, "vendors.manage")}
              documentTitle={item.document.title}
              weddingDate={settings.date}
              prefill={prefill}
              nextHref={nextHref}
              waitingAfter={others.length}
              guestCount={settings.targetGuestCount}
              returnToIncluded={query.from === "included"}
              partLabels={Object.fromEntries(
                parts.map((p) => [
                  p.position,
                  isPhoto ? "the photo" : p.kind === "page" ? `Page ${p.position}` : p.label,
                ]),
              )}
            />
          </div>
        }
      />
    </PageTemplate>
  );
}

/** What happened to a closed item: what its save wrote, or that it was set by hand. */
function Outcome({ item, base }: { item: IntakeItemRecord; base: string }) {
  if (item.status === "dismissed") {
    return (
      <p className="text-body-md">
        Dismissed. The file is still kept with your documents. Move it back to enter details from
        it.
      </p>
    );
  }
  const applied = item.applied;
  if (!applied) {
    return (
      <p className="text-body-md">Marked as done by hand. Move it back to enter details from it.</p>
    );
  }
  const quotes = applied.proposalIds.length;
  return (
    <div className="space-y-2 text-body-md" data-testid="review-outcome">
      <p>
        Saved as {documentTypeLabel(applied.type).toLocaleLowerCase()}
        {item.record.kind === "saved" ? (
          <>
            {" "}
            for{" "}
            <Link href={`${base}/discover/${item.record.id}`} className={link}>
              {item.record.name}
            </Link>
          </>
        ) : null}
        .{quotes > 0 ? ` It added ${quotes} ${quotes === 1 ? "quote" : "quotes"}.` : ""}
      </p>
      <p className="text-body-sm text-ink-muted">
        Moving it back lets you enter more from it; what was saved stays.
      </p>
    </div>
  );
}
