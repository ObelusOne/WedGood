/**
 * A contract's and a receipt's figures, prepared for the existing booking and payment flows
 * (INTAKE-7, ADR-082). Pure.
 *
 * - Only figures that passed the evidence check (checked, or seen on a picture-only page) are
 *   used. A figure worked out rather than stated, a figure in another currency and a figure whose
 *   words weren't found are never filled in; they are listed with the reason.
 * - Nothing here books, signs or pays. The result fills fields the couple reviews, and the existing
 *   Record a booking and Record a payment flows keep their own confirmation.
 * - A contract's deposit goes into the schedule as money due, never as money paid. The date signed
 *   is never filled in: a signature seen on the file is a fact about the file, not a record that
 *   the couple signed.
 * - A receipt keeps at most the last four digits of a card or account number. Longer runs of digits
 *   in the method's words are removed.
 */
import { formatDateOnly, isDateOnly, type DateOnly } from "@/domain/dates/date-only";
import { INSTALLMENT_ROWS } from "@/domain/ledger/input";
import { formatMinor } from "@/domain/money/money";
import { minorToMajorInput } from "@/domain/wedding/settings";
import { canPrefill, type EvidenceResult } from "./evidence";
import type { Extraction } from "./extraction";

export type FigureSource = {
  part: number;
  cell: string | null;
  quote: string;
  /** Seen on a page that is only a picture: check it. */
  seen: boolean;
};

export type Figure<T> = { value: T; source: FigureSource };

export type ContractFlag =
  | { kind: "doesnt_add_up"; scheduledMinor: number; totalMinor: number }
  | { kind: "amount_missing"; index: number }
  | { kind: "date_by_rule"; index: number; rule: string }
  | { kind: "other_currency"; currency: string }
  | { kind: "too_many_payments"; count: number; rows: number };

export type ContractTerms = {
  total: Figure<number> | null;
  deposit: Figure<number> | null;
  installments: {
    amount: Figure<number> | null;
    dueOn: Figure<DateOnly> | null;
    /** The file's words for when it is due, when it gives a rule rather than a date. */
    rule: string | null;
  }[];
  cancellationTerms: Figure<string> | null;
  /** What the file shows, never whether the couple signed: seen, an empty line, or not said. */
  signature: "seen" | "empty" | "not_said";
  flags: ContractFlag[];
};

export type ReceiptFlag =
  | { kind: "other_currency"; currency: string }
  | { kind: "future_date"; date: DateOnly }
  | { kind: "more_than_owed"; amountMinor: number; owedMinor: number }
  | { kind: "nothing_owed"; amountMinor: number };

export type ReceiptDetails = {
  amount: Figure<number> | null;
  paidOn: Figure<DateOnly> | null;
  /** "Visa ending 4242": the method's words without long numbers, and at most the last four. */
  method: Figure<string> | null;
  last4: string | null;
  flags: ReceiptFlag[];
};

/**
 * Removes any run of five or more digits (spaces and dashes between them count as one run). Dots
 * and commas end a run, so an amount such as $1,200.00 is never read as a number to remove.
 */
