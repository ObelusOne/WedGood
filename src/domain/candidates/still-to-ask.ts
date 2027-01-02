/**
 * Still to ask (INTAKE-4, ADR-082): what a comparison still needs from a venue or vendor.
 *
 * Deterministic rules per kind list the questions that matter for comparing. A question closes when
 * its value is saved (a capacity, the wedding date among the free dates, a quote line naming the
 * charge, a per-guest minimum) or when the couple saves an answer, either in words or an explicit
 * "Not charged". No answer means the question is still open: "Not charged" is kept apart from
 * unknown, and an answer in words never becomes a money amount.
 *
 * The questions are copied by the couple into their own reply. Nothing here sends anything.
 */
import { formatDateOnly, isDateOnly, parseDateOnly } from "@/domain/dates/date-only";

export const QUESTION_KEYS = [
  "date",
  "capacity",
  "minimum",
  "service_charge",
  "tax",
  "overtime",
  "travel",
  "deposit",
  "cancellation",
] as const;
export type QuestionKey = (typeof QUESTION_KEYS)[number];

/** Questions answered with an answer row. Capacity and the date close only from their own fields. */
export const ANSWER_KEYS = [
  "minimum",
  "service_charge",
  "tax",
  "overtime",
  "travel",
  "deposit",
  "cancellation",
] as const satisfies readonly QuestionKey[];
export type AnswerKey = (typeof ANSWER_KEYS)[number];

export function isAnswerKey(value: unknown): value is AnswerKey {
  return ANSWER_KEYS.some((k) => k === value);
}

export const MAX_ANSWER = 300;

type Question = {
  label: string;
  /** What an explicit "none" reads as; null when the question can't be answered that way. */
  none: string | null;
};

const QUESTIONS: Record<QuestionKey, Question> = {
  date: { label: "Your date", none: null },
  capacity: { label: "Capacity", none: null },
  minimum: { label: "Minimum", none: "No minimum" },
  service_charge: { label: "Service charge", none: "Not charged" },
  tax: { label: "Tax", none: "Not charged" },
  overtime: { label: "Overtime", none: "Not charged" },
  travel: { label: "Travel or delivery", none: "Not charged" },
  deposit: { label: "Deposit", none: "No deposit" },
  cancellation: { label: "Cancellation", none: null },
};

export function questionLabel(key: QuestionKey): string {
  return QUESTIONS[key].label;
}

/** "Not charged", "No minimum" or "No deposit"; null for cancellation, capacity and the date. */
export function noneLabel(key: QuestionKey): string | null {
  return QUESTIONS[key].none;
}

// ---------------------------------------------------------------- which questions, per kind

const COMMON = ["tax", "deposit", "cancellation"] as const;

/**
 * The questions for each kind, before the common ones. Attire and stationery aren't tied to the
 * wedding date, so their date isn't asked.
 */
const BY_CATEGORY: Record<string, readonly QuestionKey[]> = {
  venue: ["date", "capacity", "minimum", "service_charge", "overtime"],
  caterer: ["date", "minimum", "service_charge", "overtime", "travel"],
  photographer: ["date", "overtime", "travel"],
  videographer: ["date", "overtime", "travel"],
  music: ["date", "overtime", "travel"],
  planner: ["date", "overtime", "travel"],
  florist: ["date", "minimum", "travel"],
  bakery: ["date", "minimum", "travel"],
  rentals: ["date", "minimum", "travel"],
  beauty: ["date", "minimum", "travel"],
  transportation: ["date", "minimum", "service_charge", "overtime"],
  officiant: ["date", "travel"],
  attire: [],
  stationery: [],
  other: ["date"],
};

/** The questions for a kind, in a fixed order. An unknown category asks what "Something else" does. */
export function questionsFor(category: string): QuestionKey[] {
  const own = BY_CATEGORY[category] ?? BY_CATEGORY.other!;
  const wanted = new Set<QuestionKey>([...own, ...COMMON]);
  return QUESTION_KEYS.filter((k) => wanted.has(k));
}

/** The answer rows a kind can have, for the Answer form. */
export function answerKeysFor(category: string): AnswerKey[] {
  return questionsFor(category).filter(isAnswerKey);
}

