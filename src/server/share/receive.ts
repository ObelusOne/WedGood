import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sanitizeDisplayName } from "@/domain/documents/validate";
import { parsePastedMessage } from "@/domain/intake/paste";
import {
  SHARE_LIMITS,
  sharedMessage,
  shareOriginAllowed,
  type ShareProblem,
} from "@/domain/intake/phone";
import type { Database } from "@/server/db/database.types";
import { readIntakeFile } from "@/server/intake/readers";
import { readLimited } from "@/server/mail/receive";
import {
  holdPath,
  purgeExpiredHolds,
  SHARE_BUCKET,
  type HoldFile,
  type HoldSkipped,
} from "./holds";

export type ShareResponse = { status: 403; text: string } | { status: 303; location: string };

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const problem = (reason: ShareProblem): ShareResponse => ({
  status: 303,
  location: `/share/problem?reason=${reason}`,
});

/**
 * What Android's share sheet posts to the installed app (ADR-082, INTAKE-9), in this order:
 *  1. The origin: only the share sheet itself or this app's own pages, never a form on another
 *     site (403, nothing read).
 *  2. Sign-in: a signed-out phone is sent to sign in and share again; nothing is kept.
 *  3. Size: the declared length, then the body as read, then the count and size of the files.
 *  4. Every file goes through the intake readers now. What passes is held for one hour for this
 *     person only, with the text as a message; what doesn't is listed with its reason.
 * Then the person is sent to choose a wedding. Nothing reaches a wedding here.
 */
export async function receiveShare(
  request: Request,
  deps: {
    appOrigins: readonly string[];
    userId: () => Promise<string | null>;
    admin: SupabaseClient<Database> | null;
  },
): Promise<ShareResponse> {
  const headers = {
    secFetchSite: request.headers.get("sec-fetch-site"),
    origin: request.headers.get("origin"),
  };
  if (!deps.appOrigins.some((origin) => shareOriginAllowed(headers, origin))) {
    return { status: 403, text: "Shares are accepted only from your phone's share menu." };
  }

  const userId = await deps.userId();
  if (!userId) return { status: 303, location: "/share/signed-out" };

  const type = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(type)) return problem("unreadable");
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > SHARE_LIMITS.requestBytes)
    return problem("too-large");
  const body = await readLimited(request, SHARE_LIMITS.requestBytes);
  if (body === null) return problem("too-large");

  let form: FormData;
  try {
    form = await new Response(body.slice(), { headers: { "content-type": type } }).formData();
  } catch {
    return problem("unreadable");
  }
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value : "";
  };
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > SHARE_LIMITS.files) return problem("too-many");
  if (files.reduce((sum, f) => sum + f.size, 0) > SHARE_LIMITS.totalBytes)
    return problem("too-large");

  const skipped: HoldSkipped[] = [];
  const message = sharedMessage({ title: field("title"), text: field("text"), url: field("url") });
  let text: { body: string; title: string | null } | null = null;
  if (message) {
    const parsed = parsePastedMessage({ text: message.text, subject: message.subject ?? "" });
    if (parsed.ok) text = { body: parsed.value.text, title: parsed.value.subject };
    else
      skipped.push({
        name: "Shared text",
        reason: parsed.errors.text ?? parsed.errors.subject ?? "It couldn't be kept.",
      });
  }
  if (files.length === 0 && !message) return problem("empty");
  if (!deps.admin) return problem("unavailable");
  const admin = deps.admin;

  const kept: { meta: HoldFile; bytes: Uint8Array }[] = [];
  for (const file of files) {
    const name = sanitizeDisplayName(file.name) ?? "File";
    if (file.size > SHARE_LIMITS.fileBytes) {
      skipped.push({ name, reason: "It's over 10 MB." });
      continue;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const read = await readIntakeFile(bytes, file.name, file.type);
    if (!read.ok) {
      skipped.push({ name, reason: read.reason.slice(0, 400) });
      continue;
    }
    const checksum = sha(bytes);
    if (kept.some((k) => k.meta.checksum === checksum)) continue;
    kept.push({ meta: { name, mime: read.mime, bytes: bytes.byteLength, checksum }, bytes });
  }

  await purgeExpiredHolds(admin);
  const open = await admin
    .from("share_holds")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("finished_at", null)
    .gt("expires_at", new Date().toISOString());
  if (open.error) return problem("unavailable");
  if ((open.count ?? 0) >= 5) return problem("too-many-holds");

  const holdId = randomUUID();
  const paths: string[] = [];
  const forget = async () => {
    if (paths.length > 0) await admin.storage.from(SHARE_BUCKET).remove(paths);
  };
  for (const [index, file] of kept.entries()) {
    const path = holdPath(userId, holdId, index);
    const stored = await admin.storage.from(SHARE_BUCKET).upload(path, file.bytes, {
      contentType: file.meta.mime,
      upsert: false,
      cacheControl: "0",
    });
    if (stored.error) {
      await forget();
      return problem("unavailable");
    }
    paths.push(path);
  }
  const held = await admin.rpc("hold_share", {
    p_id: holdId,
    p_user: userId,
    p_title: text?.title ?? "",
    p_body: text?.body ?? "",
    p_files: kept.map((k) => k.meta),
    p_skipped: skipped,
  });
  if (held.error) {
    await forget();
    return problem(held.error.code === "P0001" ? "too-many-holds" : "unavailable");
  }
  return { status: 303, location: `/share/${holdId}` };
}
