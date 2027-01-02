/**
 * What a forwarded email gives To check (INTAKE-8, ADR-082): the message's text, its attachments,
 * the original sender of a forwarded message and a clean subject. Pure. The text is kept as data:
 * HTML is turned into plain text and never rendered, and nothing in it is followed.
 */
import {
  decodeCharset,
  decodeHeader,
  leafParts,
  rawHeader,
  type MimeMessage,
  type MimePart,
} from "./mime";

export type MailAddress = { name: string | null; address: string };

const ADDRESS =
  /^[^\s@<>()[\]\\,;:"]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function isMailAddress(value: string): boolean {
  return value.length <= 254 && ADDRESS.test(value);
}

/** The part after @, lower case. */
export function addressDomain(address: string): string {
  return address.slice(address.lastIndexOf("@") + 1).toLowerCase();
}

/**
 * The addresses in an address header (From, To). Handles `"Name, Jr" <a@b>`, `Name <a@b>`, a bare
 * address, comments and groups. Returns null when any entry can't be read, so a crafted From
 * is refused rather than guessed.
 */
export function parseAddressList(raw: string): MailAddress[] | null {
  const text = decodeHeader(raw);
  const entries: string[] = [];
  let current = "";
  let quoted = false;
  let angle = 0;
  let comment = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] as string;
    if (c === "\\" && (quoted || comment > 0)) {
      current += c + (text[i + 1] ?? "");
      i += 1;
      continue;
    }
    if (c === '"' && comment === 0) quoted = !quoted;
    else if (!quoted && c === "(") comment += 1;
    else if (!quoted && c === ")" && comment > 0) comment -= 1;
    else if (!quoted && comment === 0 && c === "<") angle += 1;
    else if (!quoted && comment === 0 && c === ">" && angle > 0) angle -= 1;
    if (!quoted && comment === 0 && angle === 0 && (c === "," || c === ";" || c === ":")) {
      if (c === ":")
        current = ""; // a group's display name
      else {
        entries.push(current);
        current = "";
      }
      continue;
    }
    current += c;
  }
  if (quoted || angle !== 0 || comment !== 0) return null;
  entries.push(current);
  const out: MailAddress[] = [];
  for (const entry of entries) {
    const clean = entry.replace(/\((?:[^()\\]|\\.)*\)/g, " ").trim();
    if (clean === "") continue;
    const angled = /^(.*?)<([^<>]*)>$/.exec(clean);
    const address = (angled ? (angled[2] as string) : clean).trim();
    if (!isMailAddress(address)) return null;
    const name = angled
      ? (angled[1] as string)
          .trim()
          .replace(/^"(.*)"$/, "$1")
          .replace(/\\(.)/g, "$1")
          .trim()
      : "";
    out.push({ name: name === "" ? null : name, address });
  }
  return out;
}

/** "Name <address>", or the address alone, as one line of at most 200 characters. */
export function formatAddress(a: MailAddress): string {
  const name = a.name?.replace(/[\u0000-\u001f\u007f<>"]/g, "").trim();
  const text = name ? `${name} <${a.address}>` : a.address;
  return text.length > 200 ? a.address.slice(0, 200) : text;
}

const FORWARD_PREFIX = /^(?:\s*(?:fwd?|fw|tr|wg|rv|enc|doorst)\s*:\s*)+/i;

/** The subject without "Fwd:" and its cousins; null when nothing is left. */
export function cleanSubject(raw: string | null): string | null {
  if (raw === null) return null;
  const text = decodeHeader(raw)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(FORWARD_PREFIX, "")
    .trim();
  if (text === "") return null;
  return text.length > 200 ? `${text.slice(0, 199).trimEnd()}…` : text;
}

// ---------------------------------------------------------------- HTML as text
const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  euro: "€",
  pound: "£",
  copy: "©",
  reg: "®",
  trade: "™",
  bull: "•",
  middot: "·",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n =
        code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/**
 * Plain text from an HTML email body: scripts, styles and comments dropped, block ends and line
 * breaks kept as new lines, table cells spaced, entities decoded. Never rendered.
 */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style|head|title|template)\b[\s\S]*?<\/\1\s*>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote|section|article|header|footer)\s*>/gi, "\n")
      .replace(/<(p|div|tr|li|h[1-6]|table|blockquote)\b[^>]*>/gi, "\n")
      .replace(/<\/t[dh]\s*>/gi, "\t")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/ /g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------- body and attachments
export type MailAttachment = {
  filename: string | null;
  /** The type the message declared, lower case. */
  type: string;
  bytes: Uint8Array;
};

export type MailContent = {
  text: string;
  attachments: MailAttachment[];
  /** Messages forwarded as message/rfc822 parts. */
  forwarded: MimeMessage[];
};

const textOf = (part: MimePart) => decodeCharset(part.body, part.params.charset);
const isAttachment = (part: MimePart) =>
  part.disposition === "attachment" || (part.filename !== null && !part.type.startsWith("text/"));

