import "server-only";
import { isIntakeStatus, type IntakeItemSource, type IntakeStatus } from "@/domain/intake/paste";
import { isSkipReason, type SkippedFile } from "@/domain/mail/forwarding";
import { textSummary } from "@/domain/intake/text-summary";
import { isDocumentType, type DocumentType, type SavedState } from "@/domain/intake/review";
import { isInclusionStatus, isNeedKey } from "@/domain/inclusions/needs";
import type { AskLine } from "@/domain/candidates/still-to-ask";
import type { EvidenceResult } from "@/domain/intake/evidence";
import { extractionSchema, type Extraction } from "@/domain/intake/extraction";
import { reviewTypeOf } from "@/domain/intake/prefill";
import { loadCandidateAnswers } from "@/server/candidates/answers";
import type { TextPart } from "@/server/intake/readers/types";
import { z } from "zod";
import { createUserClient } from "@/server/supabase/server";

export type IntakeItemRecord = {
  id: string;
  status: IntakeStatus;
  source: IntakeItemSource;
  version: number;
  sender: string | null;
  subject: string | null;
  createdAt: string;
  statusChangedAt: string | null;
  /** What the readers found, such as "2 pages · 1 without text"; null when there is nothing to say. */
  textSummary: string | null;
  /** What the couple said it is when they saved the review; null before. */
  documentType: DocumentType | null;
  /** What the review's save wrote; null when it was never saved (or marked done by hand). */
  applied: AppliedReview | null;
  document: {
    id: string;
    title: string;
    mime: string;
    bytes: number;
    scanStatus: "unscanned" | "clean";
    archived: boolean;
  };
  /**
   * The text of a pasted or forwarded message, rather than a file: it has From and Subject apart
   * and no file name.
   */
  isMessageText: boolean;
  /** Files a forwarded email carried that weren't kept; listed on its first item only. */
  skipped: SkippedFile[];
  record:
    | { kind: "saved"; id: string; name: string; recordKind: "venue" | "vendor" }
    | { kind: "new"; recordKind: "venue" | "vendor" }
    | { kind: "later" };
};

export type IntakeCounts = Record<IntakeStatus, number>;

const SOURCES: readonly IntakeItemSource[] = ["file", "photo", "paste", "email"];
const isSource = (v: string): v is IntakeItemSource => (SOURCES as readonly string[]).includes(v);
const recordKind = (v: string | null): "venue" | "vendor" | null =>
  v === "venue" || v === "vendor" ? v : null;

const ITEM_COLUMNS =
  "id, status, source, version, sender, subject, created_at, status_changed_at, candidate_id, new_record_kind, document_id, document_type, applied, inbound_message_id";

type UserClient = Awaited<ReturnType<typeof createUserClient>>;
type ItemRow = {
  id: string;
  status: string;
  source: string;
  version: number;
  sender: string | null;
  subject: string | null;
  created_at: string;
  status_changed_at: string | null;
  candidate_id: string | null;
  new_record_kind: string | null;
  document_id: string;
  document_type: string | null;
  applied: unknown;
  inbound_message_id: string | null;
};

/**
 * To check items with their document and record. Only members who manage documents can read them
 * (RLS, can_manage_budget); anyone else gets an empty list, and pages check the capability first.
 * An item whose record was removed reads as "decide later" (its link is cleared).
 */
export async function loadIntakeItems(
  workspaceId: string,
  status: IntakeStatus,
): Promise<IntakeItemRecord[]> {
  const supabase = await createUserClient();
  const items = await supabase
    .from("intake_items")
    .select(ITEM_COLUMNS)
    .eq("wedding_id", workspaceId)
    .eq("status", status)
    .order(status === "to_check" ? "created_at" : "status_changed_at", { ascending: false })
    .limit(200);
  if (items.error) throw new Error("Could not load To check");
  return withDocuments(supabase, workspaceId, items.data);
}

/** One item, for the review screen; null when it isn't this wedding's or can't be read. */
export async function loadIntakeItem(
  workspaceId: string,
  itemId: string,
): Promise<IntakeItemRecord | null> {
  const supabase = await createUserClient();
  const item = await supabase
    .from("intake_items")
    .select(ITEM_COLUMNS)
    .eq("wedding_id", workspaceId)
    .eq("id", itemId)
    .maybeSingle();
  if (item.error) throw new Error("Could not load this item");
  if (!item.data) return null;
  const [record] = await withDocuments(supabase, workspaceId, [item.data]);
  return record ?? null;
}

