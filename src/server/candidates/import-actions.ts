"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { VENDOR_CATEGORIES, type CandidateCategory } from "@/domain/candidates/categories";
import {
  buildCandidatePreview,
  CANDIDATE_IMPORT_FIELDS,
  candidateRowsToCommit,
  countByKind,
  guessCandidateMapping,
  hasPhotoSource,
  importPhotoSources,
  rowSummary,
  toCandidateImportPayload,
  validateCandidateMapping,
  type CandidateColumnMapping,
  type CandidateImportErrors,
  type CandidateImportOptions,
  type CandidateRowStatus,
  type ExistingCandidate,
} from "@/domain/candidates/import";
import { parseCsv } from "@/domain/guests/csv";
import { formatMinor } from "@/domain/money/money";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { importPhotoLimiter } from "@/server/links/rate-limit";
import { createUserClient } from "@/server/supabase/server";
import { loadWeddingSettings } from "@/server/workspace/queries";
import { friendlyCandidateError } from "./errors";
import { importFirstCandidatePhoto, photoStorageAvailable } from "./photo";

/**
 * Venue and vendor import (ADR-053). Stateless and server-authoritative like the guest import
 * (ADR-021): the browser sends the raw file text and the person's column choices, never rows. The
 * server re-parses and re-validates for both the preview and the commit, so they cannot disagree,
 * then stores the rows in one atomic, idempotent RPC. After it, the page asks for each new
 * record's photo one request at a time (`findImportedPhoto`), so a slow website never holds up
 * the import and the person can watch or stop the search.
 */

const uuid = z.uuid();
const idemKey = z.string().min(8).max(128);
const categories = ["venue", ...VENDOR_CATEGORIES.map((c) => c.value)] as [
  CandidateCategory,
  ...CandidateCategory[],
];
const mappingSchema = z.partialRecord(
  z.enum(CANDIDATE_IMPORT_FIELDS),
  z.number().int().min(0).max(39),
);
const optionsSchema = z.object({
  defaultType: z.enum(categories).nullable(),
  keepInNotes: z.array(z.number().int().min(0).max(39)).max(40),
});
const previewInput = z.object({
  workspaceId: uuid,
  csv: z.string().max(400_000),
  mapping: mappingSchema.optional(),
  options: optionsSchema.optional(),
  /** Used only when nothing has been chosen yet (from the Venues or Vendors page). */
  initialType: z.enum(categories).nullable().optional(),
});

export type CandidateImportRowView = {
  line: number;
  status: CandidateRowStatus;
  name: string;
  category: CandidateCategory | null;
  /** Type, place and price as one line. */
  summary: string;
  errors: CandidateImportErrors;
  warnings: string[];
  duplicateOf: string | null;
  /** The location is saved as written and marked for a check. */
  placeToCheck: boolean;
  /** The row has a website or listing for the photo search to read. */
  canFindPhoto: boolean;
};

export type CandidateImportPreviewResult =
  | {
      ok: true;
      headers: string[];
      rowCount: number;
      /** The first value in each column, so the column picker can show what it holds. */
      samples: string[];
      mapping: CandidateColumnMapping;
      options: CandidateImportOptions;
      currency: string;
      /** Set when the chosen columns can't be used yet; rows is then empty. */
      mappingError?: string;
      rows: CandidateImportRowView[];
      counts: { ready: number; duplicate: number; invalid: number };
    }
  | { ok: false; error: string };

/** The member's id when they may change venues and vendors here; null otherwise. */
async function authorizedActor(workspaceId: string): Promise<string | null> {
  try {
    return (await requireCapability(workspaceId, "vendors.manage")).user.id;
  } catch (error) {
    if (error instanceof ForbiddenError) return null;
    throw error;
  }
}

async function authorize(workspaceId: string): Promise<boolean> {
  return (await authorizedActor(workspaceId)) !== null;
}

async function loadExisting(workspaceId: string): Promise<ExistingCandidate[] | null> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("candidates")
    .select("kind, name, contact_website")
    .eq("wedding_id", workspaceId)
    .is("archived_at", null)
    .limit(5000);
  if (error) return null;
  return data.map((c) => ({
    kind: c.kind === "venue" ? "venue" : "vendor",
    name: c.name,
    website: c.contact_website,
  }));
}

function samplesOf(headers: string[], rows: string[][]): string[] {
  return headers.map((_, i) => {
    const value = rows.find((r) => (r[i] ?? "").trim() !== "")?.[i] ?? "";
    const line = value.replace(/\s+/g, " ").trim();
    return line.length > 60 ? `${line.slice(0, 57)}…` : line;
  });
}

type Prepared =
  | { ok: false; error: string }
  | {
      ok: true;
      headers: string[];
      rows: string[][];
      mapping: CandidateColumnMapping;
      options: CandidateImportOptions;
      currency: string;
      mappingError: string | null;
    };