/**
 * The message's own text (text/plain preferred, else its HTML as text), the files attached and any
 * messages forwarded as parts. An image embedded in the HTML (inside multipart/related, with a
 * Content-ID, such as a logo) isn't an attachment; a photo attached inline (as phones send them)
 * is.
 */
export function mailContent(message: MimeMessage): MailContent {
  const texts: string[] = [];
  const attachments: MailAttachment[] = [];
  const forwarded: MimeMessage[] = [];

  const visit = (part: MimePart, inRelated: boolean) => {
    if (part.type === "multipart/alternative") {
      // One version of the same text: plain, else HTML, else the first nested section.
      const plain = part.children.find((c) => c.type === "text/plain" && !isAttachment(c));
      const html = part.children.find((c) => c.type === "text/html" && !isAttachment(c));
      const chosen = plain ?? html ?? part.children.find((c) => c.type.startsWith("multipart/"));
      if (chosen) visit(chosen, inRelated);
      // A file marked as an attachment inside a version not chosen is still a file.
      for (const c of part.children) {
        if (c === chosen) continue;
        for (const leaf of leafParts(c)) {
          if (leaf.disposition === "attachment") {
            attachments.push({ filename: leaf.filename, type: leaf.type, bytes: leaf.body });
          }
        }
      }
      return;
    }
    if (part.type.startsWith("multipart/")) {
      for (const c of part.children) visit(c, inRelated || part.type === "multipart/related");
      return;
    }
    if (part.type === "message/rfc822" && part.message) {
      forwarded.push(part.message);
      // Its own text and files are what was forwarded, so they belong to this message too.
      const inner = mailContent(part.message);
      const header = forwardedHeader(part.message);
      texts.push([header, inner.text].filter(Boolean).join("\n\n"));
      attachments.push(...inner.attachments);
      forwarded.push(...inner.forwarded);
      return;
    }
    if (
      inRelated &&
      part.contentId &&
      part.type.startsWith("image/") &&
      part.disposition !== "attachment"
    ) {
      return;
    }
    if (isAttachment(part)) {
      attachments.push({ filename: part.filename, type: part.type, bytes: part.body });
      return;
    }
    if (part.type === "text/plain") texts.push(textOf(part));
    else if (part.type === "text/html") texts.push(htmlToText(textOf(part)));
    else if (part.body.length > 0) {
      attachments.push({ filename: part.filename, type: part.type, bytes: part.body });
    }
  };
  visit(message.root, false);
  return {
    text: texts
      .map((t) => t.trim())
      .filter(Boolean)
      .join("\n\n"),
    attachments,
    forwarded,
  };
}

function forwardedHeader(message: MimeMessage): string {
  const lines = ["---------- Forwarded message ----------"];
  for (const [label, name] of [
    ["From", "from"],
    ["Date", "date"],
    ["Subject", "subject"],
    ["To", "to"],
  ] as const) {
    const raw = rawHeader(message.headers, name);
    if (raw) lines.push(`${label}: ${decodeHeader(raw).replace(/\s+/g, " ").trim()}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- the original sender
const MARKERS = [
  /^-{2,}\s*forwarded message\s*-{2,}$/i,
  /^begin forwarded message:?$/i,
  /^-{2,}\s*original message\s*-{2,}$/i,
  /^_{10,}$/,
  /^-{2,}\s*(?:mensaje reenviado|message transféré|weitergeleitete nachricht)\s*-{2,}$/i,
];
const FROM_LINE = /^(?:>\s*)*\**\s*(?:from|de|von|van)\s*:\s*\**\s*(.+)$/i;

/**
 * Who first sent a forwarded message: the From of a message/rfc822 part, else the first From line
 * within a dozen lines after a forwarding marker ("---------- Forwarded message ---------",
 * "Begin forwarded message:", Outlook's rule). Null when there is none or it can't be read.
 */
export function originalSender(content: MailContent): MailAddress | null {
  const inner = content.forwarded[0];
  if (inner) {
    const from = parseAddressList(rawHeader(inner.headers, "from") ?? "");
    if (from && from.length === 1) return from[0] ?? null;
  }
  const lines = content.text.split("\n").map((l) => l.trim());
  for (let i = 0; i < lines.length; i += 1) {
    if (!MARKERS.some((m) => m.test(lines[i] as string))) continue;
    for (const line of lines.slice(i + 1, i + 13)) {
      const m = FROM_LINE.exec(line);
      if (!m) continue;
      // Outlook writes "Name <a@b>" or "Name [mailto:a@b]".
      const value = (m[1] as string).replace(/\[mailto:([^\]]+)\]/i, "<$1>").trim();
      const parsed = parseAddressList(value);
      return parsed && parsed.length === 1 ? (parsed[0] ?? null) : null;
    }
    return null;
  }
  return null;
}
