import { Camera, FileSpreadsheet, FileText, Mail, MessageSquareText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { TrayButton } from "@/components/ui/tray";
import { formatBytes } from "@/domain/documents/validate";
import { CSV_MIME, MIME_LABELS, XLSX_MIME } from "@/domain/intake/file-types";
import { INTAKE_STATUS_LABELS, isIntakeStatus, type IntakeStatus } from "@/domain/intake/paste";
import { forwardingAddress, skippedSentence } from "@/domain/mail/forwarding";
import { AddFromFileForm } from "@/features/intake/add-from-file-form";
import { ADD_FROM_FILE_DESCRIPTION, ADD_FROM_FILE_TITLE } from "@/features/intake/intake-entry";
import { documentTypeLabel, type DocumentType } from "@/domain/intake/review";
import { IntakeItemMenu, IntakeStatusForm } from "@/features/intake/intake-status-form";
import { RefreshWhileReading } from "@/features/intake/refresh-while-reading";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import {
  loadIntakeCounts,
  loadIntakeItems,
  loadIntakeRecordOptions,
  loadReadingSummaries,
  type IntakeItemRecord,
  type ReadingSummary,
} from "@/server/intake/queries";
import { inboundMailServerState } from "@/server/mail/config";
import { loadForwardingAddress } from "@/server/mail/queries";
import { createAdminClient } from "@/server/supabase/admin";
import { loadWeddingSettings } from "@/server/workspace/queries";

export const metadata: Metadata = { title: "To check" };

const HEADING_ID = "to-check-heading";
/** A record's name in a list is ink, underlined under the pointer (docs/03-DESIGN.md, Links). */
const nameLink =
  "inline-block py-0.5 text-body-lg font-semibold wrap-anywhere text-ink underline-offset-4 hover:underline";

/** "a quote", "a package menu", "something else": what a reading says the file looks like. */
function looksLike(type: DocumentType): string {
  if (type === "other") return "something else";
  return `a ${documentTypeLabel(type).toLocaleLowerCase()}`;
}

/**
 * To check (ADR-082, INTAKE-1): files and messages added through "Add from a file or message",
 * waiting to be entered. Same access as documents (budget.manage). Each item opens its review screen
 * (INTAKE-3), whose save marks it done; Mark as done still closes one by hand.
 */
export default async function ToCheckPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const access = await requireWorkspace((await params).w);
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  if (!hasCapability(access, "budget.manage")) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title="To check" />}>
        <p className="text-body-md">
          Files and messages to check are private, like Documents: only the owner, a partner or an
          editor trusted with the budget can see them.
        </p>
      </PageTemplate>
    );
  }
  const requested = (await searchParams).status;
  const status: IntakeStatus = isIntakeStatus(requested) ? requested : "to_check";
  const mail = inboundMailServerState();
  const [counts, items, records, settings, address] = await Promise.all([
    loadIntakeCounts(wid),
    loadIntakeItems(wid, status),
    loadIntakeRecordOptions(wid),
    loadWeddingSettings(wid),
    mail.ok ? loadForwardingAddress(wid) : null,
  ]);
  // What each waiting file's latest reading says, so a row shows what it is before it is opened.
  const readings =
    status === "to_check"
      ? await loadReadingSummaries(
          wid,
          items.map((i) => i.id),
        )
      : new Map<string, ReadingSummary>();
  const recordNames = new Map(records.map((r) => [r.id, r.name]));
  const anyReading = [...readings.values()].some((r) => r.status === "reading");
  const uploadsAvailable = createAdminClient() !== null;
  const dateFormat = new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: settings.timezone,
  });

  return (
    <PageTemplate
      kind="list"
      header={
        <PageHeader
          title="To check"
          detail={
            counts.to_check === 0
              ? "Nothing waiting"
              : `${counts.to_check} waiting for their details to be entered`
          }
          action={
            <TrayButton
              label={ADD_FROM_FILE_TITLE}
              title={ADD_FROM_FILE_TITLE}
              description={ADD_FROM_FILE_DESCRIPTION}
              openOnParam="addFromFile"
              confirmDiscard
            >
              <AddFromFileForm
                workspaceId={wid}
                records={records}
                uploadsAvailable={uploadsAvailable}
              />
            </TrayButton>
          }
        />
      }
    >
      <div className="space-y-4">
        <SegmentedControl
          label="Show"
          segments={(["to_check", "done", "dismissed"] as const).map((s) => ({
            label: INTAKE_STATUS_LABELS[s],
            href:
              s === "to_check"
                ? `${base}/discover/to-check`
                : `${base}/discover/to-check?status=${s}`,
            active: s === status,
          }))}
        />
        <h2 id={HEADING_ID} tabIndex={-1} className="sr-only">
          {INTAKE_STATUS_LABELS[status]}
        </h2>
        {items.length === 0 ? (
          <EmptyList
            status={status}
            hasAny={counts.to_check + counts.done + counts.dismissed > 0}
          />
        ) : (
          <ul className="record-list" aria-labelledby={HEADING_ID} data-testid="to-check-list">
            {items.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                base={base}
                workspaceId={wid}
                added={dateFormat.format(new Date(item.createdAt))}
                reading={readings.get(item.id) ?? null}
                guessedName={(() => {
                  const id = readings.get(item.id)?.recordId;
                  return id ? (recordNames.get(id) ?? null) : null;
                })()}
              />
            ))}
          </ul>
        )}
        <RefreshWhileReading active={anyReading} />
        <p className="text-body-sm text-ink-muted">
          Each file stays in your private documents. Dismissing an item never deletes it, and you
          can still attach it to a venue, vendor or booking with Attach existing file.
        </p>
        {mail.ok && (
          <p className="text-body-sm wrap-anywhere" data-testid="to-check-forwarding">
            {address ? (
              <>
                Forward emails from vendors to{" "}
                <span className="font-mono">
                  {forwardingAddress(address.localPart, mail.domain)}
                </span>{" "}
                from the address you sign in with.{" "}
              </>
            ) : (
              <>You can also forward vendor emails here from your own address. </>
            )}
            <Link href={`${base}/settings/forwarding`} className="underline underline-offset-4">
              {address ? "Forwarding email settings" : "Set up forwarding"}
            </Link>
          </p>
        )}
      </div>
    </PageTemplate>
  );
}

