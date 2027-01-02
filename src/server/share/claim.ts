import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parsePastedMessage } from "@/domain/intake/paste";
import { parsePageOrder } from "@/domain/intake/phone";
import type { Database } from "@/server/db/database.types";
import { addIntakeFiles, addIntakeText, type IntakeFileEntry } from "@/server/intake/add";
import { parseHoldFiles, removeHoldFiles, SHARE_BUCKET, holdPath } from "./holds";

type Client = SupabaseClient<Database>;

export type ClaimResult =
  | { ok: true; itemIds: string[]; pages: number }
  | { ok: false; message: string; field?: "workspaceId" | "files" };

const GONE = "This share is no longer available. Share it again from your phone.";

/**
 * Moves what a person shared into one wedding's To check (ADR-082, INTAKE-9). `supabase` is the
 * person's own client: they can only see their own hold, `claim_share_hold` checks they manage
 * documents in that wedding and pins the hold to it, and the ordinary intents store each file,
 * so every document rule applies. Files are read again before storing. Photos can be kept as one
 * document in the order chosen (`photoOrder` lists the photos' positions among the images). A
 * retry into the same wedding finds what is already stored; the files are removed once all the
 * items exist.
 */
export async function claimShare(
  supabase: Client,
  admin: Client,
  args: {
    holdId: string;
    workspaceId: string;
    combinePhotos: boolean;
    photoOrder: string;
  },
): Promise<ClaimResult> {
  const found = await supabase
    .from("share_holds")
    .select("id, user_id, title, body, files, finished_at, files_removed_at, expires_at")
    .eq("id", args.holdId)
    .maybeSingle();
  if (found.error || !found.data) return { ok: false, message: GONE };
  const hold = found.data;
  if (hold.finished_at || hold.files_removed_at || new Date(hold.expires_at) <= new Date()) {
    return { ok: false, message: GONE };
  }
  const files = parseHoldFiles(hold.files);
  const images = files.flatMap((f, i) => (f.mime.startsWith("image/") ? [i] : []));
  const order = parsePageOrder(args.photoOrder, images.length);
  if (!order) return { ok: false, message: "Reload the page and try again." };

  const claimed = await supabase.rpc("claim_share_hold", {
    p_hold: args.holdId,
    p_wedding: args.workspaceId,
  });
  if (claimed.error) {
    if (claimed.error.code === "42501") {
      return {
        ok: false,
        field: "workspaceId",
        message: "You can't add files to that wedding. Choose one where you manage documents.",
      };
    }
    if (claimed.error.code === "55000") {
      return {
        ok: false,
        message:
          "This share was already added to another wedding. Share it again to add it here too.",
      };
    }
    return { ok: false, message: GONE };
  }

  const bytes: Uint8Array[] = [];
  for (const [index, file] of files.entries()) {
    const got = await admin.storage
      .from(SHARE_BUCKET)
      .download(holdPath(hold.user_id, hold.id, index));
    if (got.error) return { ok: false, message: GONE };
    const data = new Uint8Array(await got.data.arrayBuffer());
    if (createHash("sha256").update(data).digest("hex") !== file.checksum) {
      return { ok: false, message: GONE };
    }
    bytes.push(data);
  }

  // Other files in the order shared, then the photos in the order chosen.
  const entries: IntakeFileEntry[] = [
    ...files.flatMap((f, i) =>
      images.includes(i)
        ? []
        : [
            {
              name: f.name,
              bytes: bytes[i] as Uint8Array,
              declaredMime: f.mime,
              source: "file" as const,
            },
          ],
    ),
    ...order.map((position) => {
      const i = images[position] as number;
      const f = files[i] as (typeof files)[number];
      return {
        name: f.name,
        bytes: bytes[i] as Uint8Array,
        declaredMime: f.mime,
        source: "photo" as const,
      };
    }),
  ];

  const key = `share-${hold.id}`;
  const record = { kind: "later" } as const;
  const itemIds: string[] = [];
  let pages = 0;
  if (entries.length > 0) {
    const added = await addIntakeFiles(supabase, admin, {
      workspaceId: args.workspaceId,
      key,
      record,
      entries,
      combinePhotos: args.combinePhotos,
    });
    if (!added.ok)
      return { ok: false, message: added.message, ...(added.field && { field: added.field }) };
    itemIds.push(...added.itemIds);
    pages = added.pages;
  }
  if (hold.body) {
    const message = parsePastedMessage({ text: hold.body, subject: hold.title ?? "" });
    if (!message.ok) return { ok: false, message: "The shared text couldn't be kept." };
    const added = await addIntakeText(supabase, admin, {
      workspaceId: args.workspaceId,
      key,
      record,
      message: message.value,
    });
    if (!added.ok) return { ok: false, message: added.message };
    itemIds.push(...added.itemIds);
  }

  await admin
    .from("share_holds")
    .update({ finished_at: new Date().toISOString(), items: itemIds.length })
    .eq("id", hold.id)
    .eq("user_id", hold.user_id);
  await removeHoldFiles(admin, hold);
  return { ok: true, itemIds, pages };
}

/** "Don't add": the person's own hold and its files are removed now rather than in an hour. */
export async function discardShare(
  supabase: Client,
  admin: Client,
  holdId: string,
): Promise<boolean> {
  const found = await supabase
    .from("share_holds")
    .select("id, user_id, files, finished_at")
    .eq("id", holdId)
    .maybeSingle();
  if (found.error || !found.data || found.data.finished_at) return false;
  await removeHoldFiles(admin, found.data);
  await admin.from("share_holds").delete().eq("id", holdId).eq("user_id", found.data.user_id);
  return true;
}