async function withDocuments(
  supabase: UserClient,
  workspaceId: string,
  rows: ItemRow[],
): Promise<IntakeItemRecord[]> {
  if (rows.length === 0) return [];
  const documentIds = [...new Set(rows.map((i) => i.document_id))];
  const candidateIds = [...new Set(rows.flatMap((i) => (i.candidate_id ? [i.candidate_id] : [])))];
  const messageIds = [
    ...new Set(rows.flatMap((i) => (i.inbound_message_id ? [i.inbound_message_id] : []))),
  ];
  const [docs, candidates, texts, skippedByItem] = await Promise.all([
    supabase
      .from("documents")
      .select("id, title, mime, bytes, scan_status, archived_at, original_name")
      .eq("wedding_id", workspaceId)
      .in("id", documentIds),
    candidateIds.length > 0
      ? supabase
          .from("candidates")
          .select("id, name, kind, archived_at")
          .eq("wedding_id", workspaceId)
          .in("id", candidateIds)
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("document_texts")
      .select("document_id, kind, image_only")
      .eq("wedding_id", workspaceId)
      .in("document_id", documentIds)
      .limit(20000),
    loadSkipped(supabase, workspaceId, messageIds),
  ]);
  if (docs.error || candidates.error || texts.error) throw new Error("Could not load To check");
  const partsByDocument = new Map<string, { kind: string; imageOnly: boolean }[]>();
  for (const t of texts.data) {
    const list = partsByDocument.get(t.document_id) ?? [];
    list.push({ kind: t.kind, imageOnly: t.image_only });
    partsByDocument.set(t.document_id, list);
  }
  const docById = new Map(docs.data.map((d) => [d.id, d]));
  const candidateById = new Map(
    candidates.data.filter((c) => c.archived_at === null).map((c) => [c.id, c]),
  );

  return rows.flatMap((item): IntakeItemRecord[] => {
    const doc = docById.get(item.document_id);
    if (!doc || !isIntakeStatus(item.status) || !isSource(item.source)) return [];
    if (doc.scan_status !== "unscanned" && doc.scan_status !== "clean") return [];
    const candidate = item.candidate_id ? candidateById.get(item.candidate_id) : undefined;
    const candidateKind = candidate ? recordKind(candidate.kind) : null;
    const newKind = recordKind(item.new_record_kind);
    return [
      {
        id: item.id,
        status: item.status,
        source: item.source,
        version: item.version,
        sender: item.sender,
        subject: item.subject,
        createdAt: item.created_at,
        statusChangedAt: item.status_changed_at,
        textSummary: textSummary(partsByDocument.get(doc.id) ?? []),
        documentType: isDocumentType(item.document_type) ? item.document_type : null,
        applied: parseApplied(item.applied),
        document: {
          id: doc.id,
          title: doc.title,
          mime: doc.mime,
          bytes: doc.bytes,
          scanStatus: doc.scan_status,
          archived: doc.archived_at !== null,
        },
        isMessageText:
          item.source === "paste" ||
          (item.source === "email" && doc.mime === "text/plain" && doc.original_name === null),
        skipped: skippedByItem.get(item.id) ?? [],
        record:
          candidate && candidateKind
            ? { kind: "saved", id: candidate.id, name: candidate.name, recordKind: candidateKind }
            : newKind
              ? { kind: "new", recordKind: newKind }
              : { kind: "later" },
      },
    ];
  });
}

/**
 * What forwarded emails didn't keep, keyed by one item per email so it is said once: the email's
 * own text when it was kept, else its first file.
 */