function EmptyList({ status, hasAny }: { status: IntakeStatus; hasAny: boolean }) {
  if (status === "to_check") {
    return (
      <CollectionEmpty
        kind="none"
        title={hasAny ? "Nothing left to check" : "Nothing to check yet"}
        help="When a venue or vendor sends a brochure, a quote, a menu or an email, add it here and enter its details when you're ready."
      />
    );
  }
  return (
    <CollectionEmpty
      kind="none"
      variant="plain"
      title={status === "done" ? "Nothing marked done yet" : "Nothing dismissed"}
    />
  );
}

function ItemRow({
  item,
  base,
  workspaceId,
  added,
  reading,
  guessedName,
}: {
  item: IntakeItemRecord;
  base: string;
  workspaceId: string;
  added: string;
  /** The latest reading of a waiting file; null when it wasn't read. */
  reading: ReadingSummary | null;
  /** The saved record the reading matched, by name, when the item's own is undecided. */
  guessedName: string | null;
}) {
  const Icon =
    item.source === "email" && item.isMessageText
      ? Mail
      : item.source === "paste"
        ? MessageSquareText
        : item.source === "photo"
          ? Camera
          : item.document.mime === XLSX_MIME || item.document.mime === CSV_MIME
            ? FileSpreadsheet
            : FileText;
  const what = item.isMessageText
    ? item.source === "email"
      ? "Forwarded email"
      : "Pasted text"
    : [
        item.source === "photo" ? "Photo" : (MIME_LABELS[item.document.mime] ?? "File"),
        formatBytes(item.document.bytes),
        item.source === "email" ? "In a forwarded email" : null,
      ]
        .filter(Boolean)
        .join(" · ");
  const guess = item.record.kind === "later" ? guessedName : null;
  // What the reading says it is and whose, worded as a guess: the review screen is where it's checked.
  const looks = reading?.type
    ? `Looks like ${looksLike(reading.type)}${guess ? ` for ${guess}` : ""}`
    : guess
      ? `Looks like it’s for ${guess}`
      : null;
  const whose =
    item.record.kind === "saved" ? (
      <>
        For{" "}
        <Link href={`${base}/discover/${item.record.id}`} className="underline underline-offset-4">
          {item.record.name}
        </Link>
      </>
    ) : item.record.kind === "new" ? (
      `For a new ${item.record.recordKind}`
    ) : guess ? null : (
      "Whose it is: not decided"
    );
  const badge =
    item.status !== "to_check" || !reading ? null : reading.status === "reading" ? (
      <Badge tone="pending">Reading…</Badge>
    ) : reading.status === "ready" ? (
      <Badge tone="info">Read, ready to check</Badge>
    ) : (
      <Badge tone="neutral">Couldn’t read it</Badge>
    );
  const title = item.document.title;
  const href = `${base}/discover/to-check/${item.id}`;
  return (
    <li className="flex items-start gap-3 px-3 py-3" data-testid="to-check-item">
      <Icon aria-hidden="true" className="mt-1.5 hidden size-5 shrink-0 text-ink-muted sm:block" />
      <div className="min-w-0 flex-1 space-y-2 sm:flex sm:items-start sm:gap-4 sm:space-y-0">
        <div className="min-w-0 flex-1 space-y-1">
          <Link href={href} className={nameLink}>
            {title}
          </Link>
          {(badge || looks) && (
            <p
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm wrap-anywhere"
              data-testid="to-check-status"
            >
              {badge}
              {looks && <span className="min-w-0">{looks}</span>}
            </p>
          )}
          {whose && <p className="text-body-sm wrap-anywhere">{whose}</p>}
          <p className="text-body-sm text-ink-muted wrap-anywhere">
            {[what, item.textSummary, item.sender ? `From ${item.sender}` : null, `Added ${added}`]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {item.skipped.length > 0 && (
            <ul className="text-body-sm text-ink-muted" data-testid="to-check-skipped">
              {item.skipped.map((f) => (
                <li key={`${f.name}-${f.reason}`} className="wrap-anywhere">
                  {skippedSentence(f)}
                </li>
              ))}
            </ul>
          )}
        </div>
        {item.status === "to_check" ? (
          <ButtonLink
            href={href}
            variant="outline"
            size="sm"
            aria-label={`Check ${title}`}
            className="shrink-0"
          >
            Check
          </ButtonLink>
        ) : (
          <div className="flex flex-wrap gap-2 sm:justify-end">
            <IntakeStatusForm
              workspaceId={workspaceId}
              itemId={item.id}
              version={item.version}
              status="to_check"
              title={title}
              focusAfter={HEADING_ID}
            />
          </div>
        )}
      </div>
      {item.status === "to_check" && (
        <IntakeItemMenu
          workspaceId={workspaceId}
          itemId={item.id}
          version={item.version}
          title={title}
          focusAfter={HEADING_ID}
        />
      )}
    </li>
  );
}