// ---------------------------------------------------------------- the words to copy

function askText(key: QuestionKey, category: string, weddingDate: string | null): string {
  switch (key) {
    case "date":
      return weddingDate && isDateOnly(weddingDate)
        ? `Are you free on ${formatDateOnly(parseDateOnly(weddingDate), "en-US", {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
          })}?`
        : "Which dates do you have free?";
    case "capacity":
      return "How many guests can it hold, seated and standing?";
    case "minimum":
      return category === "venue" || category === "caterer"
        ? "Is there a minimum spend or guest count?"
        : category === "transportation"
          ? "Is there a minimum number of hours?"
          : "Is there a minimum order or spend?";
    case "service_charge":
      return "Is there a service charge or gratuity, and which costs is it charged on?";
    case "tax":
      return "Is tax added, and on which costs?";
    case "overtime":
      return "What does an extra hour cost if we run over?";
    case "travel":
      return "Are there travel or delivery fees?";
    case "deposit":
      return "How much is the deposit, and when is it due?";
    case "cancellation":
      return "What happens if we cancel or change the date?";
  }
}

// ---------------------------------------------------------------- what closes a question

export type SavedAnswer = {
  question: AnswerKey;
  status: "answered" | "not_charged";
  answer: string | null;
  version: number;
};

export type AskLine = {
  description: string;
  costMode: string;
  minQty: number | null;
};

export type AskFacts = {
  /** "venue" or a vendor category. */
  category: string;
  seatedCapacity: number | null;
  maxGuests: number | null;
  /** The largest seated or standing figure among the venue's spaces, if any. */
  spaceCapacity: number | null;
  weddingDate: string | null;
  /** The dates the record has said it is free (date-only). */
  availableDates: readonly string[];
  availability: "available" | "limited" | "unavailable" | null;
  /** Cost lines of the record's quotes that are still open or booked. */
  quoteLines: readonly AskLine[];
  answers: readonly Pick<SavedAnswer, "question" | "status" | "answer">[];
};

export type ClosedBy = "answer" | "none" | "quote" | "record";

export type AskRow = {
  key: QuestionKey;
  label: string;
  ask: string;
  /** How the question closed, with the words to show; null while it is open. */
  closed: { by: ClosedBy; text: string } | null;
};

/**
 * Words in a quote line that settle a charge. Matched on whole words, case ignored, so "Sales tax"
 * and "Delivery fee" close their questions and "Taxidermy" does not.
 */
const LINE_WORDS: Partial<Record<QuestionKey, RegExp>> = {
  service_charge: /\b(service (charge|fee)s?|gratuit(y|ies)|admin(istrative)? fee)\b/i,
  tax: /\b(tax(es)?|vat|gst|hst)\b/i,
  overtime: /\b(overtime|extra hours?|additional hours?)\b/i,
  travel: /\b(travel|mileage|delivery)\b/i,
  minimum: /\bminimum\b/i,
};

function fromQuote(key: QuestionKey, lines: readonly AskLine[]): string | null {
  if (key === "minimum") {
    const min = lines.find((l) => l.costMode === "per_guest" && l.minQty !== null);
    if (min) return `At least ${min.minQty!.toLocaleString("en-US")} guests (${min.description})`;
  }
  const words = LINE_WORDS[key];
  const line = words ? lines.find((l) => words.test(l.description)) : undefined;
  return line ? `On the quote: ${line.description}` : null;
}

function fromRecord(key: QuestionKey, facts: AskFacts): string | null {
  if (key === "capacity") {
    const parts = [
      facts.seatedCapacity !== null && `Seats ${facts.seatedCapacity.toLocaleString("en-US")}`,
      facts.maxGuests !== null && `up to ${facts.maxGuests.toLocaleString("en-US")} guests`,
    ].filter(Boolean);
    if (parts.length > 0) {
      const text = parts.join(", ");
      return text.charAt(0).toUpperCase() + text.slice(1);
    }
    return facts.spaceCapacity !== null
      ? `Largest space holds ${facts.spaceCapacity.toLocaleString("en-US")}`
      : null;
  }
  if (key === "date") {
    if (facts.availability === "unavailable") return "They said they aren't available";
    if (facts.weddingDate) {
      return facts.availableDates.includes(facts.weddingDate) ? "Free on your date" : null;
    }
    const n = facts.availableDates.length;
    return n > 0 ? `${n} free ${n === 1 ? "date" : "dates"} saved` : null;
  }
  return null;
}