async function loadSkipped(
  supabase: UserClient,
  workspaceId: string,
  messageIds: string[],
): Promise<Map<string, SkippedFile[]>> {
  const out = new Map<string, SkippedFile[]>();
  if (messageIds.length === 0) return out;
  const [messages, items] = await Promise.all([
    supabase
      .from("inbound_mail_messages")
      .select("id, skipped")
      .eq("wedding_id", workspaceId)
      .in("id", messageIds),
    supabase
      .from("intake_items")
      .select("id, inbound_message_id, document_id")
      .eq("wedding_id", workspaceId)
      .in("inbound_message_id", messageIds)
      .order("id"),
  ]);
  if (messages.error || items.error) throw new Error("Could not load To check");
  const texts = await supabase
    .from("documents")
    .select("id")
    .eq("wedding_id", workspaceId)
    .in(
      "id",
      items.data.map((i) => i.document_id),
    )
    .eq("mime", "text/plain")
    .is("original_name", null);
  if (texts.error) throw new Error("Could not load To check");
  const textDocs = new Set(texts.data.map((d) => d.id));
  const shownOn = new Map<string, string>();
  for (const i of items.data) {
    if (!i.inbound_message_id) continue;
    if (!shownOn.has(i.inbound_message_id) || textDocs.has(i.document_id)) {
      shownOn.set(i.inbound_message_id, i.id);
    }
  }
  const entry = z.object({ name: z.string().min(1).max(120), reason: z.string() });
  for (const m of messages.data) {
    const item = shownOn.get(m.id);
    const parsed = z.array(entry).safeParse(m.skipped);
    if (!item || !parsed.success) continue;
    const files = parsed.data.flatMap((f) =>
      isSkipReason(f.reason) ? [{ name: f.name, reason: f.reason }] : [],
    );
    if (files.length > 0) out.set(item, files);
  }
  return out;
}

export type AppliedReview = {
  type: DocumentType;
  candidateId: string | null;
  recordCreated: boolean;
  proposalIds: string[];
  commitmentId: string | null;
};

const appliedSchema = z.object({
  type: z.string().refine(isDocumentType),
  candidateId: z.uuid().nullable(),
  recordCreated: z.boolean(),
  proposalIds: z.array(z.uuid()),
  commitmentId: z.uuid().nullable(),
});

/** What a saved review wrote, as `apply_intake_review` returns and keeps it. */
export function parseApplied(value: unknown): AppliedReview | null {
  const parsed = appliedSchema.safeParse(value);
  return parsed.success ? { ...parsed.data, type: parsed.data.type as DocumentType } : null;
}

export type SourcePart = {
  position: number;
  kind: TextPart["kind"];
  label: string;
  body: string;
  cells: { r: string; v: string }[][] | null;
  imageOnly: boolean;
  truncated: boolean;
};

const PART_KINDS: readonly TextPart["kind"][] = [
  "page",
  "paragraph",
  "table",
  "sheet",
  "field",
  "message",
  "image",
];
const cellsSchema = z.array(z.array(z.object({ r: z.string().max(12), v: z.string() })));

/** The document's text by page, part or sheet, in order (INTAKE-2's `document_texts`). */
export async function loadSourceParts(
  workspaceId: string,
  documentId: string,
): Promise<SourcePart[]> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("document_texts")
    .select("position, kind, label, body, cells, image_only, truncated")
    .eq("wedding_id", workspaceId)
    .eq("document_id", documentId)
    .order("position")
    .limit(2000);
  if (error) throw new Error("Could not load the document's text");
  return data.flatMap((p): SourcePart[] => {
    const kind = PART_KINDS.find((k) => k === p.kind);
    if (!kind) return [];
    const cells = p.cells === null ? null : cellsSchema.safeParse(p.cells);
    return [
      {
        position: p.position,
        kind,
        label: p.label,
        body: p.body,
        cells: cells?.success ? cells.data : null,
        imageOnly: p.image_only,
        truncated: p.truncated,
      },
    ];
  });
}

export type ReviewRecordState = SavedState & {
  id: string;
  version: number;
  /** The record's active booking, which a receipt is paid against; null when not booked. */
  commitmentId: string | null;
  /** What Still to ask reads besides the facts (INTAKE-4). */
  ask: {
    availability: "available" | "limited" | "unavailable" | null;
    availableDates: string[];
    quoteLines: AskLine[];
  };
};

