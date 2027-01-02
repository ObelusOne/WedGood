/**
 * The review screen's rules (INTAKE-3, ADR-082): what a file is, whose it is, and how what the
 * couple typed from it merges with what is already saved.
 *
 * - Only empty fields fill. A value that differs from a saved one is a conflict: it is shown beside
 *   the saved value and replaces it only when the couple chooses the file's value.
 * - A blank is unknown. It is left out of the save and never becomes zero.
 * - Package options are separate quotes, kept as alternatives; nothing here adds them together.
 *
 * The same function runs in the browser (the summary before the save) and on the server (the
 * payload), so both agree. The database checks the fill rule again against the record's version.
 */
import { parseEmail, parseSourceUrl, withScheme } from "@/domain/candidates/input";
import {
  categoryLabel,
  isVendorCategory,
  type CandidateKind,
} from "@/domain/candidates/categories";
import {
  inclusionStatusLabel,
  isInclusionStatus,
  isNeedKey,
  needLabel,
  type InclusionStatus,
  type NeedKey,
} from "@/domain/inclusions/needs";
import { GOOD_TO_KNOW_LIMIT, parseGoodToKnow } from "@/domain/inclusions/good-to-know";
import {
  answerKeysFor,
  answerText,
  parseAnswer,
  questionLabel,
  type AnswerKey,
  type RawAnswer,
  type SavedAnswer,
} from "@/domain/candidates/still-to-ask";
import {
  MAX_LINES,
  parseLineInput,
  parseProposalInput,
  type LineField,
  type LineInput,
} from "@/domain/proposals/input";

// ---------------------------------------------------------------- what it is

export const DOCUMENT_TYPES = [
  { value: "brochure", label: "Brochure", hint: "Facts, spaces and what's included" },
  { value: "package_menu", label: "Package menu", hint: "Each package becomes its own quote" },
  { value: "quote", label: "Quote", hint: "One quote with its costs" },
  { value: "contract", label: "Contract", hint: "Keep it and record the booking" },
  { value: "receipt", label: "Receipt", hint: "Keep it and record the payment" },
  { value: "other", label: "Something else", hint: "Keep the file with the record" },
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number]["value"];

export function isDocumentType(value: unknown): value is DocumentType {
  return DOCUMENT_TYPES.some((t) => t.value === value);
}

export function documentTypeLabel(type: DocumentType): string {
  return DOCUMENT_TYPES.find((t) => t.value === type)!.label;
}

/** Types that save details, so they need a record. */
export function typeNeedsRecord(type: DocumentType): boolean {
  return type !== "other";
}

export const MAX_PACKAGE_OPTIONS = 10;
export const MAX_REVIEW_SPACES = 30;
export const MAX_SPACE_NAME = 80;
export const MAX_SPACE_CAPACITY = 100_000;
export const MAX_INCLUSION_NOTE = 300;

// ---------------------------------------------------------------- whose it is

export type ReviewRecord =
  | { mode: "saved"; id: string }
  | { mode: "new"; kind: CandidateKind; category: string; name: string }
  | { mode: "none" };

// ---------------------------------------------------------------- facts

export const FACT_FIELDS = [
  {
    key: "seatedCapacity",
    column: "seated_capacity",
    label: "Seated guests",
    venueOnly: true,
    kind: "count",
  },
  {
    key: "ceremonyCapacity",
    column: "ceremony_capacity",
    label: "Ceremony guests",
    venueOnly: true,
    kind: "count",
  },
  {
    key: "maxGuests",
    column: "max_guests",
    label: "Most guests allowed",
    venueOnly: true,
    kind: "count",
  },
  {
    key: "pricingDisplay",
    column: "pricing_display",
    label: "Pricing in their words",
    venueOnly: false,
    kind: "text",
  },
  {
    key: "contactWebsite",
    column: "contact_website",
    label: "Website",
    venueOnly: false,
    kind: "url",
  },
  { key: "generalEmail", column: "general_email", label: "Email", venueOnly: false, kind: "email" },
  {
    key: "contactName",
    column: "contact_name",
    label: "Contact name",
    venueOnly: false,
    kind: "text",
  },
  {
    key: "contactEmail",
    column: "contact_email",
    label: "Contact email",
    venueOnly: false,
    kind: "email",
  },
] as const;
export type FactKey = (typeof FACT_FIELDS)[number]["key"];
export type FactValue = string | number;
export type SavedFacts = Record<FactKey, FactValue | null>;

