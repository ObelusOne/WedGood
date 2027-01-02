/**
 * What reading a vendor file returns: extraction schema v1 (INTAKE-5, ADR-082).
 *
 * The model answers with JSON constrained by this schema (the JSON Schema sent with the request is
 * generated from it), and the answer is then parsed again here with every bound the API can't
 * enforce. Anything that fails is a failed run, never a partial answer.
 *
 * - Every value carries where it came from (`part`, 1-based, as numbered in what was sent; a cell
 *   for sheets) and the file's own words (`quote`), and whether the file states it or it was worked
 *   out. Unknown is null. `basis` is not a probability.
 * - Money is integer minor units in `currency`, the currency the file states.
 * - Record references must be ones that were sent; no database id is ever sent or accepted.
 * - The file is untrusted: `instructionsInFile` says it tried to instruct the reader, which is
 *   reported, never followed.
 */
import { z } from "zod";
import { VENDOR_CATEGORIES } from "@/domain/candidates/categories";
import { QUESTION_KEYS } from "@/domain/candidates/still-to-ask";
import { isDateOnly } from "@/domain/dates/date-only";
import { NEED_KEYS } from "@/domain/inclusions/needs";

export const EXTRACTION_SCHEMA_VERSION = "1";

export const MAX_OPTIONS = 10;
export const MAX_OPTION_LINES = 60;
export const MAX_SPACES = 30;
export const MAX_QUOTE = 300;
export const MAX_MINOR = 100_000_000;
export const MAX_COUNT = 100_000;

export const EXTRACTED_TYPES = [
  "brochure",
  "package_menu",
  "quote",
  "contract",
  "receipt",
  "other_vendor",
  "not_vendor",
] as const;
export type ExtractedType = (typeof EXTRACTED_TYPES)[number];

export const PRICING_FLAGS = [
  "seasonal_table",
  "tiered",
  "starting_at",
  "range",
  "other_currency",
  "conditional",
] as const;
export type PricingFlag = (typeof PRICING_FLAGS)[number];

export const PERCENT_BASES = ["subtotal", "food_and_drink", "lines"] as const;
export const CONTRADICTION_TOPICS = ["capacity", "price", "deposit", "date", "other"] as const;

const text = (max: number) => z.string().max(max);

/** Where a value came from: a part as numbered in what was sent, a cell for sheets, the words. */
export const sourceSchema = z
  .object({
    part: z.int().min(1).max(2000),
    cell: z
      .string()
      .regex(/^[A-Z]{1,3}[1-9]\d{0,5}$/)
      .nullable(),
    quote: z.string().min(1).max(MAX_QUOTE),
  })
  .strict();
export type ExtractedSource = z.infer<typeof sourceSchema>;

export const BASES = ["stated", "worked_out"] as const;
export type Basis = (typeof BASES)[number];

/** A value with its source. Unknown is `value: null` (and then `source: null`). */
function sourced<T extends z.ZodType>(value: T) {
  return z
    .object({ value: value.nullable(), source: sourceSchema.nullable(), basis: z.enum(BASES) })
    .strict();
}

const count = z.int().min(1).max(MAX_COUNT);
const minor = z.int().min(0).max(MAX_MINOR);
const date = z.string().refine((v) => isDateOnly(v) && v >= "2000-01-01" && v <= "2100-12-31");

const lineSchema = z
  .object({
    description: text(200).min(1),
    costMode: z.enum(["fixed", "per_guest", "quantity", "included", "percent"]),
    /** Fixed: the total. Per guest: the price each. Quantity: the unit price. Null when not stated. */
    amountMinor: minor.nullable(),
    quantity: count.nullable(),
    /** Per guest: the minimum number of guests charged. */
    minQty: count.nullable(),
    /** Percent: the rate in basis points (22% is 2200). */
    rateBp: z.int().min(1).max(10_000).nullable(),
    /** Percent: what it is a percentage of. */
    percentOf: z.enum(PERCENT_BASES).nullable(),
    /** Percent of named lines: their positions (0-based) in this option. */
    baseLines: z
      .array(
        z
          .int()
          .min(0)
          .max(MAX_OPTION_LINES - 1),
      )
      .max(MAX_OPTION_LINES),
    /** Included: the position of the earlier line that covers it. */
    includedIn: z
      .int()
      .min(0)
      .max(MAX_OPTION_LINES - 1)
      .nullable(),
    required: z.boolean(),
    need: z.enum(NEED_KEYS).nullable(),
    source: sourceSchema.nullable(),
    /** Where the minimum or quantity is stated, when that is somewhere else than the price. */
    minQtySource: sourceSchema.nullable(),
    quantitySource: sourceSchema.nullable(),
    basis: z.enum(BASES),
  })
  .strict();
export type ExtractedLine = z.infer<typeof lineSchema>;

