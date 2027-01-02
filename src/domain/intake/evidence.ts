/**
 * The evidence check (INTAKE-5, ADR-082): every value the reader returns is checked against the
 * text we extracted ourselves (INTAKE-2), never trusted.
 *
 * - **checked**: the quote appears in that part's text (ignoring case, spacing, curly quotes and
 *   dash styles), and for a number its figure appears in the quote. Can be prefilled.
 * - **seen**: the part is image-only, so there is no text to check against. Can be prefilled,
 *   marked "Seen on page N, check it".
 * - **not_found**: the quote or its figure isn't there. Never prefilled; listed as "Couldn't
 *   confirm".
 * - **worked_out**: the reader says it worked the value out rather than read it. A suggestion only,
 *   never prefilled for money.
 */
import type { Extraction, ExtractedSource } from "./extraction";

export type EvidencePart = {
  body: string;
  imageOnly: boolean;
  /** Sheet cells by reference, when the part is a sheet. */
  cells?: ReadonlyMap<string, string>;
};

export type EvidenceStatus = "checked" | "seen" | "not_found" | "worked_out";

export type ValueKind = "money" | "count" | "percent" | "date" | "text";

export type EvidenceResult = {
  path: string;
  label: string;
  kind: ValueKind;
  value: string | number;
  status: EvidenceStatus;
  part: number | null;
  /** The sheet cell, when the part is a sheet. */
  cell?: string | null;
  quote: string | null;
  /** Why a value wasn't confirmed, in plain words. */
  why?: string;
};

/** Lower case, one space, straight quotes, plain hyphens, no zero-width characters. */
export function normalizeEvidence(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[​-‍﻿­]/g, "")
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("en-US");
}

const digitsOnly = (s: string) => s.replace(/[^\d]/g, "");

/**
 * The ways a figure can be written, as digits only: 145, 14500 and 145.00 for $145.00; 2200 is 22%
 * (so "22" and "22.00"). Compared against the quote's digit runs with separators removed.
 */
function figureForms(kind: ValueKind, value: number, minorDigits: number): string[] {
  if (kind === "money") {
    const scale = 10 ** minorDigits;
    const whole = Math.floor(value / scale);
    const frac = value % scale;
    const forms = [`${whole}${String(frac).padStart(minorDigits, "0")}`];
    if (frac === 0) forms.push(String(whole));
    return forms;
  }
  if (kind === "percent") {
    const whole = Math.floor(value / 100);
    const frac = value % 100;
    if (frac === 0) return [String(whole), `${whole}0`, `${whole}00`];
    const two = String(frac).padStart(2, "0");
    return [...new Set([`${whole}${two}`, `${whole}${two.replace(/0$/, "")}`])];
  }
  return [String(value)];
}

/** The quote's figures with thousands separators and decimal points joined: "$1,450.00" → 145000. */
function quoteFigures(quote: string): string[] {
  const runs = quote.match(/\d[\d,.\s]*\d|\d/g) ?? [];
  return runs.map((r) => digitsOnly(r.replace(/\s(?=\d{3}\b)/g, "")));
}

const NUMBER_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
  "twenty",
];

function figureInQuote(kind: ValueKind, value: number, quote: string, minorDigits: number) {
  if (kind === "text" || kind === "date") return true;
  const forms = figureForms(kind, value, minorDigits);
  if (quoteFigures(quote).some((run) => forms.includes(run))) return true;
  // Emails often spell small counts: "eight boutonnieres".
  const word = kind === "count" ? NUMBER_WORDS[value] : undefined;
  return word !== undefined && new RegExp(`\\b${word}\\b`, "i").test(quote);
}

export function checkSource(
  source: ExtractedSource | null,
  basis: "stated" | "worked_out",
  parts: readonly EvidencePart[],
  value: { kind: ValueKind; value: string | number; minorDigits?: number },
): { status: EvidenceStatus; why?: string } {
  if (basis === "worked_out") return { status: "worked_out" };
  if (!source) return { status: "not_found", why: "No source was given." };
  const part = parts[source.part - 1];
  if (!part) return { status: "not_found", why: `There is no part ${source.part}.` };
  if (part.imageOnly) return { status: "seen" };
  const quote = normalizeEvidence(source.quote);
  const haystack = normalizeEvidence(
    source.cell && part.cells?.has(source.cell) ? part.cells.get(source.cell)! : part.body,
  );
  const inText = quote.length > 0 && haystack.includes(quote);
  // A sheet quote may span cells: accept it when it appears in the sheet's text as a whole.
  const inSheet = !inText && source.cell !== null && normalizeEvidence(part.body).includes(quote);
  if (!inText && !inSheet)
    return { status: "not_found", why: `Those words aren't on part ${source.part}.` };
  if (
    typeof value.value === "number" &&
    !figureInQuote(value.kind, value.value, source.quote, value.minorDigits ?? 2)
  )
    return { status: "not_found", why: "The figure isn't in the quoted words." };
  return { status: "checked" };
}

