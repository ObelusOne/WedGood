import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ALLOWED_MIME_TYPES,
  defaultTitleFromName,
  sanitizeDisplayName,
  type DocumentMime,
} from "@/domain/documents/validate";
import type { IntakeRecordChoice, IntakeSource, PastedMessage } from "@/domain/intake/paste";
import { photoPagesTitle } from "@/domain/intake/phone";
import type { Database } from "@/server/db/database.types";
import { friendlyDocumentError } from "@/server/documents/errors";
import { storeValidatedDocument } from "@/server/documents/upload";
import type { createAdminClient } from "@/server/supabase/admin";
import { requireCapability } from "@/server/auth/workspace-guard";
import { combinePhotos } from "./combine-photos";
import { loadReadingEnabled } from "./queries";
import { startMessage, startReadings } from "./reading";
import { readIntakeFile, readPastedMessage, type IntakeRead } from "./readers";
import type { ReaderName, TextPart } from "./readers/types";

/**
 * The steps every way into To check shares (ADR-082): the upload form (INTAKE-1), photos kept as
 * one document and files shared from a phone (INTAKE-9). `supabase` is the signed-in member's
 * client, so the document intents and `create_intake_item` check their access; `admin` only
 * writes the bytes and the text the readers found.
 */

type Supabase = SupabaseClient<Database>;
type Admin = NonNullable<ReturnType<typeof createAdminClient>>;

const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

export function friendlyIntakeError(error: { code?: string; message?: string }): string {
  if (error.code === "55000") {
    return "This item changed or is no longer available. Reload to see the latest.";
  }
  if (error.code === "42501") {
    return "Only members who manage documents can add or change items to check.";
  }
  return friendlyDocumentError(error);
}

async function createItem(
  supabase: Supabase,
  args: {
    workspaceId: string;
    documentId: string;
    source: IntakeSource;
    key: string;
    record: IntakeRecordChoice;
    sender?: string | null;
    subject?: string | null;
  },
): Promise<{ ok: true; itemId: string } | { ok: false; message: string }> {
  const { data, error } = await supabase.rpc("create_intake_item", {
    p_wedding: args.workspaceId,
    p_document: args.documentId,
    p_source: args.source,
    p_idempotency_key: sha(JSON.stringify([args.key, "item", args.documentId])),
    ...(args.record.kind === "saved" && { p_candidate: args.record.candidateId }),
    ...(args.record.kind === "new" && { p_new_record_kind: args.record.recordKind }),
    ...(args.sender && { p_sender: args.sender }),
    ...(args.subject && { p_subject: args.subject }),
  });
  if (error) {
    return {
      ok: false,
      message:
        error.code === "22023"
          ? "That venue or vendor isn't available any more. Reload and choose again."
          : friendlyIntakeError(error),
    };
  }
  return { ok: true, itemId: data };
}

const isDocumentMime = (mime: string): mime is DocumentMime =>
  (ALLOWED_MIME_TYPES as readonly string[]).includes(mime);

/**
 * Stores what the readers found (`document_texts`), as the server, for the checksum the document
 * was stored with. Saving again replaces it, so a retried request is harmless.
 */
async function saveText(
  admin: Admin,
  documentId: string,
  checksum: string,
  read: { reader: ReaderName; readerVersion: string; parts: TextPart[] },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { error } = await admin.rpc("save_document_texts", {
    p_document: documentId,
    p_checksum: checksum,
    p_reader: read.reader,
    p_reader_version: read.readerVersion,
    p_parts: read.parts,
  });
  return error
    ? { ok: false, message: "The file was stored but its text couldn't be saved. Try again." }
    : { ok: true };
}

export type AddResult =
  { ok: true; itemIds: string[] } | { ok: false; message: string; field?: "files" | "record" };

/** Pasted or shared text, stored as a private text document and one item. */
export async function addIntakeText(
  supabase: Supabase,
  admin: Admin,
  args: { workspaceId: string; key: string; record: IntakeRecordChoice; message: PastedMessage },
): Promise<AddResult> {
  const { workspaceId, key, record, message } = args;
  const bytes = new TextEncoder().encode(message.text);
  const stored = await storeValidatedDocument(supabase, admin, {
    workspaceId,
    key: sha(JSON.stringify([key, "paste", sha(bytes)])),
    kind: "other",
    title: message.title,
    bytes,
    mime: "text/plain",
    displayName: null,
    intent: "intake_text",
  });
  if (!stored.ok) return stored;
  const text = await saveText(admin, stored.documentId, sha(bytes), readPastedMessage(message));
  if (!text.ok) return text;
  const item = await createItem(supabase, {
    workspaceId,
    documentId: stored.documentId,
    source: "paste",
    key,
    record,
    sender: message.sender,
    subject: message.subject,
  });
  if (!item.ok)
    return { ok: false, message: `${item.message} The text was kept with your documents.` };
  return { ok: true, itemIds: [item.itemId] };
}

export type IntakeFileEntry = {
  name: string;
  bytes: Uint8Array;
  declaredMime: string;
  source: "file" | "photo";
};