async function prepare(input: z.infer<typeof previewInput>): Promise<Prepared> {
  if (!(await authorize(input.workspaceId))) {
    return { ok: false, error: friendlyCandidateError({ code: "42501" }) };
  }
  const csv = parseCsv(input.csv, "rows");
  if (!csv.ok) return { ok: false, error: csv.error };
  const guess = input.mapping ? null : guessCandidateMapping(csv.headers, csv.rows);
  const mapping = input.mapping ?? guess?.mapping ?? {};
  const options: CandidateImportOptions = input.options ?? {
    defaultType: input.initialType ?? null,
    keepInNotes: guess?.keepInNotes ?? [],
  };
  const settings = await loadWeddingSettings(input.workspaceId);
  const checked = validateCandidateMapping(mapping, options, csv.headers.length);
  return {
    ok: true,
    headers: csv.headers,
    rows: csv.rows,
    mapping,
    options,
    currency: settings.baseCurrency,
    mappingError: checked.ok ? null : checked.error,
  };
}

/**
 * Parses and validates; nothing is stored. With no mapping sent, the headers suggest one and
 * leftover columns are offered for notes.
 */
export async function previewCandidateImport(
  input: z.input<typeof previewInput>,
): Promise<CandidateImportPreviewResult> {
  const parsed = previewInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  const ready = await prepare(parsed.data);
  if (!ready.ok) return ready;
  const base = {
    ok: true as const,
    headers: ready.headers,
    rowCount: ready.rows.length,
    samples: samplesOf(ready.headers, ready.rows),
    mapping: ready.mapping,
    options: ready.options,
    currency: ready.currency,
  };
  if (ready.mappingError) {
    return {
      ...base,
      mappingError: ready.mappingError,
      rows: [],
      counts: { ready: 0, duplicate: 0, invalid: 0 },
    };
  }
  const existing = await loadExisting(parsed.data.workspaceId);
  if (!existing) return { ok: false, error: friendlyCandidateError({}) };
  const preview = buildCandidatePreview(
    ready.rows,
    ready.headers,
    ready.mapping,
    ready.options,
    existing,
    ready.currency,
  );
  const money = (minor: number) => formatMinor(minor, ready.currency);
  return {
    ...base,
    counts: preview.counts,
    rows: preview.rows.map((r) => ({
      line: r.line,
      status: r.status,
      name: r.input?.name ?? r.label,
      category: r.category,
      summary: rowSummary(r, money),
      errors: r.errors,
      warnings: r.warnings,
      duplicateOf: r.duplicateOf,
      placeToCheck: r.place.reviewReason !== null,
      canFindPhoto: hasPhotoSource(r),
    })),
  };
}

/** A new record the photo search will look at. */
export type ImportedPhotoJob = { id: string; name: string };

export type CandidateImportCommitResult =
  | {
      ok: true;
      venues: number;
      vendors: number;
      /** Saved locations marked for a check (as the file gave them, unread or incomplete). */
      placesToCheck: number;
      skipped: { duplicates: number; invalid: number };
      /** New records without a photo that have a website or listing to look at. */
      photoJobs: ImportedPhotoJob[];
      /** New records with nowhere to look for a photo (no usable website or listing). */
      withoutPhotoSource: { id: string; name: string }[];
    }
  | { ok: false; error: string };

const commitInput = previewInput.extend({
  mapping: mappingSchema,
  options: optionsSchema,
  includeDuplicates: z.boolean(),
  idempotencyKey: idemKey,
});

/**
 * Re-reads the same text and choices, then stores the ready rows (and possible duplicates only
 * when included) in one transaction. Nothing is fetched, sent or booked here; the result lists
 * the new records the photo search can look at.
 */
export async function commitCandidateImport(
  input: z.input<typeof commitInput>,
): Promise<CandidateImportCommitResult> {
  const parsed = commitInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  const { workspaceId, includeDuplicates } = parsed.data;
  const ready = await prepare(parsed.data);
  if (!ready.ok) return ready;
  if (ready.mappingError) return { ok: false, error: ready.mappingError };
  const existing = await loadExisting(workspaceId);
  if (!existing) return { ok: false, error: friendlyCandidateError({}) };
  const preview = buildCandidatePreview(
    ready.rows,
    ready.headers,
    ready.mapping,
    ready.options,
    existing,
    ready.currency,
  );
  const toStore = candidateRowsToCommit(preview, includeDuplicates);

  // The idempotency hash covers the request, not the rows: a retry after a lost response sees the
  // first attempt's records as duplicates, and must still get the first result back.
  const requestHash = createHash("sha256")
    .update(
      JSON.stringify([
        parsed.data.csv,
        CANDIDATE_IMPORT_FIELDS.map((f) => ready.mapping[f] ?? null),
        ready.options.defaultType,
        [...ready.options.keepInNotes].sort((a, b) => a - b),
        includeDuplicates,
      ]),
    )
    .digest("hex");

  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("import_candidates", {
    p_wedding: workspaceId,
    p_rows: toStore.map(toCandidateImportPayload),
    p_idempotency_key: parsed.data.idempotencyKey,
    p_request_hash: requestHash,
  });
  if (error) {
    if (error.code === "22023" && toStore.length === 0) {
      return { ok: false, error: "There are no rows to import." };
    }
    if (error.code === "23505") {
      return { ok: false, error: "This import changed while it was saving. Reload and try again." };
    }
    return { ok: false, error: friendlyCandidateError(error) };
  }
  const saved = z
    .object({
      venues: z.number().int(),
      vendors: z.number().int(),
      candidates: z.array(z.uuid()),
      repeated: z.boolean(),
    })
    .safeParse(data);
  revalidatePath(`/app/${workspaceId}`, "layout");
  const counts = saved.success ? saved.data : countByKind(toStore);
  // A repeat returns the first attempt's counts; what this second reading left out says nothing
  // about it (its rows now match the records the first attempt saved).
  const repeated = saved.success && saved.data.repeated;
  const photos = saved.success
    ? await photoPlan(workspaceId, saved.data.candidates)
    : { photoJobs: [], withoutPhotoSource: [] };
  return {
    ok: true,
    venues: counts.venues,
    vendors: counts.vendors,
    placesToCheck: repeated ? 0 : toStore.filter((r) => r.place.reviewReason !== null).length,
    skipped: {
      duplicates: repeated || includeDuplicates ? 0 : preview.counts.duplicate,
      invalid: preview.counts.invalid,
    },
    ...photos,
  };
}