/** What is saved now for the record a review writes to: facts, spaces and What's included. */
export async function loadReviewRecordState(
  workspaceId: string,
  candidateId: string,
): Promise<ReviewRecordState | null> {
  const supabase = await createUserClient();
  const [candidate, spaces, inclusions, commitment, answers, dates, lines, good] =
    await Promise.all([
      supabase
        .from("candidates")
        .select(
          "id, kind, category, availability, name, version, pricing_display, general_email, contact_name, contact_email, contact_website, archived_at, venues(seated_capacity, ceremony_capacity, max_guests)",
        )
        .eq("wedding_id", workspaceId)
        .eq("id", candidateId)
        .maybeSingle(),
      supabase
        .from("venue_spaces")
        .select("id, name, seated_capacity, standing_capacity, version")
        .eq("wedding_id", workspaceId)
        .eq("candidate_id", candidateId)
        .is("archived_at", null)
        .order("created_at")
        .limit(30),
      supabase
        .from("candidate_inclusions")
        .select("need, status, note, version")
        .eq("wedding_id", workspaceId)
        .eq("candidate_id", candidateId)
        .limit(50),
      supabase
        .from("commitments")
        .select("id")
        .eq("wedding_id", workspaceId)
        .eq("candidate_id", candidateId)
        .eq("status", "active")
        .limit(1)
        .maybeSingle(),
      loadCandidateAnswers(workspaceId, candidateId),
      supabase
        .from("candidate_available_dates")
        .select("available_on")
        .eq("wedding_id", workspaceId)
        .eq("candidate_id", candidateId)
        .limit(1000),
      supabase
        .from("proposal_lines")
        .select(
          "description, cost_mode, min_qty, proposals!inner(candidate_id, status, archived_at)",
        )
        .eq("wedding_id", workspaceId)
        .eq("proposals.candidate_id", candidateId)
        .eq("proposals.status", "open")
        .is("proposals.archived_at", null)
        .limit(1000),
      supabase
        .from("candidate_good_to_know")
        .select("body")
        .eq("wedding_id", workspaceId)
        .eq("candidate_id", candidateId)
        .order("position")
        .limit(30),
    ]);
  if (
    candidate.error ||
    spaces.error ||
    inclusions.error ||
    commitment.error ||
    dates.error ||
    lines.error ||
    good.error
  )
    throw new Error("Could not load this record");
  const c = candidate.data;
  const kind = c ? recordKind(c.kind) : null;
  if (!c || !kind || c.archived_at !== null) return null;
  const v = Array.isArray(c.venues) ? c.venues[0] : c.venues;
  const availability = c.availability;
  return {
    id: c.id,
    kind,
    category: c.category,
    name: c.name,
    version: c.version,
    commitmentId: commitment.data?.id ?? null,
    answers,
    goodToKnow: good.data.map((g) => g.body),
    ask: {
      availability:
        availability === "available" || availability === "limited" || availability === "unavailable"
          ? availability
          : null,
      availableDates: dates.data.map((d) => d.available_on),
      quoteLines: lines.data.map((l) => ({
        description: l.description,
        costMode: l.cost_mode,
        minQty: l.min_qty,
      })),
    },
    facts: {
      seatedCapacity: v?.seated_capacity ?? null,
      ceremonyCapacity: v?.ceremony_capacity ?? null,
      maxGuests: v?.max_guests ?? null,
      pricingDisplay: c.pricing_display,
      contactWebsite: c.contact_website,
      generalEmail: c.general_email,
      contactName: c.contact_name,
      contactEmail: c.contact_email,
    },
    spaces: spaces.data.map((s) => ({
      id: s.id,
      name: s.name,
      seated: s.seated_capacity,
      standing: s.standing_capacity,
      version: s.version,
    })),
    inclusions: inclusions.data.flatMap((i) =>
      isNeedKey(i.need) && isInclusionStatus(i.status)
        ? [{ need: i.need, status: i.status, note: i.note, version: i.version }]
        : [],
    ),
  };
}

/** Counts per status, for the To check count on Venues & Vendors and the list's tabs. */
export async function loadIntakeCounts(workspaceId: string): Promise<IntakeCounts> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("intake_items")
    .select("status")
    .eq("wedding_id", workspaceId)
    .limit(5000);
  if (error) throw new Error("Could not load To check");
  const counts: IntakeCounts = { to_check: 0, done: 0, dismissed: 0 };
  for (const { status } of data) if (isIntakeStatus(status)) counts[status] += 1;
  return counts;
}

export type IntakeRecordOption = { id: string; name: string; kind: "venue" | "vendor" };

