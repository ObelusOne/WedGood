/**
 * What a reading fills in on the review screen (INTAKE-6, ADR-082). Pure.
 *
 * - Only values that passed the evidence check (checked), were seen on an image-only page (seen),
 *   or were worked out and aren't money are prefilled. Each keeps its source, so the screen can
 *   say "From page 2" (and highlight the words) or "Seen on page 1, check it".
 * - A value whose words or figure couldn't be found is never prefilled; it goes to Couldn't
 *   confirm with the value and why. A blank stays blank, never zero.
 * - Nothing is saved here: the couple checks the fields and saves once, through the same merge
 *   and the same save as typing by hand (INTAKE-3).
 */
import { MAX_ANSWER, type AnswerKey, type QuestionKey } from "@/domain/candidates/still-to-ask";
import { formatDateOnly } from "@/domain/dates/date-only";
import { endTimeLine } from "@/domain/inclusions/good-to-know";
import type { NeedKey } from "@/domain/inclusions/needs";
import { formatMinor } from "@/domain/money/money";
import {
  contractFlagText,
  contractTerms,
  receiptDetails,
  receiptFlagText,
  type ContractTerms,
  type Figure,
  type ReceiptDetails,
} from "./contract-receipt";
import { canPrefill, type EvidenceResult } from "./evidence";
import type { Extraction } from "./extraction";
import { mapPricing, type PricingNote } from "./pricing-map";
import type { DocumentType, FactKey, RawQuote, RawSpace } from "./review";

export type PrefillSource = {
  part: number;
  cell: string | null;
  quote: string;
  status: "checked" | "seen" | "worked_out";
  /** The text the field was filled with; once it changes, the value is no longer the file's. */
  filled: string;
};

export type RecordGuess = {
  /** `saved:<id>`, `new:venue`, `new:vendor` or `none`. */
  param: string;
  reason: string;
  newName: string;
  newCategory: string;
};

export type Prefill = {
  type: DocumentType;
  typeReason: string;
  record: RecordGuess;
  facts: Partial<Record<FactKey, string>>;
  spaces: RawSpace[];
  inclusions: Partial<Record<NeedKey, { status: string; note: string }>>;
  /**
   * Good to know lines the file gives (ADR-082 amendment): its end time, in its own words. Each
   * line's source is `goodToKnow.<i>` in `sources`.
   */
  goodToKnow: string[];
  quotes: RawQuote[];
  /** Keyed by the form's field path: `facts.seatedCapacity`, `spaces.0.seated`, `quotes.0.lines.1.amount`. */
  sources: Record<string, PrefillSource>;
  couldntConfirm: { label: string; value: string; why: string }[];
  pricingNotes: PricingNote[];
  missing: QuestionKey[];
  instructionsInFile: boolean;
  /** Still to ask answers the file gives: a contract's cancellation terms (INTAKE-7). */
  answers: Partial<Record<AnswerKey, string>>;
  /** A contract's terms or a receipt's details, shown on the review and handed to the next flow. */
  contract: ContractTerms | null;
  receipt: ReceiptDetails | null;
  /** The contract's or receipt's figures as rows, each with a `sources` key. */
  terms: { label: string; value: string; path: string }[];
  termsFlags: string[];
};

const TYPE_OF: Record<Extraction["documentType"]["value"], DocumentType> = {
  brochure: "brochure",
  package_menu: "package_menu",
  quote: "quote",
  contract: "contract",
  receipt: "receipt",
  other_vendor: "other",
  not_vendor: "other",
};

/** The review screen's type for a reading's document type; null for a value it doesn't know. */
export function reviewTypeOf(value: string): DocumentType | null {
  return Object.hasOwn(TYPE_OF, value) ? TYPE_OF[value as keyof typeof TYPE_OF] : null;
}

const FACT_FROM: Partial<Record<FactKey, string>> = {
  seatedCapacity: "facts.seatedCapacity",
  maxGuests: "facts.maxGuests",
  contactWebsite: "from.website",
  generalEmail: "from.email",
};

function shown(e: EvidenceResult, currency: string): string {
  if (e.kind === "money" && typeof e.value === "number") return formatMinor(e.value, currency);
  if (e.kind === "percent" && typeof e.value === "number") return `${e.value / 100}%`;
  return String(e.value);
}

