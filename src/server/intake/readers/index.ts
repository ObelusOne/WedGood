import { getDocumentProxy, extractText } from "unpdf";
import { detectCsvDelimiter, splitCsvRecords } from "@/domain/guests/csv";
import {
  checkIntakeFile,
  CSV_MIME,
  decodeTextBytes,
  DOCX_MIME,
  TEXT_MIME,
  XLSX_MIME,
  type IntakeMime,
} from "@/domain/intake/file-types";
import { readDocx } from "./docx";
import {
  capBody,
  capParts,
  cellsBody,
  columnName,
  TEXT_LIMITS,
  type Cell,
  type ReaderName,
  type TextPart,
} from "./types";
import { readXlsx } from "./xlsx";
import { openZip } from "./zip";

/**
 * The intake readers (INTAKE-2, ADR-082), server only. A file is checked and read in memory before
 * anything is stored: a file that can't be read is refused with a reason and nothing is kept. Each
 * reader has a version, stored with its text, so a better reader can read a document again.
 */

export const READER_VERSIONS: Record<ReaderName, string> = {
  pdf: "1",
  docx: "1",
  xlsx: "1",
  csv: "1",
  text: "1",
  message: "1",
  image: "1",
};

export type IntakeRead =
  | { ok: true; mime: IntakeMime; reader: ReaderName; readerVersion: string; parts: TextPart[] }
  | { ok: false; reason: string };

/** A PDF page with fewer visible characters than this is treated as a picture of text. */
const IMAGE_ONLY_CHARS = 20;
const PDF_TIMEOUT_MS = 20_000;

const ok = (mime: IntakeMime, reader: ReaderName, parts: TextPart[]): IntakeRead => ({
  ok: true,
  mime,
  reader,
  readerVersion: READER_VERSIONS[reader],
  parts: capParts(parts),
});

export async function readIntakeFile(
  bytes: Uint8Array,
  name: string,
  declaredMime: string,
): Promise<IntakeRead> {
  const check = checkIntakeFile(bytes, name, declaredMime);
  if (!check.ok) return check;

  if (check.type === "zip") {
    const opened = openZip(bytes);
    if (!opened.ok) return opened;
    const { zip } = opened;
    const names = [...zip.entries.keys()];
    const types = zip.read("[Content_Types].xml");
    const typesXml = types ? new TextDecoder().decode(types) : "";
    if (names.some((n) => /(^|\/)vbaProject\.bin$/i.test(n)) || /macroEnabled/i.test(typesXml)) {
      return {
        ok: false,
        reason:
          "Word and Excel files with macros aren't accepted. Save it as a .docx or .xlsx without macros, then add it again.",
      };
    }
    if (zip.entries.has("word/document.xml")) {
      const read = readDocx(zip);
      return read.ok ? ok(DOCX_MIME, "docx", read.parts) : read;
    }
    if (zip.entries.has("xl/workbook.xml")) {
      const read = readXlsx(zip);
      return read.ok ? ok(XLSX_MIME, "xlsx", read.parts) : read;
    }
    return {
      ok: false,
      reason:
        "Only Word (.docx) and Excel (.xlsx) files are accepted from zip-based formats. Save it as one of those, or as a PDF.",
    };
  }

  if (check.type === "text") {
    const decoded = decodeTextBytes(bytes);
    if (!decoded.ok) return decoded;
    return check.mime === CSV_MIME
      ? readCsv(decoded.text)
      : ok(TEXT_MIME, "text", textParts(decoded.text));
  }

  if (check.mime === "application/pdf") return readPdf(bytes);
  // A photo or image: its text is read later by the model (INTAKE-5), never here.
  return ok(check.mime, "image", [{ kind: "image", label: "Image", body: "", image_only: true }]);
}

function readCsv(text: string): IntakeRead {
  const firstLine = text.split(/\r\n|\n|\r/, 1)[0] ?? "";
  const split = splitCsvRecords(text, detectCsvDelimiter(firstLine), TEXT_LIMITS.maxCellChars);
  if (!split.ok) return { ok: false, reason: split.error };
  if (split.records.length === 0) return { ok: false, reason: "The file has no text in it." };
  const rows: Cell[][] = [];
  let count = 0;
  let truncated = false;
  for (const [ri, record] of split.records.entries()) {
    const row: Cell[] = [];
    for (const [ci, v] of record.entries()) {
      if (v.trim() === "") continue;
      if (count >= TEXT_LIMITS.maxCellsPerSheet) {
        truncated = true;
        break;
      }
      count += 1;
      // Kept as written: a value like "=SUM(A1:A3)" is text here and is never evaluated.
      row.push({ r: `${columnName(ci)}${ri + 1}`, v });
    }
    if (row.length > 0) rows.push(row);
    if (truncated) break;
  }
  const capped = capBody(cellsBody(rows));
  return ok(CSV_MIME, "csv", [
    {
      kind: "sheet",
      label: "Sheet",
      body: capped.body,
      cells: rows,
      ...((truncated || capped.truncated) && { truncated: true }),
    },
  ]);
}

