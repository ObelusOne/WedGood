/**
 * What the readers found in a document, in a few words for To check (INTAKE-2): "2 pages",
 * "3 pages · 1 without text", "6 parts", "2 sheets". Nothing for a photo or a pasted message,
 * whose row already says what it is, or before anything was read.
 */

export type TextPartKind = "page" | "paragraph" | "table" | "sheet" | "field" | "message" | "image";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function textSummary(parts: readonly { kind: string; imageOnly: boolean }[]): string | null {
  if (parts.length === 0) return null;
  const pages = parts.filter((p) => p.kind === "page");
  if (pages.length > 0) {
    const blank = pages.filter((p) => p.imageOnly).length;
    const count = plural(pages.length, "page", "pages");
    if (blank === 0) return count;
    return blank === pages.length ? `${count}, no text layer` : `${count} · ${blank} without text`;
  }
  const sheets = parts.filter((p) => p.kind === "sheet").length;
  if (sheets > 0) return plural(sheets, "sheet", "sheets");
  const blocks = parts.filter((p) => p.kind === "paragraph" || p.kind === "table").length;
  if (blocks > 0) return plural(blocks, "part", "parts");
  return null;
}
