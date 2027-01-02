/**
 * Reading one vendor file, steps 2 to 5 of ADR-082's pipeline (INTAKE-5): the app's own text
 * (INTAKE-2 readers), one model request, validation against schema v1, the evidence check against
 * that text, and pricing mapped to the cost types. No database: the scripts use it as is, and the
 * app (INTAKE-6) stores what it returns.
 */
import "server-only";
import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import {
  EXTRACTION_SCHEMA_VERSION,
  extractionJsonSchema,
  validateExtraction,
  type Extraction,
} from "@/domain/intake/extraction";
import { maskReceiptNumbers } from "@/domain/intake/contract-receipt";
import { checkExtraction, type EvidencePart, type EvidenceResult } from "@/domain/intake/evidence";
import { mapPricing, type MappedPricing } from "@/domain/intake/pricing-map";
import { currencyExponent } from "@/domain/wedding/settings";
import { readIntakeFile } from "@/server/intake/readers";
import type { ReaderName, TextPart } from "@/server/intake/readers/types";
import type { Effort } from "./config";
import { estimateCostUsd, NO_USAGE, type TokenUsage } from "./prices";
import { buildContent, PROMPT_VERSION, recordRef, SYSTEM_PROMPT, type ReadContext } from "./prompt";
import type { ModelProvider, ProviderOutcomeStatus, StructuredRequest } from "./provider";

export const MAX_PDF_PAGES_SENT = 40;
export const MAX_ANSWER_TOKENS = 32_000;
const PHOTO_MAX_PX = 2000;

export type ReadOutcome = ProviderOutcomeStatus | "unreadable";

export type DocumentReading = {
  outcome: ReadOutcome;
  /** What went wrong, in plain words, for every outcome but `succeeded`. */
  message: string | null;
  /** Why a `failed` run failed. */
  reason: string | null;
  checksum: string;
  reader: { name: ReaderName; version: string } | null;
  parts: TextPart[];
  partsSent: number;
  /** Only the first pages of a long PDF were sent. */
  cut: boolean;
  promptVersion: string;
  schemaVersion: string;
  provider: ModelProvider["id"];
  /** The model that answered, or the configured one when none did. */
  model: string;
  effort: Effort;
  fallbackUsed: boolean;
  usage: TokenUsage;
  estimatedCostUsd: number | null;
  ms: number;
  answer: Extraction | null;
  validationErrors: string[];
  evidence: EvidenceResult[];
  pricing: MappedPricing | null;
  /** The saved record the file is guessed to be from, by its place in the context. */
  record: { ref: string; index: number; name: string } | null;
};

export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

async function firstPages(bytes: Uint8Array, count: number): Promise<Uint8Array> {
  const source = await PDFDocument.load(bytes, { updateMetadata: false });
  const out = await PDFDocument.create();
  const pages = await out.copyPages(source, [...Array(count).keys()]);
  for (const p of pages) out.addPage(p);
  return out.save();
}

function evidenceParts(parts: readonly TextPart[]): EvidencePart[] {
  return parts.map((p) => ({
    body: p.body,
    imageOnly: p.image_only === true,
    ...(p.cells && { cells: new Map(p.cells.flat().map((c) => [c.r, c.v])) }),
  }));
}