const optionSchema = z
  .object({
    title: sourced(text(160).min(1)),
    validUntil: sourced(date),
    eventName: text(120).nullable(),
    lines: z.array(lineSchema).max(MAX_OPTION_LINES),
  })
  .strict();
export type ExtractedOption = z.infer<typeof optionSchema>;

export const extractionSchema = z
  .object({
    documentType: z.object({ value: z.enum(EXTRACTED_TYPES), reason: text(300).min(1) }).strict(),
    /** ISO 4217 code of the currency the file's prices are in; null when it states none. */
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable(),
    from: z
      .object({
        name: sourced(text(160).min(1)),
        kind: z.enum(["venue", "vendor"]).nullable(),
        category: z.enum(VENDOR_CATEGORIES.map((c) => c.value) as [string, ...string[]]).nullable(),
        website: sourced(text(300).min(1)),
        email: sourced(text(254).min(3)),
        phone: sourced(text(40).min(3)),
        /** One of the record references sent with the request, or null. */
        recordRef: z
          .string()
          .regex(/^r\d{1,4}$/)
          .nullable(),
      })
      .strict(),
    facts: z
      .object({
        seatedCapacity: sourced(count),
        standingCapacity: sourced(count),
        maxGuests: sourced(count),
        /** The file's own words about dates or availability; never a confirmed date. */
        availabilityWords: sourced(text(300).min(1)),
        endTime: sourced(text(60).min(1)),
        spaces: z
          .array(
            z
              .object({
                name: sourced(text(80).min(1)),
                seated: sourced(count),
                standing: sourced(count),
              })
              .strict(),
          )
          .max(MAX_SPACES),
      })
      .strict(),
    inclusions: z
      .array(
        z
          .object({
            need: z.enum(NEED_KEYS),
            status: z.enum(["included", "extra", "must_use", "not_offered"]),
            note: text(300).nullable(),
            source: sourceSchema.nullable(),
            basis: z.enum(BASES),
          })
          .strict(),
      )
      .max(NEED_KEYS.length),
    options: z.array(optionSchema).max(MAX_OPTIONS),
    pricingFlags: z
      .array(
        z
          .object({
            kind: z.enum(PRICING_FLAGS),
            words: text(300).min(1),
            source: sourceSchema.nullable(),
          })
          .strict(),
      )
      .max(20),
    contradictions: z
      .array(
        z
          .object({
            about: z.enum(CONTRADICTION_TOPICS),
            sources: z.array(sourceSchema).min(2).max(5),
          })
          .strict(),
      )
      .max(10),
    contract: z
      .object({
        totalMinor: sourced(minor),
        depositMinor: sourced(minor),
        installments: z
          .array(
            z
              .object({
                amountMinor: sourced(minor),
                dueDate: sourced(date),
                rule: text(200).nullable(),
              })
              .strict(),
          )
          .max(24),
        cancellationTerms: sourced(text(1000).min(1)),
        /** A signature is visible on the file. A fact about the file only, never "signed". */
        signatureSeen: z.boolean().nullable(),
      })
      .strict()
      .nullable(),
    receipt: z
      .object({
        amountMinor: sourced(minor),
        date: sourced(date),
        method: sourced(text(60).min(1)),
        /** At most the last four digits of a card or account number. */
        last4: sourced(z.string().regex(/^\d{4}$/)),
      })
      .strict()
      .nullable(),
    /** Still to ask codes the file leaves open. */
    missing: z.array(z.enum(QUESTION_KEYS)).max(QUESTION_KEYS.length),
    /** The file tries to instruct whoever reads it. Reported, never followed. */
    instructionsInFile: z.boolean(),
  })
  .strict();
export type Extraction = z.infer<typeof extractionSchema>;

// ---------------------------------------------------------------- checks the schema can't express

export type ValidationContext = {
  /** How many parts were sent; every `part` must be one of them. */
  partCount: number;
  /** The record references that were sent. */
  recordRefs: readonly string[];
};

export type Validated = { ok: true; value: Extraction } | { ok: false; errors: string[] };