// ---------------------------------------------------------------- the whole answer

type Sourced<T> = {
  value: T | null;
  source: ExtractedSource | null;
  basis: "stated" | "worked_out";
};

/**
 * Checks every known value in an answer. Money uses the file's currency's minor digits (2 unless
 * told otherwise, 0 for currencies such as JPY).
 */
export function checkExtraction(
  e: Extraction,
  parts: readonly EvidencePart[],
  minorDigits = 2,
): EvidenceResult[] {
  const out: EvidenceResult[] = [];
  const add = <T extends string | number>(
    path: string,
    label: string,
    kind: ValueKind,
    v: Sourced<T>,
  ) => {
    if (v.value === null) return;
    const r = checkSource(v.source, v.basis, parts, { kind, value: v.value, minorDigits });
    out.push({
      path,
      label,
      kind,
      value: v.value,
      status: r.status,
      part: v.source?.part ?? null,
      cell: v.source?.cell ?? null,
      quote: v.source?.quote ?? null,
      ...(r.why && { why: r.why }),
    });
  };

  add("from.name", "Name", "text", e.from.name);
  add("from.website", "Website", "text", e.from.website);
  add("from.email", "Email", "text", e.from.email);
  add("from.phone", "Phone", "text", e.from.phone);
  add("facts.seatedCapacity", "Seated guests", "count", e.facts.seatedCapacity);
  add("facts.standingCapacity", "Standing guests", "count", e.facts.standingCapacity);
  add("facts.maxGuests", "Most guests allowed", "count", e.facts.maxGuests);
  add("facts.availabilityWords", "Availability, in their words", "text", e.facts.availabilityWords);
  add("facts.endTime", "End time", "text", e.facts.endTime);
  e.facts.spaces.forEach((s, i) => {
    add(`facts.spaces.${i}.name`, "Space", "text", s.name);
    add(`facts.spaces.${i}.seated`, `${s.name.value ?? "Space"}: seated`, "count", s.seated);
    add(`facts.spaces.${i}.standing`, `${s.name.value ?? "Space"}: standing`, "count", s.standing);
  });
  e.inclusions.forEach((inc, i) =>
    add(`inclusions.${i}`, `What's included: ${inc.need}`, "text", {
      value: inc.status,
      source: inc.source,
      basis: inc.basis,
    }),
  );
  e.options.forEach((o, oi) => {
    add(`options.${oi}.title`, "Quote name", "text", o.title);
    add(`options.${oi}.validUntil`, "Valid until", "date", o.validUntil);
    o.lines.forEach((l, li) => {
      const label = `${o.title.value ?? "Quote"}: ${l.description}`;
      const v =
        l.costMode === "percent"
          ? { kind: "percent" as const, value: l.rateBp }
          : { kind: "money" as const, value: l.amountMinor };
      if (v.value !== null) {
        add(`options.${oi}.lines.${li}`, label, v.kind, {
          value: v.value,
          source: l.source,
          basis: l.basis,
        });
      } else {
        add(`options.${oi}.lines.${li}`, label, "text", {
          value: l.description,
          source: l.source,
          basis: l.basis,
        });
      }
      if (l.minQty !== null)
        add(`options.${oi}.lines.${li}.minQty`, `${label}: minimum guests`, "count", {
          value: l.minQty,
          source: l.minQtySource ?? l.source,
          basis: l.basis,
        });
      if (l.quantity !== null)
        add(`options.${oi}.lines.${li}.quantity`, `${label}: quantity`, "count", {
          value: l.quantity,
          source: l.quantitySource ?? l.source,
          basis: l.basis,
        });
    });
  });
  if (e.contract) {
    add("contract.totalMinor", "Contract total", "money", e.contract.totalMinor);
    add("contract.depositMinor", "Deposit", "money", e.contract.depositMinor);
    e.contract.installments.forEach((p, i) => {
      add(`contract.installments.${i}.amountMinor`, `Installment ${i + 1}`, "money", p.amountMinor);
      add(`contract.installments.${i}.dueDate`, `Installment ${i + 1} due`, "date", p.dueDate);
    });
    add("contract.cancellationTerms", "Cancellation terms", "text", e.contract.cancellationTerms);
  }
  if (e.receipt) {
    add("receipt.amountMinor", "Amount paid", "money", e.receipt.amountMinor);
    add("receipt.date", "Date paid", "date", e.receipt.date);
    add("receipt.method", "Method", "text", e.receipt.method);
    add("receipt.last4", "Last four digits", "text", e.receipt.last4);
  }
  return out;
}

/** Whether a value may be prefilled: checked or seen; worked-out money never. */
export function canPrefill(r: EvidenceResult): boolean {
  if (r.status === "checked" || r.status === "seen") return true;
  return r.status === "worked_out" && r.kind !== "money";
}
