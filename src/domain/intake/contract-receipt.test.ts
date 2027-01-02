import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  contractBookingPrefill,
  contractFlagText,
  contractTerms,
  maskReceiptNumbers,
  methodLabel,
  receiptDetails,
  receiptFlagText,
  receiptPaymentPrefill,
  withoutLongNumbers,
} from "./contract-receipt";
import { checkExtraction, type EvidenceResult } from "./evidence";
import type { Extraction } from "./extraction";

const FIXTURES = join(process.cwd(), "tests", "fixtures", "intake");
const recorded = (name: string) =>
  structuredClone(
    (
      JSON.parse(readFileSync(join(FIXTURES, "recordings", `${name}.json`), "utf8")) as {
        output: Extraction;
      }
    ).output,
  );
const evidenceFor = (a: Extraction, pages: string[], imageOnly = false): EvidenceResult[] =>
  checkExtraction(
    a,
    pages.map((body) => ({ body, imageOnly })),
  );

const FLORIST = [
  "Floral Services Agreement\nBetween Bloom Example Florals and Sam Example and Alex Example\nEvent date: September 11, 2027\nTotal: $3,400\nDeposit: $1,000 due on signing\nBalance of $2,400 due August 28, 2027",
  "Cancellation: the deposit is non-refundable. Cancelling within 30 days of the event forfeits the full total.\nClient signature: ____________________\nDate: ____________",
];
const VENUE = [
  "Venue Rental Agreement\nHarbour Hall Example and Sam Example and Alex Example\nEvent date: September 11, 2027\nTotal rental fee: $12,000\nDeposit: $3,000 due on signing\nSecond payment: $4,000 due March 1, 2027\nFinal balance: $4,500 due 30 days before the event",
  "Cancellation\nThe deposit is non-refundable.\nIf the client cancels more than 180 days before the event, payments after the deposit are refunded in full.\nSigned for Harbour Hall Example: /s/ Jordan Example, Events Manager\nClient signature: /s/ Sam Example",
];
const RECEIPT = [
  "Receipt\nHarbour Hall Example\nReceived from Sam Example\nAmount: $2,500.00\nDate: February 3, 2027\nPaid by Visa ending 4242\nCard number: **** **** **** 4242",
];