export async function readDocument(input: {
  bytes: Uint8Array;
  fileName: string;
  mime: string;
  context: ReadContext;
  provider: ModelProvider;
  model: string;
  effort: Effort;
  signal?: AbortSignal;
  /**
   * The text already stored for the document (`document_texts`), so the parts the answer names
   * are the parts the review screen shows. Read from the bytes when not given.
   */
  stored?: { reader: ReaderName; readerVersion: string; parts: TextPart[] };
}): Promise<DocumentReading> {
  const started = performance.now();
  const checksum = sha256(input.bytes);
  const base: DocumentReading = {
    outcome: "failed",
    message: null,
    reason: null,
    checksum,
    reader: null,
    parts: [],
    partsSent: 0,
    cut: false,
    promptVersion: PROMPT_VERSION,
    schemaVersion: EXTRACTION_SCHEMA_VERSION,
    provider: input.provider.id,
    model: input.model,
    effort: input.effort,
    fallbackUsed: false,
    usage: NO_USAGE,
    estimatedCostUsd: null,
    ms: 0,
    answer: null,
    validationErrors: [],
    evidence: [],
    pricing: null,
    record: null,
  };
  const done = (r: Partial<DocumentReading>): DocumentReading => ({
    ...base,
    ...r,
    ms: Math.round(performance.now() - started),
  });

  // Step 2: the app's own text, which the evidence check compares against.
  const read = input.stored
    ? ({ ok: true, ...input.stored } as const)
    : await readIntakeFile(input.bytes, input.fileName, input.mime);
  if (!read.ok) return done({ outcome: "unreadable", message: read.reason });
  const reader = { name: read.reader, version: read.readerVersion };
  const parts = read.parts;

  let file: Parameters<typeof buildContent>[1];
  let partsSent: number;
  let cut = false;
  if (read.reader === "pdf") {
    cut = parts.length > MAX_PDF_PAGES_SENT;
    partsSent = Math.min(parts.length, MAX_PDF_PAGES_SENT);
    const bytes = cut ? await firstPages(input.bytes, partsSent) : input.bytes;
    file = { kind: "pdf", data: base64(bytes), pages: partsSent, cut };
  } else if (read.reader === "image") {
    // Drawn again: upright, at most 2000 px, JPEG, no EXIF (so no location or camera details).
    const jpeg = await sharp(input.bytes, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize({
        width: PHOTO_MAX_PX,
        height: PHOTO_MAX_PX,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 85 })
      .toBuffer();
    file = { kind: "image", mediaType: "image/jpeg", data: base64(jpeg) };
    partsSent = 1;
  } else {
    file = { kind: "text", parts };
    partsSent = parts.length;
  }

  const request: StructuredRequest = {
    system: SYSTEM_PROMPT,
    content: buildContent(input.context, file),
    schema: extractionJsonSchema(),
    maxTokens: MAX_ANSWER_TOKENS,
    key: { checksum, promptVersion: PROMPT_VERSION, schemaVersion: EXTRACTION_SCHEMA_VERSION },
    recordNames: input.context.records.map((r) => r.name),
  };
  const sent = { reader, parts, partsSent, cut };

  // Step 3: one request.
  const outcome = await input.provider.generateStructured(
    request,
    input.signal ? { signal: input.signal } : undefined,
  );
  if (outcome.status !== "succeeded")
    return done({
      ...sent,
      outcome: outcome.status,
      message: outcome.message,
      reason: outcome.status === "failed" ? outcome.reason : null,
    });
  const cost = {
    usage: outcome.usage,
    estimatedCostUsd: estimateCostUsd(outcome.model, outcome.usage),
  };

  // Step 4: validation. Anything that fails is a failed run, never a partial answer.
  const refs = input.context.records.map((_, i) => recordRef(i));
  const valid = validateExtraction(outcome.output, { partCount: partsSent, recordRefs: refs });
  if (!valid.ok)
    return done({
      ...sent,
      ...cost,
      model: outcome.model,
      fallbackUsed: outcome.fallbackUsed,
      outcome: "failed",
      reason: "invalid_output",
      message: "The answer didn't match what a reading must contain.",
      validationErrors: valid.errors,
    });
  // Step 5: every value against our own text; pricing into the cost types. A receipt then keeps
  // at most the last four digits of any card or account number (INTAKE-7).
  const { answer, evidence } = maskReceiptNumbers(
    valid.value,
    checkExtraction(
      valid.value,
      evidenceParts(parts.slice(0, partsSent)),
      currencyExponent(valid.value.currency ?? input.context.currency),
    ),
  );
  const index = answer.from.recordRef ? refs.indexOf(answer.from.recordRef) : -1;
  return done({
    ...sent,
    ...cost,
    model: outcome.model,
    fallbackUsed: outcome.fallbackUsed,
    outcome: "succeeded",
    answer,
    evidence,
    pricing: mapPricing(answer, input.context.currency),
    record:
      index >= 0 ? { ref: refs[index]!, index, name: input.context.records[index]!.name } : null,
  });
}