/** Plain text in parts of at most the part limit, broken at blank lines where possible. */
export function textParts(text: string): TextPart[] {
  const clean = text.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");
  const parts: TextPart[] = [];
  let rest = clean;
  while (rest.length > 0) {
    let cut = rest.length;
    if (cut > TEXT_LIMITS.maxPartChars) {
      const blank = rest.lastIndexOf("\n\n", TEXT_LIMITS.maxPartChars);
      cut = blank > TEXT_LIMITS.maxPartChars / 2 ? blank : TEXT_LIMITS.maxPartChars;
    }
    parts.push({ kind: "paragraph", label: `Part ${parts.length + 1}`, body: rest.slice(0, cut) });
    rest = rest.slice(cut).replace(/^\n+/, "");
  }
  return parts;
}

/** A pasted message: From and Subject as their own parts, apart from the message itself. */
export function readPastedMessage(message: {
  text: string;
  sender: string | null;
  subject: string | null;
}): { reader: ReaderName; readerVersion: string; parts: TextPart[] } {
  const parts: TextPart[] = [];
  if (message.sender) parts.push({ kind: "field", label: "From", body: message.sender });
  if (message.subject) parts.push({ kind: "field", label: "Subject", body: message.subject });
  const body = textParts(message.text);
  body.forEach((part, i) =>
    parts.push({
      ...part,
      kind: "message",
      label: body.length === 1 ? "Message" : `Message, part ${i + 1}`,
    }),
  );
  return { reader: "message", readerVersion: READER_VERSIONS.message, parts: capParts(parts) };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/**
 * The PDF's own text layer, page by page (pdf.js through unpdf; no XFA forms, no font loading, no rendering). A
 * page with almost no text is marked image-only: a scan or a designed brochure page whose words
 * are pictures, which the model reads later. A PDF that needs a password, or can't be opened, is
 * refused.
 */
async function readPdf(bytes: Uint8Array): Promise<IntakeRead> {
  let proxy: Awaited<ReturnType<typeof getDocumentProxy>> | null = null;
  try {
    // pdf.js may take over the buffer it is given, so it gets a copy.
    proxy = await withTimeout(
      getDocumentProxy(bytes.slice(), {
        verbosity: 0,
        enableXfa: false,
        disableFontFace: true,
        useSystemFonts: false,
        stopAtErrors: false,
      }),
      PDF_TIMEOUT_MS,
    );
    const pageCount = Math.min(proxy.numPages, TEXT_LIMITS.maxPdfPages);
    const { text } = await withTimeout(
      extractText(proxy, {
        mergePages: false,
        pages: Array.from({ length: pageCount }, (_, i) => i + 1),
      }),
      PDF_TIMEOUT_MS,
    );
    const parts: TextPart[] = text.map((raw, i) => {
      const capped = capBody(raw.replace(/[ \t]+\n/g, "\n").trim());
      const visible = capped.body.replace(/\s+/g, "").length;
      return {
        kind: "page",
        label: `Page ${i + 1}`,
        body: capped.body,
        ...(visible < IMAGE_ONLY_CHARS && { image_only: true }),
        ...(capped.truncated && { truncated: true }),
      };
    });
    if (parts.length === 0) return { ok: false, reason: "This PDF has no pages." };
    if (proxy.numPages > pageCount) {
      const last = parts[parts.length - 1];
      if (last) last.truncated = true;
    }
    return ok("application/pdf", "pdf", parts);
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const message = error instanceof Error ? error.message : "";
    if (name === "PasswordException") {
      return {
        ok: false,
        reason:
          "This PDF is protected by a password. Remove the password, save it and add it again.",
      };
    }
    if (message === "timeout") {
      return { ok: false, reason: "This PDF took too long to read. Save it again or split it." };
    }
    return {
      ok: false,
      reason: "This PDF couldn't be opened. It may be damaged; save it again and add it.",
    };
  } finally {
    await proxy?.loadingTask.destroy().catch(() => undefined);
  }
}
