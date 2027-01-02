import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  ALLOWED_MIME_TYPES,
  defaultTitleFromName,
  MAX_DOCUMENT_BYTES,
  sanitizeDisplayName,
} from "@/domain/documents/validate";
import {
  MAX_PASTE_BYTES,
  MAX_PASTE_CHARS,
  normalizePastedText,
  pastedTitle,
  utf8Length,
} from "@/domain/intake/paste";
import {
  MAX_INBOUND_ATTACHMENTS,
  MAX_INBOUND_BYTES,
  MESSAGE_TEXT_NAME,
  matchRecord,
  recipientLocalPart,
  skipReasonFor,
  type RefusalReason,
  type SkippedFile,
} from "@/domain/mail/forwarding";
import {
  addressDomain,
  cleanSubject,
  formatAddress,
  mailContent,
  originalSender,
  parseAddressList,
} from "@/domain/mail/message";
import { headerCount, parseMessage, rawHeader } from "@/domain/mail/mime";
import { parseAuthResults, senderAuthenticated } from "@/domain/mail/sender-auth";
import type { Database } from "@/server/db/database.types";
import { storeValidatedDocument } from "@/server/documents/upload";
import { readIntakeFile, readPastedMessage } from "@/server/intake/readers";
import type { ReaderName, TextPart } from "@/server/intake/readers/types";
import type { InboundMailConfig } from "./config";
import { relayProvider } from "./relay";

/**
 * Receives one forwarded message (INTAKE-8, ADR-082). In order: the setup, the size cap, the
 * signature over the raw bytes (nothing is parsed before it passes), the message, the sender's
 * authentication, then the database finds the wedding and the member and claims the Message-ID.
 * Only then is anything stored: the message text and each attachment go through the intake
 * readers and the upload intents as the member, and become To check items. A refusal after the
 * signature is counted, never stored. A failure part-way answers 503 so the relay retries; every
 * step is keyed to the message, so a retry finishes the same items.
 */

export type InboundOutcome =
  | { outcome: "accepted" | "duplicate"; items: number }
  | { outcome: "refused"; reason: RefusalReason | "too_large" | "signature" | "stale" }
  | { outcome: "unconfigured" | "retry" };

export type InboundResponse = { status: number; body: InboundOutcome };

export type ReceiveDeps = {
  config: InboundMailConfig;
  admin: SupabaseClient<Database> | null;
  nowSeconds: () => number;
  /** Called with the new items, for reading them when the owner has turned reading on. */
  onItems?: (weddingId: string, actorId: string, itemIds: string[]) => Promise<void>;
};

const respond = (status: number, body: InboundOutcome): InboundResponse => ({ status, body });
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

const REFUSAL_STATUS: Record<RefusalReason | "too_large", number> = {
  unknown_address: 404,
  replaced_address: 404,
  sender_not_member: 403,
  sender_not_authenticated: 403,
  over_limit: 429,
  too_large: 413,
  unreadable: 422,
  nothing_kept: 422,
};
const refused = (reason: RefusalReason | "too_large") =>
  respond(REFUSAL_STATUS[reason], { outcome: "refused", reason });

/** Reads the body, stopping as soon as it passes the cap; null when it does. */
export async function readLimited(request: Request, limit: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

const beginSchema = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("refused"),
    reason: z.enum(["unknown_address", "replaced_address", "sender_not_member", "over_limit"]),
  }),
  z.object({ outcome: z.literal("duplicate"), items: z.array(z.uuid()) }),
  z.object({
    outcome: z.literal("accepted"),
    message: z.uuid(),
    wedding: z.uuid(),
    actor: z.uuid(),
  }),
]);
const finishSchema = z.object({ items: z.array(z.uuid()) });

/** The Message-ID, hashed; a message without one is keyed by its bytes. */
export function messageKey(messageId: string | null, body: Uint8Array): string {
  const id = messageId?.trim().replace(/^<|>$/g, "") ?? "";
  return id !== "" && id.length <= 998 ? sha(`mid:${id}`) : sha(`raw:${sha(body)}`);
}

type Part = {
  title: string;
  displayName: string | null;
  bytes: Uint8Array;
  mime: string;
  read: { reader: ReaderName; readerVersion: string; parts: TextPart[] };
};