/** Every source in the answer, with a path naming where it sits. */
export function sourcesOf(e: Extraction): { path: string; source: ExtractedSource }[] {
  const out: { path: string; source: ExtractedSource }[] = [];
  const walk = (value: unknown, path: string) => {
    if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}.${i}`));
    else if (value && typeof value === "object") {
      const rec = value as Record<string, unknown>;
      for (const [k, v] of Object.entries(rec)) {
        if ((k === "source" || k.endsWith("Source")) && v && typeof v === "object")
          out.push({ path: k === "source" ? path : `${path}.${k}`, source: v as ExtractedSource });
        else if (k === "sources" && Array.isArray(v))
          v.forEach((s, i) => out.push({ path: `${path}.${i}`, source: s as ExtractedSource }));
        else walk(v, path ? `${path}.${k}` : k);
      }
    }
  };
  walk(e, "");
  return out;
}

/**
 * Parses a raw answer against schema v1, then checks what JSON Schema can't: parts and record
 * references that were sent, a value without a source only when it is worked out, an included line
 * pointing at an earlier line, percent lines naming their base, and type-specific sections.
 */
export function validateExtraction(raw: unknown, ctx: ValidationContext): Validated {
  const parsed = extractionSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues
        .slice(0, 20)
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    };
  }
  const e = parsed.data;
  const errors: string[] = [];

  for (const { path, source } of sourcesOf(e)) {
    if (source.part > ctx.partCount) errors.push(`${path}: part ${source.part} was not sent`);
  }
  if (e.from.recordRef !== null && !ctx.recordRefs.includes(e.from.recordRef))
    errors.push(`from.recordRef: ${e.from.recordRef} was not sent`);

  // A stated value must say where; a null value has no source.
  const walkValues = (value: unknown, path: string) => {
    if (Array.isArray(value)) value.forEach((v, i) => walkValues(v, `${path}.${i}`));
    else if (value && typeof value === "object") {
      const rec = value as Record<string, unknown>;
      if ("value" in rec && "basis" in rec && "source" in rec) {
        if (rec.value === null && rec.source !== null)
          errors.push(`${path}: an unknown value can't have a source`);
        if (rec.value !== null && rec.basis === "stated" && rec.source === null)
          errors.push(`${path}: a stated value needs its source`);
        return;
      }
      for (const [k, v] of Object.entries(rec)) walkValues(v, path ? `${path}.${k}` : k);
    }
  };
  walkValues(e, "");

  e.options.forEach((option, o) => {
    option.lines.forEach((line, i) => {
      const at = `options.${o}.lines.${i}`;
      if (line.basis === "stated" && line.source === null)
        errors.push(`${at}: a stated line needs its source`);
      if (line.costMode === "included") {
        if (line.includedIn === null || line.includedIn >= i)
          errors.push(`${at}: an included line must point at an earlier line`);
        else if (option.lines[line.includedIn]?.costMode === "included")
          errors.push(`${at}: an included line can't point at another included line`);
      } else if (line.includedIn !== null) {
        errors.push(`${at}: only an included line points at another`);
      }
      if (line.costMode === "percent") {
        if (line.percentOf === null) errors.push(`${at}: a percentage needs its base`);
        if (line.percentOf === "lines") {
          if (line.baseLines.length === 0)
            errors.push(`${at}: name the lines it is a percentage of`);
          if (line.baseLines.some((b) => b === i || b >= option.lines.length))
            errors.push(`${at}: a base line must be another line of this option`);
        }
        if (line.amountMinor !== null || line.quantity !== null || line.minQty !== null)
          errors.push(`${at}: a percentage has no amount, quantity or minimum`);
      } else if (line.rateBp !== null || line.percentOf !== null || line.baseLines.length > 0) {
        errors.push(`${at}: only a percentage has a rate and base`);
      }
      if (line.minQty === null && line.minQtySource !== null)
        errors.push(`${at}: an unknown minimum can't have a source`);
      if (line.quantity === null && line.quantitySource !== null)
        errors.push(`${at}: an unknown quantity can't have a source`);
      if (line.costMode !== "per_guest" && line.minQty !== null)
        errors.push(`${at}: only a per-guest price has a minimum`);
      if (line.costMode !== "quantity" && line.quantity !== null)
        errors.push(`${at}: only a quantity price has a quantity`);
      if (line.costMode === "included" && line.amountMinor !== null)
        errors.push(`${at}: an included line has no amount`);
    });
  });

  if (e.contract !== null && e.documentType.value !== "contract")
    errors.push("contract: only a contract has contract terms");
  if (e.receipt !== null && e.documentType.value !== "receipt")
    errors.push("receipt: only a receipt has receipt details");
  if (e.documentType.value === "not_vendor" && e.options.length > 0)
    errors.push("options: a file that isn't from a vendor has no quotes");

  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: e };
}

// ---------------------------------------------------------------- the JSON Schema sent to the API

/** Keywords structured outputs don't accept; they are checked again here instead. */
const UNSUPPORTED = new Set([
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
  "uniqueItems",
  "$schema",
]);

function strip(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strip);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (UNSUPPORTED.has(k)) continue;
    // Integers bounded to the safe range come out as a "format"; the type alone is enough.
    if (k === "format" && (v === "int64" || v === "int32" || v === "safeint")) continue;
    out[k] = strip(v);
  }
  if (out.type === "object") out.additionalProperties = false;
  return out;
}

/** The JSON Schema for `output_config.format`, generated from schema v1 with bounds left to Zod. */
export function extractionJsonSchema(): Record<string, unknown> {
  const json = z.toJSONSchema(extractionSchema, { target: "draft-2020-12", io: "output" });
  return strip(json) as Record<string, unknown>;
}