export function withoutLongNumbers(text: string): string {
  return text
    .replace(/\d(?:[ \-–]?\d){4,}/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** The method label a payment gets: the card or method name, and "ending 1234" at most. */
export function methodLabel(method: string | null, last4: string | null): string {
  const digits = last4 !== null && /^\d{4}$/.test(last4) ? last4 : null;
  // Masks ("**** 4242", "xxxx") and any group of four digits go; only `last4` comes back, once.
  let words = withoutLongNumbers(method ?? "")
    .replace(/[*xX•·#]{2,}/g, " ")
    .replace(/\b\d{4}\b/g, " ")
    .replace(/\b(?:ending(?:\s+in)?|ends\s+in|last\s+four(?:\s+digits)?)\b/gi, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/[\s,:;-]+$/, "")
    .trim();
  if (words.length > 44) words = words.slice(0, 44).trim();
  if (digits) return words === "" ? `Ending ${digits}` : `${words} ending ${digits}`;
  return words;
}

function figureFrom<T>(e: EvidenceResult | undefined, value: T): Figure<T> | null {
  if (!e || !canPrefill(e) || e.status === "worked_out") return null;
  if (e.part === null || e.quote === null) return null;
  return {
    value,
    source: { part: e.part, cell: e.cell ?? null, quote: e.quote, seen: e.status === "seen" },
  };
}

const otherCurrency = (a: Extraction, weddingCurrency: string) =>
  a.currency !== null && a.currency.toUpperCase() !== weddingCurrency.toUpperCase()
    ? a.currency.toUpperCase()
    : null;

/** A contract's terms that can be used, with flags for the couple. Null when it isn't a contract. */
export function contractTerms(
  a: Extraction,
  evidence: readonly EvidenceResult[],
  weddingCurrency: string,
): ContractTerms | null {
  if (a.documentType.value !== "contract" || a.contract === null) return null;
  const c = a.contract;
  const byPath = new Map(evidence.map((e) => [e.path, e]));
  const other = otherCurrency(a, weddingCurrency);
  const money = (path: string, v: number | null) =>
    v === null || other !== null ? null : figureFrom(byPath.get(path), v);

  const total = money("contract.totalMinor", c.totalMinor.value);
  const deposit = money("contract.depositMinor", c.depositMinor.value);
  const installments = c.installments.map((p, i) => {
    const amount = money(`contract.installments.${i}.amountMinor`, p.amountMinor.value);
    const due =
      p.dueDate.value !== null && isDateOnly(p.dueDate.value)
        ? figureFrom(byPath.get(`contract.installments.${i}.dueDate`), p.dueDate.value)
        : null;
    return { amount, dueOn: due, rule: p.rule?.trim() || null };
  });
  const terms =
    c.cancellationTerms.value !== null
      ? figureFrom(byPath.get("contract.cancellationTerms"), c.cancellationTerms.value.trim())
      : null;

  const flags: ContractFlag[] = [];
  if (other !== null) flags.push({ kind: "other_currency", currency: other });
  installments.forEach((p, i) => {
    if (other === null && p.amount === null) flags.push({ kind: "amount_missing", index: i });
    if (p.dueOn === null && p.rule !== null)
      flags.push({ kind: "date_by_rule", index: i, rule: p.rule });
  });
  // Deposit and installments against the total, only when every figure is known.
  const amounts = installments.map((p) => p.amount?.value ?? null);
  if (total && amounts.every((n) => n !== null) && (deposit !== null || amounts.length > 0)) {
    const scheduled = (deposit?.value ?? 0) + amounts.reduce<number>((s, n) => s + (n ?? 0), 0);
    if (scheduled !== total.value)
      flags.push({ kind: "doesnt_add_up", scheduledMinor: scheduled, totalMinor: total.value });
  }
  const payments = (deposit ? 1 : 0) + installments.length;
  if (payments > INSTALLMENT_ROWS)
    flags.push({ kind: "too_many_payments", count: payments, rows: INSTALLMENT_ROWS });

  return {
    total,
    deposit,
    installments,
    cancellationTerms: terms,
    signature: c.signatureSeen === true ? "seen" : c.signatureSeen === false ? "empty" : "not_said",
    flags,
  };
}

export type BookingPrefill = {
  /** Field name → value, in the booking form's field names. */
  defaults: Record<string, string>;
  /** What was filled, in order, each with the file's words: shown before the form. */
  filled: { label: string; value: string; source: FigureSource }[];
};

/**
 * The Record a booking fields a contract fills: the total, and the schedule with the deposit first.
 * Rows without a stated date keep their amount and label, so the couple adds the date. The deposit
 * is due money; "Paid anything already?" and the date signed stay empty.
 */
export function contractBookingPrefill(terms: ContractTerms, currency: string): BookingPrefill {
  const defaults: Record<string, string> = {};
  const filled: BookingPrefill["filled"] = [];
  const money = (n: number) => formatMinor(n, currency);
  if (terms.total) {
    defaults.amount = minorToMajorInput(terms.total.value, currency);
    filled.push({ label: "Total", value: money(terms.total.value), source: terms.total.source });
  }
  type Row = { amount: Figure<number> | null; dueOn: Figure<DateOnly> | null; label: string };
  const rows: Row[] = [];
  if (terms.deposit) rows.push({ amount: terms.deposit, dueOn: null, label: "Deposit" });
  terms.installments.forEach((p, i) => {
    if (p.amount === null && p.dueOn === null) return;
    const last = i === terms.installments.length - 1 && terms.installments.length > 1;
    const base = terms.installments.length === 1 || last ? "Balance" : `Payment ${i + 1}`;
    const label = p.dueOn === null && p.rule ? `${base}, ${p.rule}` : base;
    rows.push({ amount: p.amount, dueOn: p.dueOn, label: label.slice(0, 80) });
  });
  rows.slice(0, INSTALLMENT_ROWS).forEach((row, n) => {
    defaults[`instLabel${n}`] = row.label;
    if (row.amount) {
      defaults[`instAmount${n}`] = minorToMajorInput(row.amount.value, currency);
      filled.push({ label: row.label, value: money(row.amount.value), source: row.amount.source });
    }
    if (row.dueOn) {
      defaults[`dueOn${n}`] = row.dueOn.value;
      filled.push({
        label: `${row.label} due`,
        value: formatDateOnly(row.dueOn.value),
        source: row.dueOn.source,
      });
    }
  });
  return { defaults, filled };
}

/** The flag in plain words, for the booking page and the review screen. */
export function contractFlagText(flag: ContractFlag, currency: string): string {
  const money = (n: number) => formatMinor(n, currency);
  switch (flag.kind) {
    case "doesnt_add_up": {
      const diff = flag.scheduledMinor - flag.totalMinor;
      return `The payments add up to ${money(flag.scheduledMinor)}, but the total is ${money(flag.totalMinor)} (${money(Math.abs(diff))} ${diff > 0 ? "more" : "less"}). Check the contract before you record it.`;
    }
    case "amount_missing":
      return `Payment ${flag.index + 1} has no amount that could be confirmed in the file. Enter it from the contract.`;
    case "date_by_rule":
      return `Payment ${flag.index + 1} is due by a rule, not a date: “${flag.rule}”. Work out the date and enter it.`;
    case "other_currency":
      return `The contract is in ${flag.currency}, so no amounts are filled in. Enter them in your wedding's currency.`;
    case "too_many_payments":
      return `The contract lists ${flag.count} payments and the form has room for ${flag.rows}. Only the first ${flag.rows} are filled in; record the rest as an amendment.`;
  }
}

/** A receipt's details that can be used. `owedMinor` is what's left on the chosen booking. */
export function receiptDetails(
  a: Extraction,
  evidence: readonly EvidenceResult[],
  weddingCurrency: string,
  context: { today: string; owedMinor: number | null },
): ReceiptDetails | null {
  if (a.documentType.value !== "receipt" || a.receipt === null) return null;
  const r = a.receipt;
  const byPath = new Map(evidence.map((e) => [e.path, e]));
  const other = otherCurrency(a, weddingCurrency);
  const flags: ReceiptFlag[] = [];
  if (other !== null) flags.push({ kind: "other_currency", currency: other });

  const amount =
    r.amountMinor.value === null || other !== null
      ? null
      : figureFrom(byPath.get("receipt.amountMinor"), r.amountMinor.value);
  let paidOn =
    r.date.value !== null && isDateOnly(r.date.value)
      ? figureFrom(byPath.get("receipt.date"), r.date.value)
      : null;
  if (paidOn && paidOn.value > context.today) {
    flags.push({ kind: "future_date", date: paidOn.value });
    paidOn = null;
  }
  const last4 = r.last4.value !== null && /^\d{4}$/.test(r.last4.value) ? r.last4.value : null;
  const methodFigure =
    r.method.value !== null ? figureFrom(byPath.get("receipt.method"), r.method.value) : null;
  const label = methodFigure ? methodLabel(methodFigure.value, last4) : "";
  const method = methodFigure && label !== "" ? { ...methodFigure, value: label } : null;

  if (amount && context.owedMinor !== null) {
    if (context.owedMinor <= 0) flags.push({ kind: "nothing_owed", amountMinor: amount.value });
    else if (amount.value > context.owedMinor)
      flags.push({
        kind: "more_than_owed",
        amountMinor: amount.value,
        owedMinor: context.owedMinor,
      });
  }
  return { amount, paidOn, method, last4, flags };
}

export type PaymentPrefill = BookingPrefill;

/** The Record a payment fields a receipt fills: amount, the date the money moved, how. */
export function receiptPaymentPrefill(d: ReceiptDetails, currency: string): PaymentPrefill {
  const defaults: Record<string, string> = {};
  const filled: PaymentPrefill["filled"] = [];
  if (d.amount) {
    defaults.amount = minorToMajorInput(d.amount.value, currency);
    filled.push({
      label: "Amount",
      value: formatMinor(d.amount.value, currency),
      source: d.amount.source,
    });
  }
  // A receipt dated after today leaves the date blank rather than at today's default.
  if (d.flags.some((f) => f.kind === "future_date")) defaults.paidOn = "";
  if (d.paidOn) {
    defaults.paidOn = d.paidOn.value;
    filled.push({ label: "Date", value: formatDateOnly(d.paidOn.value), source: d.paidOn.source });
  }
  if (d.method) {
    defaults.method = d.method.value;
    filled.push({ label: "How you paid", value: d.method.value, source: d.method.source });
  }
  return { defaults, filled };
}

export function receiptFlagText(flag: ReceiptFlag, currency: string): string {
  const money = (n: number) => formatMinor(n, currency);
  switch (flag.kind) {
    case "other_currency":
      return `The receipt is in ${flag.currency}, so the amount isn't filled in. Enter what was charged in your wedding's currency.`;
    case "future_date":
      return `The receipt is dated ${formatDateOnly(flag.date)}, which hasn't happened yet. Only record money that has already moved.`;
    case "more_than_owed":
      return `The receipt is for ${money(flag.amountMinor)}, more than the ${money(flag.owedMinor)} left to pay on this booking. Check it isn't already recorded.`;
    case "nothing_owed":
      return `Nothing is left to pay on this booking, and the receipt is for ${money(flag.amountMinor)}. Check it isn't already recorded.`;
  }
}

/** Where a figure is, in words: "page 2", "page 1, B4", "the message". */
export function whereFound(source: FigureSource, partLabel: (part: number) => string): string {
  const label = partLabel(source.part);
  const lower = label.charAt(0).toLowerCase() + label.slice(1);
  return source.cell ? `${lower}, ${source.cell}` : lower;
}

const RECEIPT_PATHS = new Set([
  "receipt.amountMinor",
  "receipt.date",
  "receipt.method",
  "receipt.last4",
]);

/**
 * A card or account number in a receipt's words, shown as its last four digits only: "•••• 4444".
 * Eight or more digits, with single spaces or dashes between; dots and commas end a run, so money
 * ($1,200.00) and dates are left alone.
 */
function maskText(text: string): string {
  return text.replace(/\d(?:[ \-–]?\d){7,}/g, (run) => `•••• ${run.replace(/\D/g, "").slice(-4)}`);
}

/**
 * Applied once the evidence check has run, before a reading is stored or shown: a receipt's values
 * and quoted words keep at most the last four digits of any card or account number, and a last
 * four the quoted words don't end with is dropped. Other types are returned unchanged.
 */
export function maskReceiptNumbers(
  answer: Extraction,
  evidence: readonly EvidenceResult[],
): { answer: Extraction; evidence: EvidenceResult[] } {
  if (answer.receipt === null) return { answer, evidence: [...evidence] };
  const r = answer.receipt;
  const src = <T>(v: {
    value: T | null;
    source: Extraction["from"]["name"]["source"];
    basis: "stated" | "worked_out";
  }) => (v.source ? { ...v, source: { ...v.source, quote: maskText(v.source.quote) } } : v);
  const last4Evidence = evidence.find((e) => e.path === "receipt.last4");
  const last4Trusted =
    r.last4.value !== null &&
    (last4Evidence?.status === "seen" ||
      (last4Evidence?.status === "checked" &&
        (last4Evidence.quote ?? "").replace(/\D/g, "").endsWith(r.last4.value)));
  const receipt = {
    amountMinor: src(r.amountMinor),
    date: src(r.date),
    method: src({ ...r.method, value: r.method.value === null ? null : maskText(r.method.value) }),
    last4: last4Trusted ? src(r.last4) : { value: null, source: null, basis: "stated" as const },
  };
  return {
    answer: { ...answer, receipt },
    evidence: evidence
      .filter((e) => e.path !== "receipt.last4" || last4Trusted)
      .map((e) =>
        RECEIPT_PATHS.has(e.path)
          ? {
              ...e,
              value: typeof e.value === "string" ? maskText(e.value) : e.value,
              quote: e.quote === null ? null : maskText(e.quote),
            }
          : e,
      ),
  };
}
