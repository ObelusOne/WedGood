/**
 * A narrow reader for forwarded email (INTAKE-8, ADR-082): RFC 5322 headers, RFC 2047 encoded
 * words, RFC 2231 parameters, nested multipart and message/rfc822 parts, base64 and
 * quoted-printable. Pure and dependency-free. Mail is untrusted: every limit below is checked, a
 * message that breaks one is refused rather than read in part, and nothing is ever rendered as
 * HTML or followed as an instruction.
 */

export const MIME_LIMITS = {
  /** Nested multipart or message/rfc822 levels. */
  maxDepth: 8,
  /** Parts in the whole message, counting every level. */
  maxParts: 200,
  /** Header block of one part. */
  maxHeaderBytes: 64 * 1024,
} as const;

export type MimeHeader = { name: string; value: string };

export type MimePart = {
  headers: MimeHeader[];
  /** Lower-case type/subtype; text/plain when the part doesn't say. */
  type: string;
  params: Record<string, string>;
  disposition: "inline" | "attachment" | null;
  filename: string | null;
  contentId: string | null;
  /** Decoded bytes of a leaf part (transfer encoding removed); empty for multipart. */
  body: Uint8Array;
  children: MimePart[];
  /** The message inside a message/rfc822 part. */
  message: MimeMessage | null;
};

export type MimeMessage = { headers: MimeHeader[]; root: MimePart };

export type MimeResult = { ok: true; message: MimeMessage } | { ok: false; reason: string };

// ---------------------------------------------------------------- bytes and strings
/** One character per byte (0–255), so positions match the bytes exactly. */
function binary(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return out;
}

function toBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

/**
 * Decodes text in the named charset. An unknown or missing label falls back to UTF-8 (with
 * replacement characters), which is what mail clients do for mislabelled mail.
 */
export function decodeCharset(bytes: Uint8Array, charset: string | undefined): string {
  const label = (charset ?? "utf-8").trim().toLowerCase() || "utf-8";
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(label);
  } catch {
    decoder = new TextDecoder("utf-8");
  }
  return decoder.decode(bytes);
}

// ---------------------------------------------------------------- transfer encodings
export function decodeBase64(s: string): Uint8Array {
  const clean = s.replace(/[^A-Za-z0-9+/]/g, "");
  const usable = clean.slice(0, clean.length - (clean.length % 4 === 1 ? 1 : 0));
  const padded = usable + "=".repeat((4 - (usable.length % 4)) % 4);
  return toBytes(atob(padded));
}

