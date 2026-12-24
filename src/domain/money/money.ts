/** Money is stored as integer minor units (ADR-006); never as binary floats. */

export function assertMinorUnits(amountMinor: number): void {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new RangeError(`Money must be a safe integer of minor units, received ${amountMinor}`);
  }
}

export type FormatMinorOptions = {
  /**
   * Drop the zero fraction on a whole amount ("$2,500" for 250000 minor units). For summaries and
   * lists (RF-07G). An amount with cents keeps both digits, so "$2,500.50" never loses precision.
   * Leave it off for inputs, ledgers, exports, snapshots and table columns that align decimals.
   */
  wholeAmounts?: boolean;
};

/**
 * Formats integer minor units exactly by passing a decimal string to Intl,
 * so no floating-point division is involved.
 */
export function formatMinor(
  amountMinor: number,
  currency: string,
  locale = "en-US",
  options: FormatMinorOptions = {},
): string {
  assertMinorUnits(amountMinor);
  const formatter = new Intl.NumberFormat(locale, { style: "currency", currency });
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  const negative = amountMinor < 0;
  const magnitude = String(Math.abs(amountMinor)).padStart(digits + 1, "0");
  const whole = magnitude.slice(0, magnitude.length - digits);
  const cents = digits > 0 ? magnitude.slice(-digits) : "";
  const isWhole = cents === "" || /^0+$/.test(cents);
  if (options.wholeAmounts && isWhole && digits > 0) {
    const bare = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    });
    return bare.format(`${negative ? "-" : ""}${whole}` as Intl.StringNumericLiteral);
  }
  const fraction = digits > 0 ? `.${cents}` : "";
  const decimal = `${negative ? "-" : ""}${whole}${fraction}` as Intl.StringNumericLiteral;
  return formatter.format(decimal);
}

/** `formatMinor` for summaries and lists: whole amounts without the zero cents (RF-07G). */
export const formatMinorDisplay = (amountMinor: number, currency: string, locale = "en-US") =>
  formatMinor(amountMinor, currency, locale, { wholeAmounts: true });

/**
 * The symbol people type amounts with, such as "$" or "€", for a field's prefix (RF-02E). Display
 * only: an amount is still parsed and stored as integer minor units. A currency with no short
 * symbol in the locale falls back to its code ("CHF"), which still reads as a unit.
 */
export function currencySymbol(currency: string, locale = "en-US"): string {
  try {
    const part = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
    })
      .formatToParts(0)
      .find((p) => p.type === "currency");
    return part?.value ?? currency;
  } catch {
    return currency;
  }
}
