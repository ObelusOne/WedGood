import { walkXml, xmlText, XmlError } from "./xml";
import type { ZipArchive } from "./zip";
import {
  capBody,
  capParts,
  cellsBody,
  TEXT_LIMITS,
  type Cell,
  type ReadResult,
  type TextPart,
} from "./types";

export const XLSX_READER_VERSION = "1";

const UNREADABLE = "This Excel file couldn't be read. Save it again and add it.";

type Style = "date" | "datetime" | "time" | "percent" | null;

/** Built-in number formats (ECMA-376 18.8.30) that show a percentage, date or time. */
function builtinStyle(id: number): Style {
  if (id === 9 || id === 10) return "percent";
  if (id >= 14 && id <= 17) return "date";
  if (id === 22) return "datetime";
  if ((id >= 18 && id <= 21) || (id >= 45 && id <= 47)) return "time";
  return null;
}

/** An element's name without its namespace prefix ("x:c" is "c"). */
const local = (name: string) => name.slice(name.indexOf(":") + 1);

function styleOfFormat(code: string): Style {
  // Ignore quoted text, escaped characters and [colour]/[locale] parts before looking for tokens.
  const bare = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
  if (bare.includes("%")) return "percent";
  if (/[dy]/i.test(bare)) return /[hs]/i.test(bare) ? "datetime" : "date";
  if (/h/i.test(bare) && /[ms]/i.test(bare)) return "time";
  return null;
}

function readXml(zip: ZipArchive, path: string): string | null {
  const bytes = zip.read(path);
  return bytes ? xmlText(bytes) : null;
}

/** "xl/worksheets/sheet1.xml" from a relationship target, relative to xl/ or absolute. */
function resolveTarget(target: string): string {
  const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  const out: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === "..") out.pop();
    else if (seg !== "." && seg !== "") out.push(seg);
  }
  return out.join("/");
}

/** An Excel serial day number as an ISO date (or date and time), in the workbook's date system. */
export function serialToIso(serial: number, date1904: boolean, withTime: boolean): string | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2958465) return null;
  // 1900 system: day 1 is 1900-01-01 and Excel counts a 29 Feb 1900 that never existed, so
  // counting from 1899-12-30 is right from 1 March 1900 (serial 61) on.
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  if (!date1904 && serial < 61) return null;
  const ms = base + Math.round(serial * 86400) * 1000;
  const iso = new Date(ms).toISOString();
  return withTime ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
}

