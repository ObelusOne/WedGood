import { walkXml, xmlText, XmlError } from "./xml";
import type { ZipArchive } from "./zip";
import {
  capBody,
  capParts,
  cellsBody,
  columnName,
  type Cell,
  type ReadResult,
  type TextPart,
} from "./types";

export const DOCX_READER_VERSION = "1";

/**
 * Word (.docx): the body's paragraphs and tables in order, each a numbered part. Text in a hidden
 * run (`w:vanish`) and tracked deletions are left out: what a person reading the document can't
 * see never becomes text (a defence against hidden instructions, ADR-082). Headers, footers,
 * footnotes and comments are not read.
 */
export function readDocx(zip: ZipArchive): ReadResult {
  const bytes = zip.read("word/document.xml");
  if (!bytes)
    return { ok: false, reason: "This Word file couldn't be read. Save it again and add it." };

  const parts: TextPart[] = [];
  const stack: string[] = [];
  // The block being collected: a top-level paragraph, or a table with its rows and cells.
  let paragraph: string[] | null = null;
  let paragraphDepth = -1;
  let table: { rows: string[][]; depth: number } | null = null;
  let cell: string[] | null = null;
  let cellParagraph: string[] | null = null;
  let runDepth = -1;
  let hiddenRun = false;
  let inText = false;
  let skip = 0; // inside w:del or w:moveFrom

  const write = (text: string) => {
    if (skip > 0 || hiddenRun) return;
    if (table && cellParagraph) cellParagraph.push(text);
    else if (paragraph) paragraph.push(text);
  };
  const push = (part: Omit<TextPart, "label">) => {
    const n = parts.length + 1;
    parts.push({ ...part, label: part.kind === "table" ? `Part ${n} · table` : `Part ${n}` });
  };

  try {
    walkXml(xmlText(bytes), (e) => {
      if (e.type === "open") {
        stack.push(e.name);
        const depth = stack.length;
        switch (e.name) {
          case "w:del":
          case "w:moveFrom":
            skip += 1;
            break;
          case "w:tbl":
            if (!table && !paragraph) table = { rows: [], depth };
            break;
          case "w:tr":
            if (table && depth === table.depth + 1) table.rows.push([]);
            break;
          case "w:tc":
            if (table && depth === table.depth + 2) cell = [];
            break;
          case "w:p":
            if (table && cell) cellParagraph = [];
            else if (!table && !paragraph) {
              paragraph = [];
              paragraphDepth = depth;
            }
            break;
          case "w:r":
            runDepth = depth;
            hiddenRun = false;
            break;
          case "w:vanish":
            // In a run's properties; "w:val" false or 0 turns it off.
            if (runDepth > 0 && stack[depth - 2] === "w:rPr") {
              const val = e.attrs["w:val"];
              hiddenRun = val !== "false" && val !== "0" && val !== "off";
            }
            break;
          case "w:t":
            inText = true;
            break;
          case "w:tab":
            // A run's tab, not a tab stop in the paragraph's properties (w:tabs).
            if (stack[depth - 2] === "w:r") write("\t");
            break;
          case "w:br":
          case "w:cr":
            write("\n");
            break;
          case "w:noBreakHyphen":
            write("-");
            break;
        }
        return;
      }
      if (e.type === "text") {
        if (inText) write(e.text);
        return;
      }
      // close
      const depth = stack.length;
      stack.pop();
      switch (e.name) {
        case "w:del":
        case "w:moveFrom":
          skip = Math.max(0, skip - 1);
          break;
        case "w:t":
          inText = false;
          break;
        case "w:r":
          if (depth === runDepth) {
            runDepth = -1;
            hiddenRun = false;
          }
          break;
        case "w:p":
          if (table && cell && cellParagraph) {
            cell.push(cellParagraph.join(""));
            cellParagraph = null;
          } else if (paragraph && depth === paragraphDepth) {
            const text = paragraph.join("").replace(/[ \t]+$/gm, "");
            paragraph = null;
            if (text.trim() !== "") {
              const capped = capBody(text);
              push({ kind: "paragraph", body: capped.body, truncated: capped.truncated });
            }
          }
          break;
        case "w:tc":
          if (table && cell && depth === table.depth + 2) {
            table.rows[table.rows.length - 1]?.push(cell.join("\n").trim());
            cell = null;
          }
          break;
        case "w:tbl":
          if (table && depth === table.depth) {
            const rows = table.rows.filter((r) => r.some((c) => c !== ""));
            table = null;
            if (rows.length > 0) {
              const cells: Cell[][] = rows.map((row, ri) =>
                row.map((v, ci) => ({ r: `${columnName(ci)}${ri + 1}`, v })),
              );
              const capped = capBody(cellsBody(cells));
              push({ kind: "table", body: capped.body, cells, truncated: capped.truncated });
            }
          }
          break;
      }
    });
  } catch (error) {
    if (error instanceof XmlError) {
      return { ok: false, reason: "This Word file couldn't be read. Save it again and add it." };
    }
    throw error;
  }
  if (parts.length === 0) return { ok: false, reason: "This Word file has no text in it." };
  return { ok: true, reader: "docx", readerVersion: DOCX_READER_VERSION, parts: capParts(parts) };
}