const FACT_MAX_TEXT: Partial<Record<FactKey, number>> = { pricingDisplay: 200, contactName: 120 };

export function factFieldsFor(kind: CandidateKind) {
  return FACT_FIELDS.filter((f) => kind === "venue" || !f.venueOnly);
}

export const EMPTY_FACTS: SavedFacts = {
  seatedCapacity: null,
  ceremonyCapacity: null,
  maxGuests: null,
  pricingDisplay: null,
  contactWebsite: null,
  generalEmail: null,
  contactName: null,
  contactEmail: null,
};

type Parsed<T> = { ok: true; value: T | null } | { ok: false; error: string };

function parseCount(raw: string, max = MAX_SPACE_CAPACITY): Parsed<number> {
  const t = raw.trim().replace(/,/g, "");
  if (t === "") return { ok: true, value: null };
  if (!/^\d{1,6}$/.test(t) || Number(t) < 1 || Number(t) > max)
    return { ok: false, error: "Enter a whole number, or leave it blank." };
  return { ok: true, value: Number(t) };
}

/** One fact as typed: blank is unknown (null), never zero. */
export function parseFact(key: FactKey, raw: string): Parsed<FactValue> {
  const field = FACT_FIELDS.find((f) => f.key === key)!;
  const text = raw.trim().replace(/\s+/g, " ");
  if (text === "") return { ok: true, value: null };
  switch (field.kind) {
    case "count":
      return parseCount(text);
    case "email": {
      const email = parseEmail(text);
      return email
        ? { ok: true, value: email }
        : { ok: false, error: "Enter an email like hello@example.com." };
    }
    case "url": {
      const url = parseSourceUrl(withScheme(text));
      return url
        ? { ok: true, value: url }
        : { ok: false, error: "Enter a web address like https://example.com." };
    }
    case "text": {
      const max = FACT_MAX_TEXT[key] ?? 200;
      return text.length > max
        ? { ok: false, error: `Use ${max} characters or fewer.` }
        : { ok: true, value: text };
    }
  }
}

/**
 * - `unknown`: the file gives nothing; nothing is written.
 * - `fill`: the saved field is empty; the file's value fills it.
 * - `same`: both say the same; nothing is written.
 * - `conflict`: they differ and the saved value is kept.
 * - `replace`: they differ and the couple chose the file's value.
 */
export type FieldOutcome = "unknown" | "fill" | "same" | "conflict" | "replace";

export type FieldPlan<T> = { saved: T | null; proposed: T | null; outcome: FieldOutcome };

function sameValue(a: FactValue, b: FactValue): boolean {
  return typeof a === "string" && typeof b === "string"
    ? a.trim().replace(/\s+/g, " ").toLocaleLowerCase() ===
        b.trim().replace(/\s+/g, " ").toLocaleLowerCase()
    : a === b;
}

/** How one field merges: see `FieldOutcome`. */
export function mergeField<T extends FactValue>(
  saved: T | null,
  proposed: T | null,
  useFile: boolean,
): FieldPlan<T> {
  if (proposed === null) return { saved, proposed, outcome: "unknown" };
  if (saved === null) return { saved, proposed, outcome: "fill" };
  if (sameValue(saved, proposed)) return { saved, proposed, outcome: "same" };
  return { saved, proposed, outcome: useFile ? "replace" : "conflict" };
}

/** True when the field is written by the save. */
export const writes = (outcome: FieldOutcome) => outcome === "fill" || outcome === "replace";

// ---------------------------------------------------------------- spaces

