import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/server/db/database.types";

/**
 * Files shared from a phone wait here for a wedding to be chosen (ADR-082, INTAKE-9). The bucket
 * has no storage policy: only the server reads or writes it, under `<user>/<hold>/<index>`.
 */
export const SHARE_BUCKET = "share-holds";

export const holdFileSchema = z.object({
  name: z.string().max(200),
  mime: z.string().max(120),
  bytes: z.number().int().positive(),
  checksum: z.string().regex(/^[0-9a-f]{64}$/),
});
export const holdSkippedSchema = z.object({
  name: z.string().max(200),
  reason: z.string().max(400),
});
export type HoldFile = z.infer<typeof holdFileSchema>;
export type HoldSkipped = z.infer<typeof holdSkippedSchema>;

export function holdPath(userId: string, holdId: string, index: number): string {
  return `${userId}/${holdId}/${index}`;
}

export function parseHoldFiles(value: unknown): HoldFile[] {
  const parsed = z.array(holdFileSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}
export function parseHoldSkipped(value: unknown): HoldSkipped[] {
  const parsed = z.array(holdSkippedSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

type Admin = SupabaseClient<Database>;

/** Removes a hold's files and records that they are gone. */
export async function removeHoldFiles(
  admin: Admin,
  hold: { id: string; user_id: string; files: unknown },
): Promise<void> {
  const count = parseHoldFiles(hold.files).length;
  if (count > 0) {
    const paths = Array.from({ length: count }, (_, i) => holdPath(hold.user_id, hold.id, i));
    const removed = await admin.storage.from(SHARE_BUCKET).remove(paths);
    if (removed.error) return;
  }
  await admin
    .from("share_holds")
    .update({ files_removed_at: new Date().toISOString() })
    .eq("id", hold.id);
}

/**
 * Expired holds lose their files at the next share from anyone (there is no scheduled job yet),
 * and their rows go after a day. A few at a time, so no share waits long for it.
 */
export async function purgeExpiredHolds(admin: Admin, now = new Date()): Promise<void> {
  const expired = await admin
    .from("share_holds")
    .select("id, user_id, files")
    .lt("expires_at", now.toISOString())
    .is("files_removed_at", null)
    .limit(20);
  for (const hold of expired.data ?? []) await removeHoldFiles(admin, hold);
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  await admin
    .from("share_holds")
    .delete()
    .lt("expires_at", dayAgo)
    .not("files_removed_at", "is", null);
}