/** Saved venues and vendors for "Whose is it?". */
export async function loadIntakeRecordOptions(workspaceId: string): Promise<IntakeRecordOption[]> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("candidates")
    .select("id, name, kind")
    .eq("wedding_id", workspaceId)
    .is("archived_at", null)
    .order("name")
    .limit(1000);
  if (error) throw new Error("Could not load venues and vendors");
  return data.flatMap((c) => {
    const kind = recordKind(c.kind);
    return kind ? [{ id: c.id, name: c.name, kind }] : [];
  });
}

// ---------------------------------------------------------------- readings (INTAKE-6)

/** A reading still marked "reading" after this long is shown as failed: it didn't finish. */
export const RUN_STALE_MS = 4 * 60 * 1000;

const evidenceSchema = z.array(
  z.object({
    path: z.string(),
    label: z.string(),
    kind: z.enum(["money", "count", "percent", "date", "text"]),
    value: z.union([z.string(), z.number()]),
    status: z.enum(["checked", "seen", "not_found", "worked_out"]),
    part: z.number().nullable(),
    cell: z.string().nullable().optional(),
    quote: z.string().nullable(),
    why: z.string().optional(),
  }),
);

export type ReadingRun = {
  id: string;
  status: "reading" | "ready" | "failed";
  outcome: string | null;
  reason: string | null;
  message: string | null;
  provider: string;
  model: string;
  effort: string;
  promptVersion: string;
  schemaVersion: string;
  reader: string | null;
  fallbackUsed: boolean;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  estimatedCostUsd: number | null;
  ms: number | null;
  partsSent: number | null;
  cut: boolean;
  recordIds: string[];
  answer: Extraction | null;
  evidence: EvidenceResult[];
  validationErrors: string[];
  startedAt: string;
};

/** What the To check list says about an item's latest reading. */
export type ReadingSummary = {
  status: ReadingRun["status"];
  /** What the reading says the file is, once it is ready; null before or when it didn't say. */
  type: DocumentType | null;
  /** The saved record the reading matched, once it is ready; null when it matched none. */
  recordId: string | null;
};

/**
 * Each item's latest reading, for the To check list's rows (items never read are absent). Reads
 * only the answer's type and record match, not the whole answer. Same access as `loadLatestRun`.
 */
export async function loadReadingSummaries(
  workspaceId: string,
  itemIds: readonly string[],
  now: number = Date.now(),
): Promise<Map<string, ReadingSummary>> {
  const summaries = new Map<string, ReadingSummary>();
  if (itemIds.length === 0) return summaries;
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("extraction_runs")
    .select(
      "intake_item_id, status, started_at, record_ids, type:answer->documentType->>value, ref:answer->from->>recordRef",
    )
    .eq("wedding_id", workspaceId)
    .in("intake_item_id", [...itemIds])
    .order("started_at", { ascending: false });
  if (error) throw new Error("Could not load the readings");
  for (const run of data) {
    if (summaries.has(run.intake_item_id)) continue;
    const stale =
      run.status === "reading" && now - new Date(run.started_at).getTime() > RUN_STALE_MS;
    const status = stale
      ? "failed"
      : run.status === "ready" || run.status === "failed"
        ? run.status
        : "reading";
    const ready = status === "ready";
    const type = ready && typeof run.type === "string" ? reviewTypeOf(run.type) : null;
    const ref = ready && typeof run.ref === "string" ? /^r(\d{1,4})$/.exec(run.ref) : null;
    summaries.set(run.intake_item_id, {
      status,
      type,
      recordId: ref ? (run.record_ids[Number(ref[1]) - 1] ?? null) : null,
    });
  }
  return summaries;
}

/**
 * The ids waiting under To check, in the list's order (newest first), so the review screen can
 * say "2 of 5" and open the next one.
 */
export async function loadIntakeQueue(workspaceId: string): Promise<string[]> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("intake_items")
    .select("id")
    .eq("wedding_id", workspaceId)
    .eq("status", "to_check")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error("Could not load To check");
  return data.map((r) => r.id);
}