export type SavedSpace = {
  id: string;
  name: string;
  seated: number | null;
  standing: number | null;
  version: number;
};
export type RawSpace = { name: string; seated: string; standing: string };

export type SpacePlan = {
  index: number;
  name: string;
  /** The saved space with the same name, whose empty capacities fill; null adds a new space. */
  match: SavedSpace | null;
  seated: FieldPlan<number>;
  standing: FieldPlan<number>;
};

const spaceKey = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase();

// ---------------------------------------------------------------- What's included

export type SavedInclusion = {
  need: NeedKey;
  status: InclusionStatus;
  note: string | null;
  version: number;
};
/** `evidence`: the file's words for the need, while it still holds what a reading gave. */
export type RawInclusion = { need: string; status: string; note: string; evidence?: string };

export type InclusionPlan = {
  need: NeedKey;
  status: InclusionStatus;
  note: string | null;
  /** The file's words it rests on, kept with the need ("From their brochure"). */
  evidence: string | null;
  saved: SavedInclusion | null;
  outcome: Exclude<FieldOutcome, "unknown">;
};

// ---------------------------------------------------------------- Good to know (ADR-082 amendment)

/** A rule or limit from the file; `evidence` is the file's words, from a reading. */
export type RawGoodToKnow = { body: string; evidence?: string };

export type GoodToKnowPlan = {
  body: string;
  evidence: string | null;
  /** "same": the record already lists the same words, which stay as they are. */
  outcome: "add" | "same";
};

// ---------------------------------------------------------------- quotes

/** A cost line as typed. `includedIn` is the position of an earlier line in the same option. */
export type RawQuoteLine = Partial<Record<Exclude<LineField, "includedIn">, string>> & {
  includedIn?: string;
};
export type RawQuote = {
  title: string;
  validUntil: string;
  notes: string;
  lines: RawQuoteLine[];
};
export type QuoteLinePlan = Omit<LineInput, "includedInLineId"> & { includedIn: number | null };
export type QuotePlan = {
  title: string;
  validUntil: string | null;
  notes: string | null;
  lines: QuoteLinePlan[];
};

// A stand-in id so the shared line parser accepts an "included" line; the real link is by position.
const POSITION_ID = "00000000-0000-4000-8000-000000000000";

const blankLine = (l: RawQuoteLine) =>
  [l.description, l.amount, l.quantity, l.minQty, l.maxQty, l.ratePercent, l.evidence].every(
    (v) => (v ?? "").trim() === "",
  ) && (l.costMode ?? "fixed") !== "included";

// ---------------------------------------------------------------- the whole review

export type ReviewInput = {
  type: DocumentType;
  record: ReviewRecord;
  facts: Partial<Record<FactKey, string>>;
  spaces: RawSpace[];
  inclusions: RawInclusion[];
  quotes: RawQuote[];
  /** Still to ask answers the file gives (INTAKE-4); blank ones are left out. */
  answers?: RawAnswer[];
  /** Rules and limits from the file, for a brochure, quote or package menu with a record. */
  goodToKnow?: RawGoodToKnow[];
  /** Conflicts where the couple chose the file's value: `fact:<key>`, `space:<id>:seated`, `need:<key>`. */
  useFile: string[];
};

/** What is saved now for the chosen record; a new record starts empty. */
export type SavedState = {
  kind: CandidateKind;
  /** "venue" or the vendor category, which decides the Still to ask questions. */
  category: string;
  name: string;
  facts: SavedFacts;
  spaces: SavedSpace[];
  inclusions: SavedInclusion[];
  answers: SavedAnswer[];
  /** The record's Good to know lines, as saved. */
  goodToKnow: string[];
};

/** An answer from the file: fills a question with no saved answer; a saved one is kept. */
export type AnswerPlan = {
  question: AnswerKey;
  status: "answered" | "not_charged";
  answer: string | null;
  saved: SavedAnswer | null;
  outcome: "fill" | "conflict";
};