/**
 * Every question for the record's kind, each open or closed with how it closed. A saved answer
 * comes first, then the record's own fields, then its quote lines.
 */
export function stillToAsk(facts: AskFacts): AskRow[] {
  const answers = new Map(facts.answers.map((a) => [a.question, a]));
  return questionsFor(facts.category).map((key): AskRow => {
    const base = {
      key,
      label: QUESTIONS[key].label,
      ask: askText(key, facts.category, facts.weddingDate),
    };
    const saved = isAnswerKey(key) ? answers.get(key) : undefined;
    if (saved?.status === "not_charged" && QUESTIONS[key].none)
      return { ...base, closed: { by: "none", text: QUESTIONS[key].none! } };
    if (saved?.status === "answered" && saved.answer)
      return { ...base, closed: { by: "answer", text: saved.answer } };
    const record = fromRecord(key, facts);
    if (record) return { ...base, closed: { by: "record", text: record } };
    const quote = fromQuote(key, facts.quoteLines);
    if (quote) return { ...base, closed: { by: "quote", text: quote } };
    return { ...base, closed: null };
  });
}

export const openQuestions = (rows: readonly AskRow[]) => rows.filter((r) => r.closed === null);

/**
 * Adds questions a reading says the file leaves open that this kind's rules don't ask (INTAKE-6).
 * A reading only adds questions; it never closes one.
 */
export function withReadingMissing(
  rows: readonly AskRow[],
  missing: readonly QuestionKey[],
  category: string,
  weddingDate: string | null,
): AskRow[] {
  const have = new Set(rows.map((r) => r.key));
  const extra = QUESTION_KEYS.filter((k) => missing.includes(k) && !have.has(k)).map(
    (key): AskRow => ({
      key,
      label: QUESTIONS[key].label,
      ask: askText(key, category, weddingDate),
      closed: null,
    }),
  );
  return [...rows, ...extra];
}

/** The open questions as a numbered plain-text list, to paste into a reply. */
export function questionsText(rows: readonly AskRow[]): string {
  return openQuestions(rows)
    .map((r, i) => `${i + 1}. ${r.ask}`)
    .join("\n");
}

// ---------------------------------------------------------------- answers as typed

export type RawAnswer = { question: string; answer: string; notCharged: boolean };
export type AnswerChange = {
  question: AnswerKey;
  status: "answered" | "not_charged" | null;
  answer: string | null;
};

/**
 * One answer as typed. Blank with nothing ticked is no answer (the question stays open); "Not
 * charged" and words together are refused, so the two are never confused.
 */
export function parseAnswer(
  raw: RawAnswer,
): { ok: true; value: AnswerChange } | { ok: false; error: string } {
  if (!isAnswerKey(raw.question)) return { ok: false, error: "Unknown question." };
  const text = raw.answer.trim().replace(/\s+/g, " ");
  const none = noneLabel(raw.question);
  if (raw.notCharged && none === null) return { ok: false, error: "Write the answer instead." };
  if (raw.notCharged && text !== "")
    return { ok: false, error: `Write the answer or choose ${none}, not both.` };
  if (text.length > MAX_ANSWER)
    return { ok: false, error: `Keep it under ${MAX_ANSWER} characters.` };
  if (raw.notCharged)
    return { ok: true, value: { question: raw.question, status: "not_charged", answer: null } };
  if (text === "")
    return { ok: true, value: { question: raw.question, status: null, answer: null } };
  return { ok: true, value: { question: raw.question, status: "answered", answer: text } };
}

/** The words shown for a saved answer: its text, or "Not charged" and the like. */
export function answerText(a: Pick<SavedAnswer, "question" | "status" | "answer">): string {
  return a.status === "not_charged" ? (noneLabel(a.question) ?? "") : (a.answer ?? "");
}
