/**
 * "Add from a file or message" (ADR-082, INTAKE-1): pure rules for pasted text and for a batch of
 * files. The server re-checks every one of these; the browser uses them only for early feedback.
 */

import { MAX_DOCUMENT_BYTES } from "@/domain/documents/validate";

/** Pasted text is stored as a UTF-8 text document of at most this many bytes (200 KB). */
export const MAX_PASTE_BYTES = 200 * 1024;
/** And at most this many characters, so the limit can be said in words people understand. */
export const MAX_PASTE_CHARS = 50_000;
export const MAX_HEADER_CHARS = 200;
export const MAX_INTAKE_FILES = 10;
/** The whole batch travels in one request (the server action body limit is 11 MB). */
export const MAX_INTAKE_BATCH_BYTES = MAX_DOCUMENT_BYTES;

export const INTAKE_STATUSES = ["to_check", "done", "dismissed"] as const;
export type IntakeStatus = (typeof INTAKE_STATUSES)[number];
export const INTAKE_STATUS_LABELS: Record<IntakeStatus, string> = {
  to_check: "To check",
  done: "Done",
  dismissed: "Dismissed",
};
export function isIntakeStatus(value: unknown): value is IntakeStatus {
  return typeof value === "string" && (INTAKE_STATUSES as readonly string[]).includes(value);
}

export type IntakeSource = "file" | "photo" | "paste";
/** How an item arrived: added in the app, or forwarded by email (INTAKE-8, made only by the server). */
export type IntakeItemSource = IntakeSource | "email";

export type PastedMessage = {
  text: string;
  sender: string | null;
  subject: string | null;
  title: string;
};

export type PasteResult =
  | { ok: true; value: PastedMessage }
  | { ok: false; errors: Partial<Record<"text" | "sender" | "subject", string>> };

const encoder = new TextEncoder();

export function utf8Length(text: string): number {
  return encoder.encode(text).byteLength;
}

/**
 * Keeps the message as written: line breaks become "\n", tabs stay, other control characters
 * (which can't be typed and can hide text) are removed, and trailing spaces at line ends and blank
 * lines at either end are trimmed.
 */
export function normalizePastedText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\u2028\u2029\ufeff]/g, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/^\n+|\n+$/g, "");
}

/** One line: any run of whitespace (including line breaks) becomes one space. */
export function normalizeHeader(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f\u200b\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The document's name in To check and wherever documents are listed: the Subject, else "Message from <From>", else
 * the first line of the text, else "Pasted text". At most 160 characters.
 */
export function pastedTitle(text: string, sender: string | null, subject: string | null): string {
  const firstLine = normalizeHeader(text.split("\n").find((line) => line.trim() !== "") ?? "");
  const title = subject ?? (sender ? `Message from ${sender}` : firstLine || "Pasted text");
  return title.length > 160 ? `${title.slice(0, 159).trimEnd()}…` : title;
}

export function parsePastedMessage(raw: {
  text: string;
  sender?: string | undefined;
  subject?: string | undefined;
}): PasteResult {
  const errors: Partial<Record<"text" | "sender" | "subject", string>> = {};
  const text = normalizePastedText(raw.text);
  const sender = normalizeHeader(raw.sender ?? "");
  const subject = normalizeHeader(raw.subject ?? "");
  if (text.trim() === "") errors.text = "Paste the message or text to keep.";
  else if (text.length > MAX_PASTE_CHARS || utf8Length(text) > MAX_PASTE_BYTES) {
    errors.text = `Keep pasted text to ${MAX_PASTE_CHARS.toLocaleString("en")} characters or fewer. Save a longer one as a PDF and add the file.`;
  }
  if (sender.length > MAX_HEADER_CHARS) {
    errors.sender = `Keep From to ${MAX_HEADER_CHARS} characters or fewer.`;
  }
  if (subject.length > MAX_HEADER_CHARS) {
    errors.subject = `Keep Subject to ${MAX_HEADER_CHARS} characters or fewer.`;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const s = sender === "" ? null : sender;
  const sub = subject === "" ? null : subject;
  return { ok: true, value: { text, sender: s, subject: sub, title: pastedTitle(text, s, sub) } };
}

/** A batch of chosen, dropped or photographed files: count, empties and total size. */
export function intakeBatchError(files: readonly { size: number }[]): string | null {
  if (files.length === 0) return "Choose, drop or take at least one file.";
  if (files.length > MAX_INTAKE_FILES) return `Add up to ${MAX_INTAKE_FILES} files at a time.`;
  if (files.some(({ size }) => size === 0)) return "Remove any empty files and try again.";
  if (files.reduce((sum, { size }) => sum + size, 0) > MAX_INTAKE_BATCH_BYTES) {
    return "Add up to 10 MB at a time. Add the rest in another go.";
  }
  return null;
}

/** "Whose is it": a saved record, a new venue or vendor, or decide later. */
export type IntakeRecordChoice =
  | { kind: "saved"; candidateId: string }
  | { kind: "new"; recordKind: "venue" | "vendor" }
  | { kind: "later" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parses the form's "record" value: "", "later", "new:venue", "new:vendor" or "saved:<uuid>". */
export function parseRecordChoice(value: string): IntakeRecordChoice | null {
  if (value === "" || value === "later") return { kind: "later" };
  if (value === "new:venue" || value === "new:vendor") {
    return { kind: "new", recordKind: value === "new:venue" ? "venue" : "vendor" };
  }
  const [prefix, id, ...rest] = value.split(":");
  if (prefix === "saved" && id !== undefined && rest.length === 0 && UUID.test(id)) {
    return { kind: "saved", candidateId: id };
  }
  return null;
}