export type ReviewPlan = {
  type: DocumentType;
  record: ReviewRecord;
  kind: CandidateKind | null;
  recordName: string | null;
  facts: { key: FactKey; label: string; plan: FieldPlan<FactValue> }[];
  spaces: SpacePlan[];
  inclusions: InclusionPlan[];
  quotes: QuotePlan[];
  answers: AnswerPlan[];
  goodToKnow: GoodToKnowPlan[];
};

export type ReviewErrors = Record<string, string>;

export type ReviewResult =
  { ok: true; plan: ReviewPlan } | { ok: false; errors: ReviewErrors; message: string };

export function emptySavedState(
  kind: CandidateKind,
  name: string,
  category: string = kind === "venue" ? "venue" : "other",
): SavedState {
  return {
    kind,
    category: kind === "venue" ? "venue" : category,
    name,
    facts: { ...EMPTY_FACTS },
    spaces: [],
    inclusions: [],
    answers: [],
    goodToKnow: [],
  };
}

/**
 * Validates what the couple typed and merges it with the saved state. Errors are keyed by a path
 * such as `facts.seatedCapacity`, `spaces.0.name` or `quotes.1.lines.2.amount`, so the form can
 * show each beside its field.
 */
export function planReview(
  input: ReviewInput,
  saved: SavedState | null,
  currency: string,
): ReviewResult {
  const errors: ReviewErrors = {};
  const useFile = new Set(input.useFile);
  const record = input.record;

  if (record.mode === "new") {
    const name = record.name.trim().replace(/\s+/g, " ");
    if (name === "") errors["record.name"] = "Give it a name.";
    else if (name.length > 160) errors["record.name"] = "Keep the name under 160 characters.";
    if (record.kind === "vendor" && !isVendorCategory(record.category))
      errors["record.category"] = "Choose what kind of vendor this is.";
  }
  if (record.mode === "none" && typeNeedsRecord(input.type)) {
    errors.record = "Choose whose it is, or someone new, to save details from it.";
  }
  if (record.mode !== "none" && saved === null) {
    errors.record = "That record is no longer available. Choose another.";
  }
  const state = record.mode === "none" ? null : saved;
  const kind = state?.kind ?? null;

  // Facts, spaces and What's included come from a brochure only.
  const facts: ReviewPlan["facts"] = [];
  const spaces: SpacePlan[] = [];
  const inclusions: InclusionPlan[] = [];
  if (input.type === "brochure" && state) {
    for (const field of factFieldsFor(state.kind)) {
      const parsed = parseFact(field.key, input.facts[field.key] ?? "");
      if (!parsed.ok) {
        errors[`facts.${field.key}`] = parsed.error;
        continue;
      }
      facts.push({
        key: field.key,
        label: field.label,
        plan: mergeField(state.facts[field.key], parsed.value, useFile.has(`fact:${field.key}`)),
      });
    }

    if (state.kind === "venue") {
      const byName = new Map(state.spaces.map((s) => [spaceKey(s.name), s]));
      const seen = new Set<string>();
      input.spaces.forEach((raw, index) => {
        const name = raw.name.trim().replace(/\s+/g, " ");
        const seated = parseCount(raw.seated);
        const standing = parseCount(raw.standing);
        if (
          name === "" &&
          seated.ok &&
          seated.value === null &&
          standing.ok &&
          standing.value === null
        )
          return;
        if (name === "") errors[`spaces.${index}.name`] = "Give the space a name.";
        else if (name.length > MAX_SPACE_NAME)
          errors[`spaces.${index}.name`] = `Use ${MAX_SPACE_NAME} characters or fewer.`;
        else if (seen.has(spaceKey(name)))
          errors[`spaces.${index}.name`] = "This space is listed twice.";
        seen.add(spaceKey(name));
        if (!seated.ok) errors[`spaces.${index}.seated`] = seated.error;
        if (!standing.ok) errors[`spaces.${index}.standing`] = standing.error;
        if (!seated.ok || !standing.ok || name === "") return;
        const match = byName.get(spaceKey(name)) ?? null;
        spaces.push({
          index,
          name,
          match,
          seated: mergeField(
            match?.seated ?? null,
            seated.value,
            !!match && useFile.has(`space:${match.id}:seated`),
          ),
          standing: mergeField(
            match?.standing ?? null,
            standing.value,
            !!match && useFile.has(`space:${match.id}:standing`),
          ),
        });
      });
      const added = spaces.filter((s) => s.match === null).length;
      if (added + state.spaces.length > MAX_REVIEW_SPACES)
        errors.spaces = `A venue can have up to ${MAX_REVIEW_SPACES} spaces.`;
    }

    const savedByNeed = new Map(state.inclusions.map((i) => [i.need, i]));
    const needsSeen = new Set<string>();
    for (const raw of input.inclusions) {
      if (raw.status === "") continue;
      if (!isNeedKey(raw.need) || !isInclusionStatus(raw.status) || needsSeen.has(raw.need)) {
        errors[`inclusions.${raw.need}`] = "Choose one of the options.";
        continue;
      }
      needsSeen.add(raw.need);
      const note = raw.note.trim().replace(/\s+/g, " ");
      if (note.length > MAX_INCLUSION_NOTE) {
        errors[`inclusions.${raw.need}`] = `Keep the note under ${MAX_INCLUSION_NOTE} characters.`;
        continue;
      }
      const prior = savedByNeed.get(raw.need) ?? null;
      const proposedNote = note === "" ? null : note;
      const evidence = (raw.evidence ?? "").trim().slice(0, MAX_INCLUSION_NOTE) || null;
      let outcome: InclusionPlan["outcome"];
      if (!prior) outcome = "fill";
      else if (
        prior.status === raw.status &&
        (proposedNote === null || prior.note === proposedNote)
      )
        outcome = "same";
      else if (prior.status === raw.status && prior.note === null) outcome = "fill";
      else outcome = useFile.has(`need:${raw.need}`) ? "replace" : "conflict";
      inclusions.push({
        need: raw.need,
        status: raw.status,
        // Replacing keeps the saved note when the file gives none.
        note: proposedNote ?? prior?.note ?? null,
        evidence,
        saved: prior,
        outcome,
      });
    }
  }

  // Quotes: one for a quote, one or more alternatives for a package menu.
  const quotes: QuotePlan[] = [];
  if ((input.type === "quote" || input.type === "package_menu") && state) {
    const wanted = input.type === "quote" ? input.quotes.slice(0, 1) : input.quotes;
    if (wanted.length === 0) errors.quotes = "Add at least one package.";
    if (wanted.length > MAX_PACKAGE_OPTIONS)
      errors.quotes = `Add up to ${MAX_PACKAGE_OPTIONS} packages from one menu.`;
    wanted.forEach((raw, q) => {
      const head = parseProposalInput({
        title: raw.title,
        validUntil: raw.validUntil,
        notes: raw.notes,
      });
      if (!head.ok) {
        for (const [field, message] of Object.entries(head.errors))
          errors[`quotes.${q}.${field}`] = message;
      }
      const kept: { raw: RawQuoteLine; at: number }[] = [];
      raw.lines.forEach((line, at) => {
        if (!blankLine(line)) kept.push({ raw: line, at });
      });
      if (kept.length > MAX_LINES)
        errors[`quotes.${q}.lines`] = `A quote can have up to ${MAX_LINES} costs.`;
      const position = new Map(kept.map((k, i) => [k.at, i]));
      const lines: QuoteLinePlan[] = [];
      kept.forEach(({ raw: line, at }, i) => {
        const included = (line.costMode ?? "") === "included";
        const parentAt = Number.parseInt(line.includedIn ?? "", 10);
        const parent =
          included && Number.isInteger(parentAt) ? (position.get(parentAt) ?? null) : null;
        const parsed = parseLineInput(currency, {
          ...line,
          includedIn: included && parent !== null ? POSITION_ID : "",
        });
        if (!parsed.ok) {
          for (const [field, message] of Object.entries(parsed.errors))
            errors[`quotes.${q}.lines.${at}.${field}`] = message;
          return;
        }
        if (included) {
          const parentLine = parent === null ? undefined : kept[parent];
          const parentMode = parentLine?.raw.costMode ?? "fixed";
          if (
            parent === null ||
            parent >= i ||
            parentMode === "included" ||
            parentMode === "percent"
          ) {
            errors[`quotes.${q}.lines.${at}.includedIn`] = "Choose a cost above that covers this.";
            return;
          }
        }
        const v = parsed.value;
        lines.push({
          description: v.description,
          costMode: v.costMode,
          amountMinor: v.amountMinor,
          quantity: v.quantity,
          minQty: v.minQty,
          maxQty: v.maxQty,
          rateBp: v.rateBp,
          percentBase: v.percentBase,
          required: v.required,
          certainty: v.certainty,
          evidence: v.evidence,
          need: v.need,
          includedIn: included ? parent : null,
        });
      });
      if (head.ok) {
        quotes.push({
          title: head.value.title,
          validUntil: head.value.validUntil,
          notes: head.value.notes,
          lines,
        });
      }
    });
  }

  // Still to ask answers, for any type with a record. A question already answered keeps its answer.
  const answers: AnswerPlan[] = [];
  if (state) {
    const asked = new Set<string>(answerKeysFor(state.category));
    const savedAnswers = new Map(state.answers.map((a) => [a.question, a]));
    const seen = new Set<string>();
    for (const raw of input.answers ?? []) {
      const parsed = parseAnswer(raw);
      if (!parsed.ok) {
        errors[`answers.${raw.question}`] = parsed.error;
        continue;
      }
      const { question, status, answer } = parsed.value;
      if (status === null) continue;
      if (!asked.has(question) || seen.has(question)) {
        errors[`answers.${question}`] = "This question isn't asked here.";
        continue;
      }
      seen.add(question);
      const saved = savedAnswers.get(question) ?? null;
      answers.push({ question, status, answer, saved, outcome: saved ? "conflict" : "fill" });
    }
  }

  // Good to know: rules and limits, for a file that adds details to a record.
  const goodToKnow: GoodToKnowPlan[] = [];
  if (
    (input.type === "brochure" || input.type === "quote" || input.type === "package_menu") &&
    state
  ) {
    const seen = new Set(state.goodToKnow.map((b) => b.toLocaleLowerCase("en-US")));
    const typed = new Set<string>();
    (input.goodToKnow ?? []).forEach((raw, i) => {
      if (raw.body.trim() === "") return;
      const parsed = parseGoodToKnow(raw.body);
      if (!parsed.ok) {
        errors[`goodToKnow.${i}`] = parsed.error;
        return;
      }
      const key = parsed.value.toLocaleLowerCase("en-US");
      if (typed.has(key)) return;
      typed.add(key);
      goodToKnow.push({
        body: parsed.value,
        evidence: (raw.evidence ?? "").trim().slice(0, 300) || null,
        outcome: seen.has(key) ? "same" : "add",
      });
    });
    const adding = goodToKnow.filter((g) => g.outcome === "add").length;
    if (adding > 0 && state.goodToKnow.length + adding > GOOD_TO_KNOW_LIMIT)
      errors.goodToKnow = `A record can list up to ${GOOD_TO_KNOW_LIMIT} things in Good to know.`;
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors, message: "Please check the highlighted details." };
  }
  return {
    ok: true,
    plan: {
      type: input.type,
      record,
      kind,
      recordName:
        record.mode === "new" ? record.name.trim().replace(/\s+/g, " ") : (state?.name ?? null),
      facts,
      spaces,
      inclusions,
      quotes,
      answers,
      goodToKnow,
    },
  };
}