/** The item's latest reading, or null when it was never read. */
export async function loadLatestRun(
  workspaceId: string,
  itemId: string,
  now: number = Date.now(),
): Promise<ReadingRun | null> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("extraction_runs")
    .select(
      "id, status, outcome, reason, message, provider, model, effort, prompt_version, schema_version, reader, fallback_used, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, estimated_cost_micros, ms, parts_sent, cut, record_ids, answer, evidence, validation_errors, started_at",
    )
    .eq("wedding_id", workspaceId)
    .eq("intake_item_id", itemId)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Could not load the reading");
  if (!data) return null;
  const stale =
    data.status === "reading" && now - new Date(data.started_at).getTime() > RUN_STALE_MS;
  const answer = data.answer === null ? null : extractionSchema.safeParse(data.answer);
  const evidence = data.evidence === null ? null : evidenceSchema.safeParse(data.evidence);
  const errors = z.array(z.string()).safeParse(data.validation_errors ?? []);
  const status = stale
    ? "failed"
    : data.status === "ready" || data.status === "failed"
      ? data.status
      : "reading";
  return {
    id: data.id,
    status,
    outcome: stale ? "failed" : data.outcome,
    reason: stale ? "timeout" : data.reason,
    message: stale ? "Reading didn't finish." : data.message,
    provider: data.provider,
    model: data.model,
    effort: data.effort,
    promptVersion: data.prompt_version,
    schemaVersion: data.schema_version,
    reader: data.reader,
    fallbackUsed: data.fallback_used,
    tokens: {
      input: data.input_tokens,
      output: data.output_tokens,
      cacheRead: data.cache_read_tokens,
      cacheWrite: data.cache_write_tokens,
    },
    estimatedCostUsd:
      data.estimated_cost_micros === null ? null : Number(data.estimated_cost_micros) / 1_000_000,
    ms: data.ms,
    partsSent: data.parts_sent,
    cut: data.cut,
    recordIds: data.record_ids,
    answer: answer?.success ? answer.data : null,
    evidence: evidence?.success
      ? evidence.data.map(({ why, cell, ...e }): EvidenceResult => ({
          ...e,
          cell: cell ?? null,
          ...(why !== undefined && { why }),
        }))
      : [],
    validationErrors: errors.success ? errors.data : [],
    startedAt: data.started_at,
  };
}

/** Whether the owner has turned reading on for this wedding. */
export async function loadReadingEnabled(workspaceId: string): Promise<boolean> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("wedding_reading")
    .select("enabled")
    .eq("wedding_id", workspaceId)
    .maybeSingle();
  if (error) throw new Error("Could not load the reading setting");
  return data?.enabled ?? false;
}

/** A finished reading of one file, handed to Record a booking or Record a payment (INTAKE-7). */
export type ReadingHandover = {
  runId: string;
  answer: Extraction;
  evidence: EvidenceResult[];
  /** "Page 2", "the photo", a sheet's name: where a figure is, by part number. */
  partLabels: Record<number, string>;
};

/**
 * The reading the review screen handed over, only when it is ready and is of that same file in
 * this wedding. Read with the signed-in member's access (readings need documents access, RLS).
 */
export async function loadReadingHandover(
  workspaceId: string,
  runId: string,
  documentId: string,
): Promise<ReadingHandover | null> {
  const supabase = await createUserClient();
  const [run, doc] = await Promise.all([
    supabase
      .from("extraction_runs")
      .select("id, status, answer, evidence")
      .eq("wedding_id", workspaceId)
      .eq("id", runId)
      .eq("document_id", documentId)
      .eq("status", "ready")
      .maybeSingle(),
    supabase
      .from("documents")
      .select("mime")
      .eq("wedding_id", workspaceId)
      .eq("id", documentId)
      .maybeSingle(),
  ]);
  if (run.error || doc.error || !run.data || !doc.data) return null;
  const answer = extractionSchema.safeParse(run.data.answer);
  const evidence = evidenceSchema.safeParse(run.data.evidence ?? []);
  if (!answer.success || !evidence.success) return null;
  const parts = await loadSourceParts(workspaceId, documentId);
  const isPhoto = doc.data.mime.startsWith("image/");
  return {
    runId: run.data.id,
    answer: answer.data,
    evidence: evidence.data.map(({ why, cell, ...e }): EvidenceResult => ({
      ...e,
      cell: cell ?? null,
      ...(why !== undefined && { why }),
    })),
    partLabels: Object.fromEntries(
      parts.map((p) => [
        p.position,
        isPhoto ? "the photo" : p.kind === "page" ? `Page ${p.position}` : p.label,
      ]),
    ),
  };
}
