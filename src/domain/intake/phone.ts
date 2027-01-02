/**
 * Phones (ADR-082, INTAKE-9): photos of a printed brochure kept as one document in page order,
 * and what Android's share sheet sends to the installed app. Pure rules; the server re-checks
 * everything.
 */

import { MAX_DOCUMENT_BYTES } from "@/domain/documents/validate";
import { MAX_HEADER_CHARS, MAX_INTAKE_FILES, normalizeHeader } from "./paste";

/** Pages in one combined document: the same as files in one batch. */
export const MAX_PHOTO_PAGES = MAX_INTAKE_FILES;
/** A combined document is one document, so it keeps the document cap (10 MB). */
export const MAX_COMBINED_BYTES = MAX_DOCUMENT_BYTES;

/**
 * A share comes straight from the phone's gallery or files, so photos arrive at full size. Each
 * file keeps the document cap, and the whole share may be larger than one upload because photos
 * are drawn again, smaller, before they are combined.
 */
export const SHARE_LIMITS = {
  files: MAX_INTAKE_FILES,
  fileBytes: MAX_DOCUMENT_BYTES,
  totalBytes: 30 * 1024 * 1024,
  /** The request as sent, form encoding included; checked before the body is read. */
  requestBytes: 31 * 1024 * 1024,
  titleChars: 300,
  urlChars: 2000,
} as const;

/** Why a share couldn't be held; each has its own explanation at /share/problem. */
export const SHARE_PROBLEMS = [
  "too-large",
  "too-many",
  "unreadable",
  "empty",
  "unavailable",
  "too-many-holds",
] as const;
export type ShareProblem = (typeof SHARE_PROBLEMS)[number];
export function isShareProblem(value: unknown): value is ShareProblem {
  return typeof value === "string" && (SHARE_PROBLEMS as readonly string[]).includes(value);
}

/** How long what was shared waits for a wedding to be chosen. */
export const SHARE_HOLD_MINUTES = 60;

/**
 * The share endpoint takes a top-level POST from the phone's share sheet, which browsers mark
 * `Sec-Fetch-Site: none` (started by the person, not by a page), or from this app's own pages.
 * A form on another site is marked cross-site (or same-site for a neighbouring subdomain) and is
 * refused. Without the header (an old browser), the Origin must be this app's own.
 */
export function shareOriginAllowed(
  headers: { secFetchSite: string | null; origin: string | null },
  appOrigin: string,
): boolean {
  const site = headers.secFetchSite?.trim().toLowerCase() ?? null;
  if (site !== null && site !== "") return site === "none" || site === "same-origin";
  return headers.origin !== null && headers.origin === appOrigin;
}

/** Only web links are kept from a share; anything else (intent:, javascript:, file:) is dropped. */
export function sharedUrl(raw: string): string | null {
  const value = raw.trim();
  if (value === "" || value.length > SHARE_LIMITS.urlChars) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * What a share's title, text and link become: a text item like pasted text, with the title as its
 * Subject. Apps often put the link inside the text as well, so it is added only when missing.
 * Null when nothing was shared but files.
 */
export function sharedMessage(raw: {
  title: string;
  text: string;
  url: string;
}): { text: string; subject: string | null } | null {
  const url = sharedUrl(raw.url);
  const text = raw.text.trim();
  const parts = [text, url && !text.includes(url) ? url : ""].filter((p) => p !== "");
  if (parts.length === 0) return null;
  const title = normalizeHeader(raw.title).slice(0, MAX_HEADER_CHARS);
  return { text: parts.join("\n\n"), subject: title === "" ? null : title };
}

/**
 * The order the person put the photos in, sent as indexes ("2,0,1"). It must name each of the
 * `count` photos exactly once; anything else is refused rather than guessed.
 */
export function parsePageOrder(value: string, count: number): number[] | null {
  if (count === 0) return value.trim() === "" ? [] : null;
  const parts = value.split(",").map((p) => p.trim());
  if (parts.length !== count || parts.some((p) => !/^\d{1,2}$/.test(p))) return null;
  const order = parts.map(Number);
  const seen = new Set(order);
  if (seen.size !== count || order.some((i) => i >= count)) return null;
  return order;
}

/** Moves one entry up or down a list, for the page order buttons. */
export function movePage<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [moved] = next.splice(index, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

export function photoPagesTitle(pages: number): string {
  return pages === 1 ? "Photo" : `Photos, ${pages} pages`;
}

/**
 * iPhone and iPad can't receive shares in a web app, so the add screen explains forwarding there.
 * iPadOS presents itself as a Mac; touch points tell them apart.
 */
export function isApplePhone(userAgent: string, maxTouchPoints: number): boolean {
  return (
    /\b(iPhone|iPad|iPod)\b/.test(userAgent) ||
    (/\bMacintosh\b/.test(userAgent) && maxTouchPoints > 1)
  );
}

export function isAndroid(userAgent: string): boolean {
  return /\bAndroid\b/.test(userAgent);
}