// ---------------------------------------------------------------- payload for the database

type FieldChange = { value: FactValue; mode: "fill" | "replace" };
const change = <T extends FactValue>(p: FieldPlan<T>): FieldChange | undefined =>
  writes(p.outcome) && p.proposed !== null
    ? { value: p.proposed, mode: p.outcome === "fill" ? "fill" : "replace" }
    : undefined;

/** The JSON `apply_intake_review` takes. Only written fields are sent, so unknown stays null. */
export function reviewPayload(plan: ReviewPlan) {
  const facts: Record<string, FieldChange> = {};
  for (const f of plan.facts) {
    const c = change(f.plan);
    if (c) facts[FACT_FIELDS.find((x) => x.key === f.key)!.column] = c;
  }
  type SpaceChange =
    | { name: string; seated: number | null; standing: number | null }
    | { id: string; version: number; seated?: FieldChange; standing?: FieldChange };
  const spaces = plan.spaces.flatMap((s): SpaceChange[] => {
    if (!s.match)
      return [{ name: s.name, seated: s.seated.proposed, standing: s.standing.proposed }];
    const seated = change(s.seated);
    const standing = change(s.standing);
    if (!seated && !standing) return [];
    return [
      {
        id: s.match.id,
        version: s.match.version,
        ...(seated && { seated }),
        ...(standing && { standing }),
      },
    ];
  });
  const inclusions = plan.inclusions
    .filter((i) => writes(i.outcome))
    .map((i) => ({
      need: i.need,
      status: i.status,
      note: i.note,
      mode: i.outcome === "fill" ? "fill" : "replace",
      version: i.saved?.version ?? 0,
      ...(i.evidence !== null && { evidence: i.evidence }),
    }));
  const record =
    plan.record.mode === "new"
      ? {
          mode: "new",
          kind: plan.record.kind,
          category: plan.record.kind === "venue" ? "venue" : plan.record.category,
          name: plan.recordName,
        }
      : plan.record;
  return {
    type: plan.type,
    record,
    facts,
    spaces,
    inclusions,
    answers: plan.answers
      .filter((a) => a.outcome === "fill")
      .map((a) => ({ question: a.question, status: a.status, answer: a.answer })),
    goodToKnow: plan.goodToKnow
      .filter((g) => g.outcome === "add")
      .map((g) => ({ body: g.body, evidence: g.evidence })),
    quotes: plan.quotes.map((q) => ({
      title: q.title,
      validUntil: q.validUntil,
      notes: q.notes,
      lines: q.lines.map((l) => ({
        description: l.description,
        costMode: l.costMode,
        amountMinor: l.amountMinor,
        quantity: l.quantity,
        minQty: l.minQty,
        maxQty: l.maxQty,
        rateBp: l.rateBp,
        percentBase: l.percentBase,
        required: l.required,
        certainty: l.certainty,
        includedIn: l.includedIn,
        evidence: l.evidence,
        need: l.need,
      })),
    })),
  };
}