export function decodeQuotedPrintable(s: string): Uint8Array {
  const joined = s.replace(/=\r?\n/g, "");
  const out: number[] = [];
  for (let i = 0; i < joined.length; i += 1) {
    const c = joined.charCodeAt(i);
    if (c === 0x3d && /^[0-9A-Fa-f]{2}$/.test(joined.slice(i + 1, i + 3))) {
      out.push(parseInt(joined.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      out.push(c & 0xff);
    }
  }
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------- headers
function splitHead(raw: string): { head: string; body: string } {
  // A part with no headers starts with its blank line.
  if (raw.startsWith("\r\n")) return { head: "", body: raw.slice(2) };
  if (raw.startsWith("\n")) return { head: "", body: raw.slice(1) };
  const crlf = raw.indexOf("\r\n\r\n");
  const lf = raw.indexOf("\n\n");
  if (crlf !== -1 && (lf === -1 || crlf < lf)) {
    return { head: raw.slice(0, crlf), body: raw.slice(crlf + 4) };
  }
  if (lf !== -1) return { head: raw.slice(0, lf), body: raw.slice(lf + 2) };
  // Headers only, or a body with no headers at all (which the caller checks).
  return { head: raw, body: "" };
}

function parseHeaders(head: string): MimeHeader[] | null {
  const headers: MimeHeader[] = [];
  for (const line of head.split(/\r?\n/)) {
    if (line === "") continue;
    if (/^[ \t]/.test(line)) {
      const last = headers.at(-1);
      if (!last) return null;
      last.value += ` ${line.trim()}`;
      continue;
    }
    const colon = line.indexOf(":");
    if (colon <= 0 || !/^[\x21-\x39\x3b-\x7e]+$/.test(line.slice(0, colon))) return null;
    headers.push({ name: line.slice(0, colon).toLowerCase(), value: line.slice(colon + 1).trim() });
  }
  return headers;
}

/** The first header of that name, as raw text (bytes as characters); null when absent. */
export function rawHeader(headers: readonly MimeHeader[], name: string): string | null {
  return headers.find((h) => h.name === name.toLowerCase())?.value ?? null;
}

export function headerCount(headers: readonly MimeHeader[], name: string): number {
  return headers.filter((h) => h.name === name.toLowerCase()).length;
}

/**
 * A header's text for people: encoded words decoded (whitespace between adjacent ones dropped)
 * and raw 8-bit bytes read as UTF-8, as modern mail sends them.
 */
export function decodeHeader(raw: string): string {
  const utf8 = /[\x80-\xff]/.test(raw) ? decodeCharset(toBytes(raw), "utf-8") : raw;
  return utf8
    .replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)/g, "$1")
    .replace(
      /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g,
      (_, charset: string, enc: string, text: string) => {
        const bytes =
          enc.toUpperCase() === "B"
            ? decodeBase64(text)
            : decodeQuotedPrintable(text.replace(/_/g, " "));
        return decodeCharset(bytes, charset.split("*")[0]);
      },
    );
}

/** `type/subtype; a=b; c="d"` with RFC 2231 continuations and charsets. */
export function parseParams(raw: string): { value: string; params: Record<string, string> } {
  const segments: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    if (c === '"' && raw[i - 1] !== "\\") quoted = !quoted;
    if (c === ";" && !quoted) {
      segments.push(current);
      current = "";
    } else current += c;
  }
  segments.push(current);
  const value = (segments.shift() ?? "").trim().toLowerCase();
  const simple: Record<string, string> = {};
  const extended = new Map<string, { charset: string; pieces: Map<number, string> }>();
  for (const segment of segments) {
    const eq = segment.indexOf("=");
    if (eq <= 0) continue;
    const key = segment.slice(0, eq).trim().toLowerCase();
    let v = segment.slice(eq + 1).trim();
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
      v = v.slice(1, -1).replace(/\\(.)/g, "$1");
    }
    const m = /^([a-z0-9_.-]+)\*(?:(\d{1,3})\*?)?$/.exec(key);
    if (!m) {
      simple[key] = v;
      continue;
    }
    const name = m[1] as string;
    const index = m[2] === undefined ? 0 : Number(m[2]);
    const encoded = key.endsWith("*");
    const entry = extended.get(name) ?? { charset: "utf-8", pieces: new Map<number, string>() };
    if (encoded && index === 0) {
      const parts = /^([^']*)'[^']*'(.*)$/.exec(v);
      if (parts) {
        entry.charset = parts[1] || "utf-8";
        v = parts[2] as string;
      }
    }
    entry.pieces.set(index, encoded ? v : v.replace(/%/g, "%25"));
    extended.set(name, entry);
  }
  const params = { ...simple };
  for (const [name, { charset, pieces }] of extended) {
    const joined = [...pieces.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, piece]) => piece)
      .join("");
    const bytes = toBytes(
      joined.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) =>
        String.fromCharCode(parseInt(hex, 16)),
      ),
    );
    params[name] = decodeCharset(bytes, charset);
  }
  return { value, params };
}

// ---------------------------------------------------------------- parts
type Budget = { parts: number };

