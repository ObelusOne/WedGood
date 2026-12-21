/**
 * Home's hero (RF-05B): the couple's names above the wedding's name, and the countdown's wording.
 * Pure. Nothing is invented: with no date there is no countdown, only an invitation to set one.
 */

/**
 * "Alex & Sam" when both partners are named and the wedding's own name doesn't already say so
 * ("Alex & Sam's wedding" needs no repeat). Null otherwise.
 */
export function heroPartners(
  weddingName: string,
  partnerOne: string | null,
  partnerTwo: string | null,
): string | null {
  const one = partnerOne?.trim() ?? "";
  const two = partnerTwo?.trim() ?? "";
  if (one === "" || two === "") return null;
  const haystack = weddingName.toLocaleLowerCase();
  if (haystack.includes(one.toLocaleLowerCase()) && haystack.includes(two.toLocaleLowerCase())) {
    return null;
  }
  return `${one} & ${two}`;
}

export type Countdown =
  | { kind: "none" }
  | { kind: "today" }
  | { kind: "ahead"; days: number }
  | { kind: "past"; days: number };

/** `days` is the count from today to the wedding date: positive ahead, 0 today, negative past. */
export function heroCountdown(days: number | null): Countdown {
  if (days === null) return { kind: "none" };
  if (days === 0) return { kind: "today" };
  return days > 0 ? { kind: "ahead", days } : { kind: "past", days: -days };
}