// ---------------------------------------------------------------- the summary before the save

export type SummaryLine = { tone: "change" | "kept"; text: string };

function show(key: FactKey, value: FactValue): string {
  return typeof value === "number"
    ? value.toLocaleString("en-US")
    : key === "contactWebsite"
      ? value.replace(/^https?:\/\//, "").replace(/\/$/, "")
      : value;
}

const quoted = (s: string) => `“${s}”`;

function lineCount(lines: QuoteLinePlan[]): string {
  const unknown = lines.filter(
    (l) =>
      (l.costMode === "fixed" || l.costMode === "per_guest" || l.costMode === "quantity") &&
      l.amountMinor === null,
  ).length;
  const costs = `${lines.length} ${lines.length === 1 ? "cost" : "costs"}`;
  return unknown === 0 ? costs : `${costs}, ${unknown} without a figure yet`;
}

/**
 * Every change the save makes, in plain words, plus the saved values it keeps. Nothing is totalled
 * across package options, and a blank is never described as zero.
 */
export function reviewSummary(plan: ReviewPlan, context: { hasBooking: boolean }): SummaryLine[] {
  const out: SummaryLine[] = [];
  const push = (text: string, tone: SummaryLine["tone"] = "change") => out.push({ tone, text });
  const name = plan.recordName ?? "";

  if (plan.record.mode === "new") {
    push(
      plan.record.kind === "venue"
        ? `Adds the venue ${quoted(name)}.`
        : `Adds the vendor ${quoted(name)} (${categoryLabel(plan.record.category)}).`,
    );
  }
  for (const f of plan.facts) {
    const { saved, proposed, outcome } = f.plan;
    if (proposed === null) continue;
    if (outcome === "fill") push(`${f.label}: ${show(f.key, proposed)}.`);
    if (outcome === "replace" && saved !== null)
      push(`${f.label}: ${show(f.key, proposed)}, replacing ${show(f.key, saved)}.`);
    if (outcome === "conflict" && saved !== null)
      push(
        `Keeps ${f.label.toLocaleLowerCase()} as ${show(f.key, saved)}; the file says ${show(f.key, proposed)}.`,
        "kept",
      );
  }
  for (const s of plan.spaces) {
    const sizes = (p: { seated: number | null; standing: number | null }) =>
      [p.seated !== null && `${p.seated} seated`, p.standing !== null && `${p.standing} standing`]
        .filter(Boolean)
        .join(", ");
    if (!s.match) {
      const size = sizes({ seated: s.seated.proposed, standing: s.standing.proposed });
      push(`Adds the space ${quoted(s.name)}${size ? ` (${size})` : ""}.`);
      continue;
    }
    for (const [label, p] of [
      ["seated", s.seated],
      ["standing", s.standing],
    ] as const) {
      if (p.proposed === null) continue;
      if (p.outcome === "fill") push(`${s.match.name}: ${p.proposed} ${label}.`);
      if (p.outcome === "replace")
        push(`${s.match.name}: ${p.proposed} ${label}, replacing ${p.saved}.`);
      if (p.outcome === "conflict")
        push(`Keeps ${s.match.name} at ${p.saved} ${label}; the file says ${p.proposed}.`, "kept");
    }
  }
  for (const i of plan.inclusions) {
    const label = needLabel(i.need);
    const status = inclusionStatusLabel(i.status);
    if (i.outcome === "fill")
      push(
        i.saved
          ? `${label}: adds the note ${quoted(i.note ?? "")}.`
          : `${label}: ${status}${i.note ? ` (${i.note})` : ""}.`,
      );
    if (i.outcome === "replace" && i.saved)
      push(`${label}: ${status}, replacing ${inclusionStatusLabel(i.saved.status)}.`);
    if (i.outcome === "conflict" && i.saved)
      push(
        `Keeps ${label} as ${inclusionStatusLabel(i.saved.status)}; the file says ${status}.`,
        "kept",
      );
  }
  for (const g of plan.goodToKnow) {
    if (g.outcome === "add") push(`Good to know: ${g.body}`);
    else push(`Good to know already has ${quoted(g.body)}.`, "kept");
  }
  if (plan.type === "package_menu") {
    push(
      `Adds ${plan.quotes.length} ${plan.quotes.length === 1 ? "package" : "packages"} as separate quotes to compare, never added together.`,
    );
  }
  for (const q of plan.quotes) push(`Quote ${quoted(q.title)}: ${lineCount(q.lines)}.`);
  for (const a of plan.answers) {
    const label = questionLabel(a.question);
    if (a.outcome === "fill") push(`Still to ask, ${label.toLocaleLowerCase()}: ${answerText(a)}.`);
    else if (a.saved)
      push(
        `Keeps the saved answer for ${label.toLocaleLowerCase()}: ${answerText(a.saved)}.`,
        "kept",
      );
  }
  if (plan.record.mode !== "none")
    push(`Keeps the file with ${name}${plan.quotes.length > 0 ? " and its quotes" : ""}.`);
  if (plan.type === "contract")
    push("Then opens Record a booking, which asks you to confirm before anything is booked.");
  if (plan.type === "receipt")
    push(
      context.hasBooking
        ? "Then opens Record a payment on the booking, which you confirm there."
        : `Then opens Record a booking: ${name} has no booking to pay yet.`,
    );
  push("Marks this item as done.");
  return out;
}