export async function receiveInboundMail(
  request: Request,
  deps: ReceiveDeps,
): Promise<InboundResponse> {
  const { config, admin } = deps;
  if (config.state !== "ready" || !admin) return respond(503, { outcome: "unconfigured" });

  // Too large to read, so too large to check: refused without being counted.
  if (Number(request.headers.get("content-length") ?? "0") > MAX_INBOUND_BYTES) {
    return refused("too_large");
  }
  const body = await readLimited(request, MAX_INBOUND_BYTES);
  if (body === null) return refused("too_large");

  const verified = relayProvider(config.secret).verify(request.headers, body, deps.nowSeconds());
  if (!verified.ok) return respond(401, { outcome: "refused", reason: verified.reason });

  // From here the request came from our relay, so each refusal is counted.
  const local = recipientLocalPart(verified.envelope.recipient, config.domain);
  const count = async (reason: "unknown_address" | "sender_not_authenticated" | "unreadable") => {
    const { error } = await admin.rpc("count_inbound_refusal", {
      p_local_part: local ?? "",
      p_reason: reason,
    });
    return error ? respond(503, { outcome: "retry" }) : refused(reason);
  };
  if (!local) return count("unknown_address");

  const parsed = parseMessage(body);
  if (!parsed.ok) return count("unreadable");
  const { message } = parsed;
  const fromList =
    headerCount(message.headers, "from") === 1
      ? parseAddressList(rawHeader(message.headers, "from") ?? "")
      : null;
  const from = fromList?.length === 1 ? fromList[0] : undefined;
  if (
    !from ||
    !senderAuthenticated(parseAuthResults(verified.envelope.auth), addressDomain(from.address)).ok
  ) {
    return count("sender_not_authenticated");
  }

  const begun = await admin.rpc("begin_inbound_mail", {
    p_local_part: local,
    p_sender_email: from.address,
    p_message_key: messageKey(rawHeader(message.headers, "message-id"), body),
  });
  const begin = begun.error ? null : beginSchema.safeParse(begun.data);
  if (!begin?.success) return respond(503, { outcome: "retry" });
  if (begin.data.outcome === "refused") return refused(begin.data.reason);
  if (begin.data.outcome === "duplicate") {
    return respond(200, { outcome: "duplicate", items: begin.data.items.length });
  }
  const { message: messageId, wedding, actor } = begin.data;

  // ---------------------------------------------------------------- what to keep
  const content = mailContent(message);
  const vendor = originalSender(content);
  const sender = vendor ? formatAddress(vendor) : null;
  const subject = cleanSubject(rawHeader(message.headers, "subject"));
  const skipped: SkippedFile[] = [];
  const parts: Part[] = [];

  let text = normalizePastedText(content.text);
  if (text.trim() !== "") {
    if (text.length > MAX_PASTE_CHARS || utf8Length(text) > MAX_PASTE_BYTES) {
      text = text.slice(0, MAX_PASTE_CHARS);
      while (utf8Length(text) > MAX_PASTE_BYTES) text = text.slice(0, -1000);
      skipped.push({ name: MESSAGE_TEXT_NAME, reason: "too_large" });
    }
    parts.push({
      title: pastedTitle(text, sender, subject),
      displayName: null,
      bytes: new TextEncoder().encode(text),
      mime: "text/plain",
      read: readPastedMessage({ text, sender, subject }),
    });
  }

  const seen = new Set<string>();
  let kept = 0;
  for (const attachment of content.attachments) {
    const name = sanitizeDisplayName(attachment.filename ?? "") ?? "Attachment";
    const checksum = sha(attachment.bytes);
    if (seen.has(checksum)) continue;
    seen.add(checksum);
    if (kept >= MAX_INBOUND_ATTACHMENTS) {
      skipped.push({ name, reason: "too_many" });
      continue;
    }
    if (attachment.bytes.byteLength === 0) {
      skipped.push({ name, reason: "empty" });
      continue;
    }
    if (attachment.bytes.byteLength > MAX_DOCUMENT_BYTES) {
      skipped.push({ name, reason: "too_large" });
      continue;
    }
    // A declared type is only held against the bytes when it is one we accept; mail often says
    // application/octet-stream.
    const declared = (ALLOWED_MIME_TYPES as readonly string[]).includes(attachment.type)
      ? attachment.type
      : "";
    const read = await readIntakeFile(attachment.bytes, name, declared);
    if (!read.ok) {
      skipped.push({ name, reason: skipReasonFor(read.reason) });
      continue;
    }
    kept += 1;
    parts.push({
      title: defaultTitleFromName(name) || "Attachment",
      displayName: name,
      bytes: attachment.bytes,
      mime: read.mime,
      read,
    });
  }

  // ---------------------------------------------------------------- store, as the member
  const documents: string[] = [];
  for (const part of parts) {
    const checksum = sha(part.bytes);
    const stored = await storeValidatedDocument(admin, admin, {
      workspaceId: wedding,
      key: sha(JSON.stringify(["inbound", messageId, checksum])),
      kind: "other",
      title: part.title,
      bytes: part.bytes,
      mime: part.mime,
      displayName: part.displayName,
      intent: { inbound: messageId },
    });
    if (!stored.ok) return respond(503, { outcome: "retry" });
    const saved = await admin.rpc("save_document_texts", {
      p_document: stored.documentId,
      p_checksum: checksum,
      p_reader: part.read.reader,
      p_reader_version: part.read.readerVersion,
      p_parts: part.read.parts,
    });
    if (saved.error) return respond(503, { outcome: "retry" });
    if (!documents.includes(stored.documentId)) documents.push(stored.documentId);
  }

  const records = await admin
    .from("candidates")
    .select("id, contact_email, general_email, contact_website, source_url")
    .eq("wedding_id", wedding)
    .is("archived_at", null)
    .limit(1000);
  if (records.error) return respond(503, { outcome: "retry" });
  const candidate = matchRecord(
    vendor?.address ?? null,
    records.data.map((r) => ({
      id: r.id,
      emails: [r.contact_email, r.general_email],
      websites: [r.contact_website, r.source_url],
    })),
  );

  const finished = await admin.rpc("finish_inbound_mail", {
    p_message: messageId,
    p_documents: documents,
    p_skipped: skipped,
    ...(candidate && { p_candidate: candidate }),
    ...(sender && { p_sender: sender }),
    ...(subject && { p_subject: subject }),
  });
  const result = finished.error ? null : finishSchema.safeParse(finished.data);
  if (!result?.success) return respond(503, { outcome: "retry" });
  const items = result.data.items;
  if (items.length === 0) return refused("nothing_kept");
  if (deps.onItems) await deps.onItems(wedding, actor, items);
  return respond(200, { outcome: "accepted", items: items.length });
}