export function prefillFromReading(input: {
  answer: Extraction;
  evidence: readonly EvidenceResult[];
  weddingCurrency: string;
  /** The saved records sent as r1, r2, …, by id. */
  recordIds: readonly string[];
  /** The records that still exist, to guess against. */
  savedIds: ReadonlySet<string>;
  /** The wedding's today, for a receipt dated in the future. */
  today?: string;
}): Prefill {
  const { answer: a, evidence, weddingCurrency } = input;
  const byPath = new Map(evidence.map((e) => [e.path, e]));
  const sources: Record<string, PrefillSource> = {};
  const usable = (path: string): EvidenceResult | null => {
    const e = byPath.get(path);
    return e && canPrefill(e) ? e : null;
  };
  const keep = (field: string, e: EvidenceResult, filled: string) => {
    if (e.part !== null && e.quote !== null && e.status !== "not_found")
      sources[field] = {
        part: e.part,
        cell: e.cell ?? null,
        quote: e.quote,
        status: e.status,
        filled,
      };
  };

  // What it is, and whose.
  const type = TYPE_OF[a.documentType.value];
  const refIndex = a.from.recordRef ? Number(a.from.recordRef.slice(1)) - 1 : -1;
  const savedId = refIndex >= 0 ? input.recordIds[refIndex] : undefined;
  const name = usable("from.name");
  let record: RecordGuess;
  if (a.documentType.value === "not_vendor") {
    record = {
      param: "none",
      reason: "It doesn't look like it's from a venue or vendor.",
      newName: "",
      newCategory: "",
    };
  } else if (savedId && input.savedIds.has(savedId)) {
    record = {
      param: `saved:${savedId}`,
      reason: name
        ? `The file names ${String(name.value)}.`
        : "It matches one of your saved venues and vendors.",
      newName: "",
      newCategory: "",
    };
  } else if (name) {
    const kind = a.from.kind ?? (a.from.category ? "vendor" : "venue");
    record = {
      param: `new:${kind}`,
      reason: `${String(name.value)} isn't among your saved venues and vendors.`,
      newName: String(name.value),
      newCategory: kind === "vendor" ? (a.from.category ?? "") : "",
    };
  } else {
    record = {
      param: "",
      reason: "The file doesn't say who it's from. Choose whose it is.",
      newName: "",
      newCategory: "",
    };
  }

  // Facts.
  const facts: Partial<Record<FactKey, string>> = {};
  for (const [key, path] of Object.entries(FACT_FROM) as [FactKey, string][]) {
    const e = usable(path);
    if (!e) continue;
    facts[key] = String(e.value);
    keep(`facts.${key}`, e, facts[key]);
  }

  // Spaces: a space without a usable name is left out; its sizes only when usable.
  const spaces: RawSpace[] = [];
  a.facts.spaces.forEach((_, i) => {
    const nameE = usable(`facts.spaces.${i}.name`);
    if (!nameE) return;
    const at = spaces.length;
    const seated = usable(`facts.spaces.${i}.seated`);
    const standing = usable(`facts.spaces.${i}.standing`);
    spaces.push({
      name: String(nameE.value),
      seated: seated ? String(seated.value) : "",
      standing: standing ? String(standing.value) : "",
    });
    const space = spaces[at]!;
    keep(`spaces.${at}.name`, nameE, space.name);
    if (seated) keep(`spaces.${at}.seated`, seated, space.seated);
    if (standing) keep(`spaces.${at}.standing`, standing, space.standing);
  });

  // Good to know: the file's end time ("Music must end by 11:00 pm."), when it can be relied on.
  const goodToKnow: string[] = [];
  const endE = usable("facts.endTime");
  if (endE) {
    const line = endTimeLine(String(endE.value), endE.quote);
    if (line) {
      goodToKnow.push(line);
      keep(`goodToKnow.0`, endE, line);
    }
  }

  // What's included.
  const inclusions: Prefill["inclusions"] = {};
  a.inclusions.forEach((inc, i) => {
    const e = usable(`inclusions.${i}`);
    if (!e || inclusions[inc.need]) return;
    inclusions[inc.need] = { status: inc.status, note: inc.note ?? "" };
    keep(`inclusions.${inc.need}`, e, inc.status);
  });

  // Quotes, with every amount, minimum and quantity that wasn't confirmed left blank.
  const pricing = mapPricing(a, weddingCurrency);
  const quotes = pricing.quotes.map((q, qi) => {
    const title = usable(`options.${qi}.title`);
    if (title) keep(`quotes.${qi}.title`, title, q.title);
    return {
      ...q,
      title: title ? q.title : "",
      validUntil: usable(`options.${qi}.validUntil`) ? q.validUntil : "",
      lines: q.lines.map((line, li) => {
        const base = `options.${qi}.lines.${li}`;
        const priced = byPath.get(base);
        const price = usable(base);
        const minQty = usable(`${base}.minQty`);
        const quantity = usable(`${base}.quantity`);
        if (price)
          keep(
            `quotes.${qi}.lines.${li}.${line.costMode === "percent" ? "ratePercent" : "amount"}`,
            price,
            (line.costMode === "percent" ? line.ratePercent : line.amount) ?? "",
          );
        if (minQty) keep(`quotes.${qi}.lines.${li}.minQty`, minQty, line.minQty ?? "");
        if (quantity) keep(`quotes.${qi}.lines.${li}.quantity`, quantity, line.quantity ?? "");
        const moneyConfirmed = price !== null || priced?.kind === "text";
        return {
          ...line,
          amount: moneyConfirmed ? (line.amount ?? "") : "",
          ratePercent: moneyConfirmed ? (line.ratePercent ?? "") : "",
          minQty: minQty ? (line.minQty ?? "") : "",
          quantity: quantity ? (line.quantity ?? "") : "",
        };
      }),
    };
  });

  // A contract's or receipt's figures (INTAKE-7): shown with their sources, never saved from here.
  const contract = contractTerms(a, evidence, weddingCurrency);
  const receipt = receiptDetails(a, evidence, weddingCurrency, {
    today: input.today ?? "9999-12-31",
    owedMinor: null,
  });
  const terms: Prefill["terms"] = [];
  const term = <T>(path: string, label: string, f: Figure<T> | null, value: (v: T) => string) => {
    if (!f) return;
    const shownValue = value(f.value);
    terms.push({ label, value: shownValue, path });
    sources[path] = {
      part: f.source.part,
      cell: f.source.cell,
      quote: f.source.quote,
      status: f.source.seen ? "seen" : "checked",
      filled: shownValue,
    };
  };
  const money = (n: number) => formatMinor(n, weddingCurrency);
  const answers: Prefill["answers"] = {};
  if (contract) {
    term("terms.total", "Total", contract.total, money);
    term("terms.deposit", "Deposit", contract.deposit, money);
    contract.installments.forEach((p, i) => {
      const name = contract.installments.length === 1 ? "Balance" : `Payment ${i + 1}`;
      term(`terms.installments.${i}.amount`, name, p.amount, money);
      if (p.dueOn) term(`terms.installments.${i}.dueOn`, `${name} due`, p.dueOn, formatDateOnly);
      else if (p.rule) terms.push({ label: `${name} due`, value: p.rule, path: "" });
    });
    // Short enough for an answer: it fills Still to ask's cancellation, as typing it would.
    const words = contract.cancellationTerms;
    if (words && words.value.length <= MAX_ANSWER) {
      answers.cancellation = words.value;
      keep("answers.cancellation", byPath.get("contract.cancellationTerms")!, words.value);
    }
  }
  if (receipt) {
    term("terms.amount", "Amount paid", receipt.amount, money);
    term("terms.paidOn", "Date paid", receipt.paidOn, formatDateOnly);
    term("terms.method", "How it was paid", receipt.method, (v) => v);
  }
  const termsFlags = [
    ...(contract?.flags.map((f) => contractFlagText(f, weddingCurrency)) ?? []),
    ...(receipt?.flags.map((f) => receiptFlagText(f, weddingCurrency)) ?? []),
  ];

  const currency = a.currency ?? weddingCurrency;
  const couldntConfirm = evidence
    .filter((e) => !canPrefill(e))
    .map((e) => ({
      label: e.label,
      value: shown(e, currency),
      why:
        e.status === "worked_out"
          ? "Worked out rather than stated, so it isn't filled in."
          : (e.why ?? "Not found in the file."),
    }));

  return {
    type,
    typeReason: a.documentType.reason,
    record,
    facts,
    spaces,
    inclusions,
    goodToKnow,
    quotes,
    sources,
    couldntConfirm,
    pricingNotes: pricing.notes,
    missing: [...a.missing],
    instructionsInFile: a.instructionsInFile,
    answers,
    contract,
    receipt,
    terms,
    termsFlags,
  };
}