function formatNumber(raw: string, style: Style, date1904: boolean): string {
  const value = Number(raw);
  if (!Number.isFinite(value)) return raw;
  if (style === "date" || style === "datetime") {
    return serialToIso(value, date1904, style === "datetime") ?? raw;
  }
  if (style === "time" && value >= 0 && value < 1) {
    const minutes = Math.round(value * 24 * 60);
    return `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  }
  if (style === "percent") {
    const pct = Math.round(value * 100 * 10000) / 10000;
    return `${pct}%`;
  }
  return raw;
}

/**
 * Excel (.xlsx): each sheet as a table with cell references, in workbook order. Formulas are never
 * evaluated: a cell shows the value Excel saved with it, and a formula with no saved value is left
 * out. Dates and percentages are shown as the cell displays them; other numbers as stored. Hidden
 * sheets are read and labelled hidden.
 */
export function readXlsx(zip: ZipArchive): ReadResult {
  const workbook = readXml(zip, "xl/workbook.xml");
  const relsXml = readXml(zip, "xl/_rels/workbook.xml.rels");
  if (!workbook || !relsXml) return { ok: false, reason: UNREADABLE };

  try {
    const rels = new Map<string, string>();
    walkXml(relsXml, (e) => {
      if (e.type === "open" && local(e.name) === "Relationship" && e.attrs.Id && e.attrs.Target) {
        rels.set(e.attrs.Id, resolveTarget(e.attrs.Target));
      }
    });
    const sheets: { name: string; path: string; hidden: boolean }[] = [];
    let date1904 = false;
    walkXml(workbook, (e) => {
      if (e.type !== "open") return;
      if (local(e.name) === "workbookPr") {
        date1904 = e.attrs.date1904 === "1" || e.attrs.date1904 === "true";
      }
      if (local(e.name) === "sheet") {
        const path = rels.get(e.attrs["r:id"] ?? "");
        if (path) {
          sheets.push({
            name: (e.attrs.name ?? "Sheet").slice(0, 150),
            path,
            hidden: e.attrs.state === "hidden" || e.attrs.state === "veryHidden",
          });
        }
      }
    });
    if (sheets.length === 0) return { ok: false, reason: UNREADABLE };

    const shared: string[] = [];
    const sharedXml = readXml(zip, "xl/sharedStrings.xml");
    if (sharedXml) {
      let current: string[] | null = null;
      let inText = false;
      let phonetic = 0;
      walkXml(sharedXml, (raw) => {
        const e = raw.type === "text" ? raw : { ...raw, name: local(raw.name) };
        if (e.type === "open") {
          if (e.name === "si") current = [];
          else if (e.name === "rPh") phonetic += 1;
          else if (e.name === "t") inText = true;
        } else if (e.type === "close") {
          if (e.name === "si" && current) {
            shared.push(current.join(""));
            current = null;
          } else if (e.name === "rPh") phonetic -= 1;
          else if (e.name === "t") inText = false;
        } else if (inText && current && phonetic === 0) current.push(e.text);
      });
    }

    const styles: Style[] = [];
    const stylesXml = readXml(zip, "xl/styles.xml");
    if (stylesXml) {
      const custom = new Map<number, string>();
      let inCellXfs = false;
      walkXml(stylesXml, (raw) => {
        const e = raw.type === "text" ? raw : { ...raw, name: local(raw.name) };
        if (e.type === "open") {
          if (e.name === "numFmt" && e.attrs.numFmtId) {
            custom.set(Number(e.attrs.numFmtId), e.attrs.formatCode ?? "");
          } else if (e.name === "cellXfs") inCellXfs = true;
          else if (e.name === "xf" && inCellXfs) {
            const id = Number(e.attrs.numFmtId ?? "0");
            const code = custom.get(id);
            styles.push(code !== undefined ? styleOfFormat(code) : builtinStyle(id));
          }
        } else if (e.type === "close" && e.name === "cellXfs") inCellXfs = false;
      });
    }

    const parts: TextPart[] = [];
    for (const sheet of sheets.slice(0, TEXT_LIMITS.maxSheets)) {
      const xml = readXml(zip, sheet.path);
      if (xml === null) return { ok: false, reason: UNREADABLE };
      const rows = new Map<number, Cell[]>();
      let cellCount = 0;
      let truncated = false;
      let cell: { r: string; t: string; s: number; value: string[]; inline: string[] } | null =
        null;
      let inValue = false;
      let inInline = false;
      walkXml(xml, (raw) => {
        const e = raw.type === "text" ? raw : { ...raw, name: local(raw.name) };
        if (e.type === "open") {
          if (e.name === "c") {
            cell = {
              r: (e.attrs.r ?? "").toUpperCase(),
              t: e.attrs.t ?? "n",
              s: Number(e.attrs.s ?? "0"),
              value: [],
              inline: [],
            };
          } else if (e.name === "v") inValue = true;
          else if (e.name === "t" && cell?.t === "inlineStr") inInline = true;
        } else if (e.type === "text") {
          if (cell && inValue) cell.value.push(e.text);
          else if (cell && inInline) cell.inline.push(e.text);
        } else if (e.name === "v") inValue = false;
        else if (e.name === "t") inInline = false;
        else if (e.name === "c" && cell) {
          const c = cell;
          cell = null;
          const raw = c.value.join("");
          let v: string;
          if (c.t === "inlineStr") v = c.inline.join("");
          else if (c.t === "s") v = shared[Number(raw)] ?? "";
          else if (c.t === "b") v = raw === "1" ? "TRUE" : raw === "" ? "" : "FALSE";
          else if (c.t === "n" && raw !== "") v = formatNumber(raw, styles[c.s] ?? null, date1904);
          else v = raw; // str (a formula's saved text), e (an error such as #N/A), d (ISO date)
          if (v === "" || !/^[A-Z]{1,3}[0-9]{1,7}$/.test(c.r)) return;
          if (cellCount >= TEXT_LIMITS.maxCellsPerSheet) {
            truncated = true;
            return;
          }
          cellCount += 1;
          const row = Number(c.r.replace(/^[A-Z]+/, ""));
          const list = rows.get(row) ?? [];
          list.push({ r: c.r, v: v.slice(0, TEXT_LIMITS.maxCellChars) });
          rows.set(row, list);
        }
      });
      const ordered = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, cells]) => cells);
      const capped = capBody(cellsBody(ordered));
      parts.push({
        kind: "sheet",
        label: `Sheet: ${sheet.name}${sheet.hidden ? " (hidden)" : ""}`,
        body: capped.body,
        cells: ordered,
        ...((truncated || capped.truncated) && { truncated: true }),
      });
    }
    if (sheets.length > TEXT_LIMITS.maxSheets) {
      const last = parts[parts.length - 1];
      if (last) last.truncated = true;
    }
    if (parts.every((p) => p.body.trim() === "")) {
      return { ok: false, reason: "This Excel file has no values in it." };
    }
    return { ok: true, reader: "xlsx", readerVersion: XLSX_READER_VERSION, parts: capParts(parts) };
  } catch (error) {
    if (error instanceof XmlError) return { ok: false, reason: UNREADABLE };
    throw error;
  }
}