describe("a contract's terms", () => {
  it("fills the total and the schedule, deposit first, with their sources; it adds up", () => {
    const a = recorded("florist-contract");
    const t = contractTerms(a, evidenceFor(a, FLORIST), "USD")!;
    expect(t.total?.value).toBe(340000);
    expect(t.total?.source).toEqual({ part: 1, cell: null, quote: "Total: $3,400", seen: false });
    expect(t.flags).toEqual([]);
    expect(t.signature).toBe("empty");
    const p = contractBookingPrefill(t, "USD");
    expect(p.defaults).toEqual({
      amount: "3400",
      instLabel0: "Deposit",
      instAmount0: "1000",
      instLabel1: "Balance",
      instAmount1: "2400",
      dueOn1: "2027-08-28",
    });
    expect(p.filled.map((f) => `${f.label}: ${f.value}`)).toEqual([
      "Total: $3,400.00",
      "Deposit: $1,000.00",
      "Balance: $2,400.00",
      "Balance due: August 28, 2027",
    ]);
  });

  it("never fills money paid, the date signed, or a signed flag", () => {
    const a = recorded("venue-contract");
    const p = contractBookingPrefill(contractTerms(a, evidenceFor(a, VENUE), "USD")!, "USD");
    for (const field of ["depositAmount", "depositOn", "depositMethod", "signedOn", "confirm"])
      expect(p.defaults[field]).toBeUndefined();
  });

  it("flags payments that don't add up and a balance due by a rule, and leaves that date blank", () => {
    const a = recorded("venue-contract");
    const t = contractTerms(a, evidenceFor(a, VENUE), "USD")!;
    expect(t.signature).toBe("seen");
    expect(t.flags).toEqual([
      { kind: "date_by_rule", index: 1, rule: "30 days before the event" },
      { kind: "doesnt_add_up", scheduledMinor: 1150000, totalMinor: 1200000 },
    ]);
    expect(contractFlagText(t.flags[1]!, "USD")).toBe(
      "The payments add up to $11,500.00, but the total is $12,000.00 ($500.00 less). Check the contract before you record it.",
    );
    const p = contractBookingPrefill(t, "USD");
    expect(p.defaults.instLabel2).toBe("Balance, 30 days before the event");
    expect(p.defaults.instAmount2).toBe("4500");
    expect(p.defaults.dueOn2).toBeUndefined();
    expect(p.defaults.dueOn1).toBe("2027-03-01");
  });

  it("uses nothing that wasn't confirmed: a wrong figure, a worked-out amount or date", () => {
    const a = recorded("florist-contract");
    a.contract!.totalMinor.value = 3_500_00; // the words say $3,400
    a.contract!.installments[0]!.dueDate.basis = "worked_out";
    const t = contractTerms(a, evidenceFor(a, FLORIST), "USD")!;
    expect(t.total).toBeNull();
    expect(t.installments[0]!.dueOn).toBeNull();
    // Without a confirmed total nothing is compared, so no false "doesn't add up".
    expect(t.flags.some((f) => f.kind === "doesnt_add_up")).toBe(false);
    expect(contractBookingPrefill(t, "USD").defaults.amount).toBeUndefined();
  });

  it("an unknown amount is flagged, never zero, and stops the comparison", () => {
    const a = recorded("florist-contract");
    a.contract!.installments[0]!.amountMinor = { value: null, source: null, basis: "stated" };
    const t = contractTerms(a, evidenceFor(a, FLORIST), "USD")!;
    expect(t.flags).toEqual([{ kind: "amount_missing", index: 0 }]);
    const p = contractBookingPrefill(t, "USD");
    expect(p.defaults.instAmount1).toBeUndefined();
    expect(p.defaults.dueOn1).toBe("2027-08-28");
  });

  it("a contract in another currency fills no amounts", () => {
    const a = recorded("florist-contract");
    a.currency = "EUR";
    const t = contractTerms(a, evidenceFor(a, FLORIST), "USD")!;
    expect(t.total).toBeNull();
    expect(t.deposit).toBeNull();
    expect(t.flags).toEqual([{ kind: "other_currency", currency: "EUR" }]);
    expect(contractBookingPrefill(t, "USD").defaults.amount).toBeUndefined();
  });

  it("a scanned page is used and marked seen; a signature not mentioned stays not said", () => {
    const a = recorded("florist-contract");
    a.contract!.signatureSeen = null;
    const t = contractTerms(a, evidenceFor(a, FLORIST, true), "USD")!;
    expect(t.total?.source.seen).toBe(true);
    expect(t.signature).toBe("not_said");
  });

  it("more payments than the form's rows are flagged; only the first rows fill", () => {
    const a = recorded("florist-contract");
    const one = a.contract!.installments[0]!;
    a.contract!.installments = Array.from({ length: 7 }, () => structuredClone(one));
    const t = contractTerms(a, evidenceFor(a, FLORIST), "USD")!;
    expect(t.flags).toContainEqual({ kind: "too_many_payments", count: 8, rows: 6 });
    const p = contractBookingPrefill(t, "USD");
    expect(p.defaults.instAmount5).toBeDefined();
    expect(p.defaults.instAmount6).toBeUndefined();
  });

  it("isn't made for another type", () => {
    const a = recorded("deposit-receipt");
    expect(contractTerms(a, evidenceFor(a, RECEIPT), "USD")).toBeNull();
  });
});

describe("a receipt's details", () => {
  const ctx = { today: "2027-06-01", owedMinor: 500000 };

  it("fills the amount, the date and the method with at most the last four digits", () => {
    const a = recorded("deposit-receipt");
    const d = receiptDetails(a, evidenceFor(a, RECEIPT), "USD", ctx)!;
    expect(d.flags).toEqual([]);
    expect(receiptPaymentPrefill(d, "USD").defaults).toEqual({
      amount: "2500",
      paidOn: "2027-02-03",
      method: "Visa ending 4242",
    });
  });

  it("flags more than is left to pay, and nothing left to pay", () => {
    const a = recorded("deposit-receipt");
    const ev = evidenceFor(a, RECEIPT);
    const over = receiptDetails(a, ev, "USD", { ...ctx, owedMinor: 200000 })!;
    expect(over.flags).toEqual([
      { kind: "more_than_owed", amountMinor: 250000, owedMinor: 200000 },
    ]);
    expect(receiptFlagText(over.flags[0]!, "USD")).toContain("more than the $2,000.00 left to pay");
    const none = receiptDetails(a, ev, "USD", { ...ctx, owedMinor: 0 })!;
    expect(none.flags).toEqual([{ kind: "nothing_owed", amountMinor: 250000 }]);
  });

  it("a date that hasn't happened yet is flagged and not filled", () => {
    const a = recorded("deposit-receipt");
    const d = receiptDetails(a, evidenceFor(a, RECEIPT), "USD", { ...ctx, today: "2027-01-01" })!;
    expect(d.paidOn).toBeNull();
    expect(d.flags).toEqual([{ kind: "future_date", date: "2027-02-03" }]);
    expect(receiptPaymentPrefill(d, "USD").defaults.paidOn).toBe("");
  });

  it("another currency fills no amount", () => {
    const a = recorded("deposit-receipt");
    a.currency = "GBP";
    const d = receiptDetails(a, evidenceFor(a, RECEIPT), "USD", ctx)!;
    expect(d.amount).toBeNull();
    expect(d.flags).toEqual([{ kind: "other_currency", currency: "GBP" }]);
  });
});

