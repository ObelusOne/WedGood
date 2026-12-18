import { describe, expect, it } from "vitest";
import { formatMinor } from "@/domain/money/money";
import { paymentImpact, RECORD_ONLY, type PaymentTarget } from "./payment-impact";

const money = (n: number) => formatMinor(n, "USD");
const active: PaymentTarget = { status: "active", contractMinor: 1_000_000, netPaidMinor: 250_000 };
const texts = (t: PaymentTarget, kind: "charge" | "refund", amountMinor: number | null) =>
  paymentImpact(t, { kind, amountMinor }, money).map((i) => `${i.tone}:${i.text}`);

describe("paymentImpact", () => {
  it("asks for an amount and always says it's only a record", () => {
    expect(texts(active, "charge", null)).toEqual([
      "info:Enter the amount to see what it changes.",
      `info:${RECORD_ONLY}`,
    ]);
  });

  it("a payment on an active booking: paid up, still to pay down", () => {
    expect(texts(active, "charge", 100_000)).toEqual([
      "info:Paid so far: $2,500.00 → $3,500.00.",
      "info:Still to pay: $7,500.00 → $6,500.00.",
      `info:${RECORD_ONLY}`,
    ]);
  });

  it("warns when a payment would pass the contract", () => {
    const out = texts(active, "charge", 800_000);
    expect(out).toContain("info:Still to pay: $7,500.00 → $0.00.");
    expect(out.some((t) => t.startsWith("warning:Paid so far would be $500.00 more"))).toBe(true);
  });

  it("a refund lowers paid and raises still to pay; one above paid can't be saved", () => {
    expect(texts(active, "refund", 50_000)).toEqual([
      "info:Paid so far: $2,500.00 → $2,000.00.",
      "info:Still to pay: $7,500.00 → $8,000.00.",
      `info:${RECORD_ONLY}`,
    ]);
    expect(texts(active, "refund", 300_000)[0]).toMatch(
      /^warning:That's more than the \$2,500.00 recorded as paid/,
    );
  });

  it("an unconfirmed cancellation owes nothing and expects nothing back (RD-01A)", () => {
    const t: PaymentTarget = {
      status: "cancelled",
      contractMinor: 1_000_000,
      netPaidMinor: 400_000,
      owedMinor: null,
    };
    const out = texts(t, "refund", 100_000).join("\n");
    expect(out).toContain("Paid so far: $4,000.00 → $3,000.00.");
    expect(out).toContain("isn't confirmed, so nothing is owed or expected back yet");
    expect(out).not.toMatch(/Expected back|Still to pay/);
  });

  it("a confirmed cancellation: a refund reduces what's expected back", () => {
    const t: PaymentTarget = {
      status: "cancelled",
      contractMinor: 1_000_000,
      netPaidMinor: 400_000,
      owedMinor: 100_000,
    };
    expect(texts(t, "refund", 300_000)).toEqual([
      "info:Paid so far: $4,000.00 → $1,000.00.",
      "info:Expected back: $3,000.00 → $0.00.",
      `info:${RECORD_ONLY}`,
    ]);
    const over = texts(t, "refund", 350_000);
    expect(over).toContain("info:Still to pay: $0.00 → $500.00.");
    expect(over.some((x) => x.startsWith("warning:After this refund you'd owe $500.00"))).toBe(
      true,
    );
  });

  it("a confirmed cancellation with money owed: a payment settles it", () => {
    const t: PaymentTarget = {
      status: "cancelled",
      contractMinor: 1_000_000,
      netPaidMinor: 50_000,
      owedMinor: 200_000,
    };
    expect(texts(t, "charge", 150_000)).toEqual([
      "info:Paid so far: $500.00 → $2,000.00.",
      "info:Still to pay: $1,500.00 → $0.00.",
      `info:${RECORD_ONLY}`,
    ]);
  });
});
