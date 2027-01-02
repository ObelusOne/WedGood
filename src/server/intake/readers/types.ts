/** What every intake reader produces (INTAKE-2): ordered parts for `document_texts`. */

export type Cell = { r: string; v: string };

export type TextPart = {
  kind: "page" | "paragraph" | "table" | "sheet" | "field" | "message" | "image";
  label: string;
  body: string;
  cells?: Cell[][];
  image_only?: boolean;
  truncated?: boolean;
};

export type ReaderName = "pdf" | "docx" | "xlsx" | "csv" | "text" | "message" | "image";

export type ReadResult =
  | { ok: true; reader: ReaderName; readerVersion: string; parts: TextPart[] }
  | { ok: false; reason: string };

/** Caps shared by the readers; `document_texts` enforces the per-part body limit again. */
export const TEXT_LIMITS = {
  maxPartChars: 60_000,
  maxTotalChars: 500_000,
  maxParts: 2000,
  maxPdfPages: 300,
  maxSheets: 50,
  maxCellsPerSheet: 20_000,
  maxCellChars: 10_000,
} as const;

/** "A", "B", … "Z", "AA" for a zero-based column. */
export function columnName(index: number): string {
  let name = "";
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** Cuts a body to the per-part limit, saying whether it was cut. */
export function capBody(body: string): { body: string; truncated: boolean } {
  return body.length > TEXT_LIMITS.maxPartChars
    ? { body: body.slice(0, TEXT_LIMITS.maxPartChars), truncated: true }
    : { body, truncated: false };
}

/**
 * Applies the document-wide limits: at most `maxParts` parts and `maxTotalChars` characters. The
 * part where a limit is reached is marked truncated and later parts are dropped.
 */
export function capParts(parts: TextPart[]): TextPart[] {
  const out: TextPart[] = [];
  let total = 0;
  for (const part of parts) {
    if (out.length >= TEXT_LIMITS.maxParts) {
      const last = out[out.length - 1];
      if (last) last.truncated = true;
      break;
    }
    const room = TEXT_LIMITS.maxTotalChars - total;
    if (room <= 0) {
      const last = out[out.length - 1];
      if (last) last.truncated = true;
      break;
    }
    if (part.body.length > room) {
      out.push({ ...part, body: part.body.slice(0, room), truncated: true });
      break;
    }
    out.push(part);
    total += part.body.length;
  }
  return out;
}

/** Rows of cells as text: cells separated by tabs, rows by line breaks. */
export function cellsBody(rows: Cell[][]): string {
  return rows.map((row) => row.map((c) => c.v.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
}