/**
 * Which new records the photo search can look at, read back from the database so a record that
 * was changed, given a photo or removed since is left alone. The same on a repeated import,
 * which returns the first attempt's ids.
 */
async function photoPlan(
  workspaceId: string,
  ids: readonly string[],
): Promise<{ photoJobs: ImportedPhotoJob[]; withoutPhotoSource: { id: string; name: string }[] }> {
  const empty = { photoJobs: [], withoutPhotoSource: [] };
  if (ids.length === 0) return empty;
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("candidates")
    .select("id, name, source_url, contact_website, photo_key")
    .eq("wedding_id", workspaceId)
    .in("id", ids)
    .is("archived_at", null);
  if (error) return empty;
  const byId = new Map(data.map((c) => [c.id, c]));
  const photoJobs: ImportedPhotoJob[] = [];
  const withoutPhotoSource: { id: string; name: string }[] = [];
  for (const id of ids) {
    const c = byId.get(id);
    if (!c || c.photo_key) continue;
    const sources = importPhotoSources({
      contactWebsite: c.contact_website,
      sourceUrl: c.source_url,
    });
    if (sources.length > 0) photoJobs.push({ id, name: c.name });
    else withoutPhotoSource.push({ id, name: c.name });
  }
  return { photoJobs, withoutPhotoSource };
}

const photoInput = z.object({ workspaceId: uuid, candidateId: uuid });

/**
 * What happened to one record's photo: added; none usable found; left alone (it has a photo now,
 * was changed or removed); "wait" when the member's photo budget is spent for the moment; and
 * "stop" when the search cannot go on (no permission, or no image storage).
 */
export type ImportedPhotoResult =
  | { status: "added" | "none" | "skipped" }
  | { status: "wait"; retryInMs: number }
  | { status: "stop"; error: string };

/**
 * The photo search after an import (ADR-053 amendment), one record per request. The browser
 * names only the record. The server reads that record's saved website, then its listing, through
 * the link lookup's public-address, redirect, size and time checks (ADR-029, ADR-034), and stores
 * the first usable JPEG, PNG or WebP only while the record still has no photo and is unchanged.
 */
export async function findImportedPhoto(
  input: z.input<typeof photoInput>,
): Promise<ImportedPhotoResult> {
  const parsed = photoInput.safeParse(input);
  if (!parsed.success) return { status: "stop", error: "Reload the page and try again." };
  const { workspaceId, candidateId } = parsed.data;
  const actorId = await authorizedActor(workspaceId);
  if (!actorId) return { status: "stop", error: friendlyCandidateError({ code: "42501" }) };
  if (!photoStorageAvailable()) {
    return { status: "stop", error: "Photos can't be saved right now: image storage is off." };
  }
  const supabase = await createUserClient();
  const { data: c, error } = await supabase
    .from("candidates")
    .select("kind, version, source_url, contact_website, photo_key")
    .eq("wedding_id", workspaceId)
    .eq("id", candidateId)
    .is("archived_at", null)
    .maybeSingle();
  if (error) return { status: "stop", error: friendlyCandidateError(error) };
  if (!c || c.photo_key) return { status: "skipped" };
  const sources = importPhotoSources({
    contactWebsite: c.contact_website,
    sourceUrl: c.source_url,
  });
  if (sources.length === 0) return { status: "none" };
  if (!importPhotoLimiter.take(actorId)) {
    return { status: "wait", retryInMs: importPhotoLimiter.waitMs(actorId) };
  }
  const outcome = await importFirstCandidatePhoto(
    supabase,
    {
      workspaceId,
      candidateId,
      version: c.version,
      kind: c.kind === "venue" ? "venue" : "vendor",
    },
    sources,
  );
  return { status: outcome };
}
