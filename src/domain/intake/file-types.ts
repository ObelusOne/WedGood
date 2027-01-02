/**
 * Which files "Add from a file or message" accepts (ADR-082, INTAKE-2), decided from the bytes and
 * the name, never from the browser's declared type alone. PDF and images follow ADR-020
 * (`validateFileBytes`); Word, Excel, CSV and plain text are accepted here for intake only. A zip
 * container is only recognised here; the server opens it and checks what is inside (macros,
 * encryption, uncompressed size) before anything is stored.
 */

import {
  MAX_DOCUMENT_BYTES,
  validateFileBytes,
  type DocumentMime,
} from "@/domain/documents/validate";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const CSV_MIME = "text/csv";
export const TEXT_MIME = "text/plain";

export type OfficeMime = typeof DOCX_MIME | typeof XLSX_MIME;
export type IntakeMime = DocumentMime | OfficeMime | typeof CSV_MIME | typeof TEXT_MIME;

/** For the file chooser's `accept`: types and extensions, since browsers differ on CSV and text. */
export const INTAKE_ACCEPT = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  DOCX_MIME,
  XLSX_MIME,
  CSV_MIME,
  TEXT_MIME,
  ".pdf",
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".docx",
  ".xlsx",
  ".csv",
  ".txt",
].join(",");

export const INTAKE_TYPES_SENTENCE =
  "Only PDF, Word (.docx), Excel (.xlsx), CSV, text, JPEG, PNG and WebP files are accepted.";

export const MIME_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/webp": "WebP",
  [DOCX_MIME]: "Word",
  [XLSX_MIME]: "Excel",
  [CSV_MIME]: "CSV",
  [TEXT_MIME]: "Text",
};

export const MIME_EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  [DOCX_MIME]: "docx",
  [XLSX_MIME]: "xlsx",
  [CSV_MIME]: "csv",
  [TEXT_MIME]: "txt",
};

export type IntakeFileCheck =
  | { ok: true; type: "document"; mime: DocumentMime }
  | { ok: true; type: "zip" }
  | { ok: true; type: "text"; mime: typeof CSV_MIME | typeof TEXT_MIME }
  | { ok: false; reason: string };

const CFB = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function extension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

/** The first decision: what kind of file the bytes are, with a reason when refused. */
export function checkIntakeFile(
  bytes: Uint8Array,
  name: string,
  declaredMime: string,
): IntakeFileCheck {
  if (bytes.byteLength === 0) return { ok: false, reason: "The file is empty." };
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    return { ok: false, reason: "The file is larger than 10 MB." };
  }
  const at = (i: number) => bytes[i] ?? -1;
  // Password-protected Word and Excel files, and the old .doc and .xls formats, are OLE containers.
  if (CFB.every((b, i) => at(i) === b)) {
    return {
      ok: false,
      reason:
        "This is a password-protected Office file or an old .doc or .xls. Remove the password or save it as .docx or .xlsx, then add it again.",
    };
  }
  if (at(0) === 0x50 && at(1) === 0x4b && at(2) === 0x03 && at(3) === 0x04) {
    return { ok: true, type: "zip" };
  }
  const ext = extension(name);
  // PDF and images: the ADR-020 checks, including a declared type that disagrees with the bytes.
  const binary = validateFileBytes(bytes, declaredMime);
  if (binary.ok) return { ok: true, type: "document", mime: binary.mime };
  if (binary.reason !== "Only PDF, JPEG, PNG and WebP files are accepted.") return binary;
  const textual =
    ["csv", "tsv", "txt", "text"].includes(ext) ||
    (ext === "" && (declaredMime === CSV_MIME || declaredMime === TEXT_MIME));
  if (!textual) return { ok: false, reason: INTAKE_TYPES_SENTENCE };
  const isCsv = ext === "csv" || ext === "tsv" || (ext === "" && declaredMime === CSV_MIME);
  return { ok: true, type: "text", mime: isCsv ? CSV_MIME : TEXT_MIME };
}

export type DecodedText =
  { ok: true; text: string; encoding: string } | { ok: false; reason: string };

const NOT_TEXT =
  "This doesn't look like a text file. Save it as UTF-8 text or CSV and add it again.";

/**
 * Text files from vendors: UTF-8 (with or without a byte-order mark), UTF-16 with a byte-order mark
 * (Excel's "Unicode text"), else Windows-1252 (older Excel CSV on Windows). Anything with NUL bytes
 * or other control characters that text doesn't contain is refused.
 */
export function decodeTextBytes(bytes: Uint8Array): DecodedText {
  const at = (i: number) => bytes[i] ?? -1;
  let text: string;
  let encoding: string;
  try {
    if (at(0) === 0xef && at(1) === 0xbb && at(2) === 0xbf) {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(3));
      encoding = "utf-8";
    } else if (at(0) === 0xff && at(1) === 0xfe) {
      text = new TextDecoder("utf-16le", { fatal: true }).decode(bytes.subarray(2));
      encoding = "utf-16le";
    } else if (at(0) === 0xfe && at(1) === 0xff) {
      text = new TextDecoder("utf-16be", { fatal: true }).decode(bytes.subarray(2));
      encoding = "utf-16be";
    } else {
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        encoding = "utf-8";
      } catch {
        text = new TextDecoder("windows-1252").decode(bytes);
        encoding = "windows-1252";
      }
    }
  } catch {
    return { ok: false, reason: NOT_TEXT };
  }
  // Tab, line feed, form feed and carriage return are text; other C0 controls and DEL are not.
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(text)) return { ok: false, reason: NOT_TEXT };
  if (text.trim() === "") return { ok: false, reason: "The file has no text in it." };
  return { ok: true, text, encoding };
}