function parsePart(
  raw: string,
  depth: number,
  budget: Budget,
  defaultType: string,
): MimePart | string {
  budget.parts += 1;
  if (budget.parts > MIME_LIMITS.maxParts) return "The message has too many parts.";
  if (depth > MIME_LIMITS.maxDepth) return "The message is nested too deeply.";
  const { head, body } = splitHead(raw);
  if (head.length > MIME_LIMITS.maxHeaderBytes) return "A header block is too long.";
  const headers = parseHeaders(head);
  if (!headers) return "The message's headers couldn't be read.";
  const ct = parseParams(rawHeader(headers, "content-type") ?? defaultType);
  const type = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(ct.value) ? ct.value : "text/plain";
  const cd = parseParams(rawHeader(headers, "content-disposition") ?? "");
  const disposition =
    cd.value === "attachment" ? "attachment" : cd.value === "inline" ? "inline" : null;
  const rawName = cd.params.filename ?? ct.params.name ?? null;
  const filename = rawName === null ? null : decodeHeader(rawName).trim() || null;
  const cid = rawHeader(headers, "content-id");
  const part: MimePart = {
    headers,
    type,
    params: ct.params,
    disposition,
    filename,
    contentId: cid ? cid.replace(/^<|>$/g, "").trim() || null : null,
    body: new Uint8Array(),
    children: [],
    message: null,
  };

  if (type.startsWith("multipart/")) {
    const boundary = ct.params.boundary;
    if (!boundary || boundary.length > 200) return "A multipart section has no boundary.";
    const childDefault = type === "multipart/digest" ? "message/rfc822" : "text/plain";
    for (const section of splitMultipart(body, boundary)) {
      const child = parsePart(section, depth + 1, budget, childDefault);
      if (typeof child === "string") return child;
      part.children.push(child);
    }
    return part;
  }

  const encoding = (rawHeader(headers, "content-transfer-encoding") ?? "7bit").trim().toLowerCase();
  part.body =
    encoding === "base64"
      ? decodeBase64(body)
      : encoding === "quoted-printable"
        ? decodeQuotedPrintable(body)
        : toBytes(body);

  if (type === "message/rfc822") {
    // Forwarded inline or as an attachment (Outlook): read either way, so its sender can be
    // matched. Its parts count against the same limits.
    const inner = parseMessageAt(binary(part.body), depth + 1, budget);
    if (typeof inner === "string") return inner;
    part.message = inner;
  }
  return part;
}

function splitMultipart(body: string, boundary: string): string[] {
  const delimiter = `--${boundary}`;
  const sections: string[] = [];
  let start = -1;
  let pos = 0;
  while (pos <= body.length) {
    const at = body.indexOf(delimiter, pos);
    if (at === -1) break;
    const atLineStart = at === 0 || body[at - 1] === "\n";
    const after = body.slice(at + delimiter.length, at + delimiter.length + 2);
    if (!atLineStart) {
      pos = at + delimiter.length;
      continue;
    }
    if (start !== -1) {
      // The line break before the delimiter belongs to the delimiter.
      let end = at;
      if (body[end - 1] === "\n") end -= 1;
      if (body[end - 1] === "\r") end -= 1;
      sections.push(body.slice(start, end));
    }
    if (after === "--") return sections;
    const lineEnd = body.indexOf("\n", at);
    if (lineEnd === -1) return sections;
    start = lineEnd + 1;
    pos = start;
  }
  // No closing delimiter: keep what was opened, as mail clients do.
  if (start !== -1 && start < body.length) sections.push(body.slice(start));
  return sections;
}

function parseMessageAt(raw: string, depth: number, budget: Budget): MimeMessage | string {
  const root = parsePart(raw, depth, budget, "text/plain");
  if (typeof root === "string") return root;
  return { headers: root.headers, root };
}

/** Reads a whole message. Refuses one without a From or with headers it can't read. */
export function parseMessage(bytes: Uint8Array): MimeResult {
  const raw = binary(bytes);
  const message = parseMessageAt(raw, 0, { parts: 0 });
  if (typeof message === "string") return { ok: false, reason: message };
  if (message.headers.length === 0 || rawHeader(message.headers, "from") === null) {
    return { ok: false, reason: "This isn't an email message." };
  }
  return { ok: true, message };
}

/** Every part, depth first, not entering forwarded messages. */
export function leafParts(part: MimePart): MimePart[] {
  return part.children.length > 0 ? part.children.flatMap(leafParts) : [part];
}
