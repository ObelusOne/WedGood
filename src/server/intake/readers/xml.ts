/**
 * A narrow XML tokenizer for the parts of Word and Excel files (INTAKE-2). It understands
 * elements, attributes, text, CDATA, comments and processing instructions, and the five predefined
 * entities plus numeric character references. A document type declaration is refused outright, so
 * no entity can be defined, expanded or fetched (no XXE, no "billion laughs"). Names keep their
 * namespace prefix ("w:p"), which is all these fixed Office schemas need.
 */

export type XmlEvent =
  | { type: "open"; name: string; attrs: Readonly<Record<string, string>>; selfClosing: boolean }
  | { type: "close"; name: string }
  | { type: "text"; text: string };

export class XmlError extends Error {}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

export function decodeEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (whole, ref: string) => {
    if (ref.startsWith("#")) {
      const code = ref[1] === "x" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      // Code points XML allows; anything else stays as written.
      if (
        code === 0x9 ||
        code === 0xa ||
        code === 0xd ||
        (code >= 0x20 && code <= 0xd7ff) ||
        (code >= 0xe000 && code <= 0xfffd) ||
        (code >= 0x10000 && code <= 0x10ffff)
      ) {
        return String.fromCodePoint(code);
      }
      return whole;
    }
    return ENTITIES[ref] ?? whole;
  });
}

const ATTR = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

function parseTag(inner: string): {
  name: string;
  attrs: Record<string, string>;
  selfClosing: boolean;
} {
  const selfClosing = inner.endsWith("/");
  const body = selfClosing ? inner.slice(0, -1) : inner;
  const nameMatch = /^[^\s/>]+/.exec(body);
  if (!nameMatch) throw new XmlError("Malformed tag");
  const attrs: Record<string, string> = {};
  for (const m of body.slice(nameMatch[0].length).matchAll(ATTR)) {
    const key = m[1];
    if (key !== undefined) attrs[key] = decodeEntities(m[3] ?? m[4] ?? "");
  }
  return { name: nameMatch[0], attrs, selfClosing };
}

/** Walks the document, calling `onEvent` for each element and text run. Throws XmlError. */
export function walkXml(xml: string, onEvent: (event: XmlEvent) => void): void {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new XmlError("Document type declarations are refused");
  let i = 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) {
      const text = xml.slice(i);
      if (text !== "") onEvent({ type: "text", text: decodeEntities(text) });
      break;
    }
    if (lt > i) onEvent({ type: "text", text: decodeEntities(xml.slice(i, lt)) });
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      if (end < 0) throw new XmlError("Unclosed comment");
      i = end + 3;
    } else if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      if (end < 0) throw new XmlError("Unclosed CDATA");
      onEvent({ type: "text", text: xml.slice(lt + 9, end) });
      i = end + 3;
    } else if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt + 2);
      if (end < 0) throw new XmlError("Unclosed processing instruction");
      i = end + 2;
    } else if (xml.startsWith("</", lt)) {
      const end = xml.indexOf(">", lt + 2);
      if (end < 0) throw new XmlError("Unclosed tag");
      onEvent({ type: "close", name: xml.slice(lt + 2, end).trim() });
      i = end + 1;
    } else {
      // Find the tag's end outside quoted attribute values.
      let j = lt + 1;
      let quote: string | null = null;
      for (; j < n; j++) {
        const ch = xml[j];
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === ">") break;
      }
      if (j >= n) throw new XmlError("Unclosed tag");
      const tag = parseTag(xml.slice(lt + 1, j).trim());
      onEvent({ type: "open", ...tag });
      if (tag.selfClosing) onEvent({ type: "close", name: tag.name });
      i = j + 1;
    }
  }
}

/** Decodes an XML part's bytes (Office writes UTF-8; UTF-16 with a byte-order mark is allowed). */
export function xmlText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}
