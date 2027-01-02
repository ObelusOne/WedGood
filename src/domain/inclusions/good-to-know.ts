/**
 * Good to know (ADR-082 amendment): a short list per venue or vendor of rules and limits that aren't
 * about who provides a need, such as a curfew, a music cutoff, a décor limit or a vendor meal. Who
 * provides what is What's included (a need's status, items and note), never a line here; a quote's
 * price terms stay on the quote. The database checks the same limits (`candidate_good_to_know`).
 */

export const GOOD_TO_KNOW_MAX_LENGTH = 200;
/** Lines per record. */
export const GOOD_TO_KNOW_LIMIT = 30;

export type GoodToKnowItem = {
  id: string;
  body: string;
  /** From a file's review, or typed on the tab. */
  source: "manual" | "file";
  /** The file's title, only for members who may open documents; null otherwise or when typed. */
  fileTitle: string | null;
  /** The document it came from, only for members who may open documents. */
  documentId: string | null;
  /** The file's own words, for a line from a file. */
  evidence: string | null;
  version: number;
};

export type GoodToKnowParse = { ok: true; value: string } | { ok: false; error: string };

/** One line as typed: spaces collapsed and trimmed, 1 to 200 characters. */
export function parseGoodToKnow(raw: string): GoodToKnowParse {
  const value = raw.trim().replace(/\s+/g, " ");
  if (value === "") return { ok: false, error: "Write what's good to know, such as a curfew." };
  if (value.length > GOOD_TO_KNOW_MAX_LENGTH)
    return { ok: false, error: `Keep it to ${GOOD_TO_KNOW_MAX_LENGTH} characters.` };
  return { ok: true, value };
}

/** The same words already on the list (case and spacing ignored), as the database treats them. */
export function alreadyListed(items: readonly { body: string }[], body: string): boolean {
  const key = body.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
  return items.some((i) => i.body.toLocaleLowerCase("en-US") === key);
}

/**
 * A reading's end time as a line for Good to know: the file's own words when they are short enough
 * ("Music must end by 11:00 pm."), otherwise "Ends by 11:00 pm". Null when the file gives none.
 */
export function endTimeLine(value: string | null, quote: string | null): string | null {
  const time = (value ?? "").trim();
  if (time === "") return null;
  const words = (quote ?? "").trim().replace(/\s+/g, " ");
  if (words !== "" && words.length <= GOOD_TO_KNOW_MAX_LENGTH && words.includes(time)) return words;
  return `Ends by ${time}`.slice(0, GOOD_TO_KNOW_MAX_LENGTH);
}