export type AddFilesResult =
  | { ok: true; itemIds: string[]; repeated: number; pages: number }
  | { ok: false; message: string; field?: "files"; added: number };

type Ready = {
  key: string;
  title: string;
  displayName: string | null;
  source: IntakeSource;
  bytes: Uint8Array;
  checksum: string;
  read: Extract<IntakeRead, { ok: true }>;
};

/**
 * Files and photos: every one is checked and read before any is stored (INTAKE-2); a file that
 * can't be read is refused with its reason and nothing is kept. With `combinePhotos`, two or more
 * photos become one PDF in the order given (INTAKE-9); the originals are not kept. Keys derive
 * from the request's key and the bytes, so a retry in any order finds what is already stored.
 */
export async function addIntakeFiles(
  supabase: Supabase,
  admin: Admin,
  args: {
    workspaceId: string;
    key: string;
    record: IntakeRecordChoice;
    entries: readonly IntakeFileEntry[];
    combinePhotos: boolean;
  },
): Promise<AddFilesResult> {
  const { workspaceId, key, record, entries } = args;
  let ready: Ready[] = [];
  for (const entry of entries) {
    const checked = await readIntakeFile(entry.bytes, entry.name, entry.declaredMime);
    const name = sanitizeDisplayName(entry.name);
    if (!checked.ok) {
      return {
        ok: false,
        field: "files",
        message: name ? `${name}: ${checked.reason}` : checked.reason,
        added: 0,
      };
    }
    // The same file twice in one batch is one document and one item.
    const checksum = sha(entry.bytes);
    if (ready.some((r) => r.checksum === checksum)) continue;
    const image = checked.mime.startsWith("image/");
    // A "photo" that isn't an image (a PDF picked from the camera roll) is an ordinary file.
    const source = entry.source === "photo" && image ? "photo" : "file";
    ready.push({
      key: sha(JSON.stringify([key, checksum])),
      title: defaultTitleFromName(entry.name) || (source === "photo" ? "Photo" : "File"),
      displayName: name,
      source,
      bytes: entry.bytes,
      checksum,
      read: checked,
    });
  }
  const repeated = entries.length - ready.length;

  let pages = 0;
  const photos = ready.filter((r) => r.source === "photo");
  if (args.combinePhotos && photos.length >= 2) {
    const combined = await combinePhotos(photos.map((p) => p.bytes));
    if (!combined.ok) return { ok: false, field: "files", message: combined.reason, added: 0 };
    const read = await readIntakeFile(combined.bytes, "photos.pdf", "application/pdf");
    if (!read.ok) return { ok: false, field: "files", message: read.reason, added: 0 };
    pages = photos.length;
    const title = photoPagesTitle(pages);
    const document: Ready = {
      key: sha(JSON.stringify([key, "pages", ...photos.map((p) => p.checksum)])),
      title,
      displayName: `${title}.pdf`,
      // A PDF, so a file item: its pages show like any PDF's (photo items are single images).
      source: "file",
      bytes: combined.bytes,
      checksum: sha(combined.bytes),
      read,
    };
    // The document takes the place of the first photo; files keep their places around it.
    const first = ready.indexOf(photos[0] as Ready);
    ready = ready.flatMap((r, i) => (i === first ? [document] : r.source === "photo" ? [] : [r]));
  }

  const itemIds: string[] = [];
  for (const r of ready) {
    const stored = await storeValidatedDocument(supabase, admin, {
      workspaceId,
      key: r.key,
      kind: "other",
      title: r.title,
      displayName: r.displayName,
      bytes: r.bytes,
      mime: r.read.mime,
      // PDF and images keep the ADR-020 intent; the intake-only types have their own.
      intent: isDocumentMime(r.read.mime) ? "document" : "intake_file",
    });
    const text = stored.ok ? await saveText(admin, stored.documentId, r.checksum, r.read) : stored;
    const item =
      stored.ok && text.ok
        ? await createItem(supabase, {
            workspaceId,
            documentId: stored.documentId,
            source: r.source,
            key,
            record,
          })
        : text;
    if (!item.ok) {
      const added = itemIds.length;
      const rest = ready.length - added;
      return {
        ok: false,
        added,
        message:
          added > 0
            ? `${added} of ${ready.length} added to To check. ${item.message} Try again to add the other ${rest}; the ones already added won't be added twice.`
            : item.message,
      };
    }
    if ("itemId" in item && typeof item.itemId === "string") itemIds.push(item.itemId);
  }
  return { ok: true, itemIds, repeated, pages };
}

/**
 * Starts reading new items when the owner has turned reading on (INTAKE-6). Returns what to add
 * to the confirmation, or null when reading is off. The items are kept whatever happens.
 */
export async function startReadingNewItems(
  workspaceId: string,
  itemIds: string[],
): Promise<string | null> {
  if (itemIds.length === 0 || !(await loadReadingEnabled(workspaceId))) return null;
  const access = await requireCapability(workspaceId, "budget.manage");
  return startMessage(await startReadings(workspaceId, access.user.id, itemIds));
}