describe("card and account numbers", () => {
  it("removes long digit runs however they are spaced", () => {
    expect(withoutLongNumbers("Card 4111 1111 1111 1111 ok")).toBe("Card ok");
    expect(withoutLongNumbers("Account 12-345-678")).toBe("Account");
    expect(withoutLongNumbers("Check 1023")).toBe("Check 1023");
  });

  it("the method label keeps the name and at most the last four", () => {
    expect(methodLabel("Visa", "4242")).toBe("Visa ending 4242");
    expect(methodLabel("Mastercard 5555 5555 5555 4444", "4444")).toBe("Mastercard ending 4444");
    expect(methodLabel("Visa ending in 4242", "4242")).toBe("Visa ending 4242");
    expect(methodLabel("Amex **** **** 1234", null)).toBe("Amex");
    expect(methodLabel("Bank transfer from 00123456789", null)).toBe("Bank transfer from");
    expect(methodLabel(null, "9999")).toBe("Ending 9999");
    expect(methodLabel("Check", "12345")).toBe("Check");
  });

  it("a stored receipt keeps at most the last four digits, in values and quoted words", () => {
    const a = recorded("deposit-receipt");
    a.receipt!.method = {
      value: "Visa 4111 1111 1111 4242",
      source: { part: 1, cell: null, quote: "Card 4111 1111 1111 4242" },
      basis: "stated",
    };
    const pages = [`${RECEIPT[0]}\nCard 4111 1111 1111 4242`];
    const masked = maskReceiptNumbers(a, evidenceFor(a, pages));
    const text = JSON.stringify(masked);
    expect(text).not.toMatch(/4111/);
    expect(masked.answer.receipt!.method.value).toBe("Visa •••• 4242");
    expect(masked.evidence.find((e) => e.path === "receipt.method")?.quote).toBe("Card •••• 4242");
  });

  it("never masks money or dates in a receipt's words", () => {
    const a = recorded("receipt-full-number");
    const pages = [
      "From: Lens & Light Example\nSubject: Payment received\n\nThank you for your payment.\n\nAmount paid: $1,200.00\nPayment date: March 15, 2027\nPaid with Mastercard 5555 5555 5555 4444\nFor: Wedding photography, second installment\n",
    ];
    a.receipt!.amountMinor.value = 1_234_567_89;
    a.receipt!.amountMinor.source!.quote = "Amount paid: $1,234,567.89";
    const masked = maskReceiptNumbers(a, evidenceFor(recorded("receipt-full-number"), pages));
    expect(masked.answer.receipt!.amountMinor.source!.quote).toBe("Amount paid: $1,234,567.89");
    expect(masked.evidence.find((e) => e.path === "receipt.amountMinor")?.quote).toBe(
      "Amount paid: $1,200.00",
    );
    expect(masked.evidence.find((e) => e.path === "receipt.date")?.quote).toBe(
      "Payment date: March 15, 2027",
    );
  });

  it("drops a last four the quoted words don't end with", () => {
    const a = recorded("deposit-receipt");
    a.receipt!.last4.value = "1111";
    const masked = maskReceiptNumbers(a, evidenceFor(a, RECEIPT));
    expect(masked.answer.receipt!.last4.value).toBeNull();
    expect(masked.evidence.some((e) => e.path === "receipt.last4")).toBe(false);
  });

  it("leaves other types unchanged", () => {
    const a = recorded("florist-contract");
    const ev = evidenceFor(a, FLORIST);
    expect(maskReceiptNumbers(a, ev)).toEqual({ answer: a, evidence: ev });
  });
});
