import "server-only";
import { PHOTO_WIDTHS, photoObjectKey, type PhotoWidth } from "@/domain/website/photo";
import { createAdminClient } from "@/server/supabase/admin";

/**
 * Private storage for guest-website photos (RF-04B, ADR-060). One bucket with no client policy:
 * only this server, with the service role, reads or writes it. What a visitor may fetch is decided
 * by the database (`public_site_photo`), never by where an object sits, so a copy lingering after
 * Unpublish cannot be reached; deleting it is housekeeping and is retried on the next change.
 */
const BUCKET = "wedding-site-photos";

const keys = (place: "draft" | "published", workspaceId: string, photoId: string) =>
  PHOTO_WIDTHS.map((w) => photoObjectKey(place, workspaceId, photoId, w));

export function sitePhotoStorageAvailable(): boolean {
  return createAdminClient() !== null;
}

/** Writes the three sizes to the couple's private area. All three or none. */
export async function storeDraftPhoto(
  workspaceId: string,
  photoId: string,
  files: readonly { width: PhotoWidth; bytes: Uint8Array }[],
): Promise<string | null> {
  const storage = createAdminClient()?.storage.from(BUCKET);
  if (!storage) return "Photo storage isn't available right now.";
  for (const file of files) {
    const stored = await storage.upload(
      photoObjectKey("draft", workspaceId, photoId, file.width),
      file.bytes,
      { contentType: "image/webp", upsert: false, cacheControl: "private, no-store" },
    );
    if (stored.error) {
      await storage.remove(keys("draft", workspaceId, photoId));
      return "The photo could not be saved. Try again.";
    }
  }
  return null;
}

/** Deletes a photo's private copies. Safe to repeat; a failure only leaves an unreachable file. */
export async function removeDraftPhoto(workspaceId: string, photoId: string): Promise<void> {
  await createAdminClient()
    ?.storage.from(BUCKET)
    .remove(keys("draft", workspaceId, photoId));
}

/** Copies the couple's private files to the published area, ready for Publish to name them. */
export async function copyPhotosToPublished(
  workspaceId: string,
  photoIds: readonly string[],
): Promise<string | null> {
  const storage = createAdminClient()?.storage.from(BUCKET);
  if (!storage) return "Photo storage isn't available right now.";
  for (const photoId of photoIds) {
    for (const width of PHOTO_WIDTHS) {
      const to = photoObjectKey("published", workspaceId, photoId, width);
      const from = photoObjectKey("draft", workspaceId, photoId, width);
      // A copy that already exists (a retry, or the same photo republished) is fine.
      const copied = await storage.copy(from, to);
      if (copied.error && !/already exists|duplicate/i.test(copied.error.message)) {
        return "A photo could not be prepared for publishing. Try again.";
      }
    }
  }
  return null;
}

/**
 * Removes every published copy for this wedding except those of `keep`. After Unpublish `keep` is
 * empty; after a publish it holds the photos the live page uses.
 */
export async function sweepPublishedPhotos(
  workspaceId: string,
  keep: readonly string[],
): Promise<void> {
  const storage = createAdminClient()?.storage.from(BUCKET);
  if (!storage) return;
  const listed = await storage.list(`published/${workspaceId}`, { limit: 100 });
  if (listed.error) return;
  const stale = listed.data
    .map((entry) => entry.name)
    .filter((name) => !keep.includes(name))
    .flatMap((photoId) => keys("published", workspaceId, photoId));
  if (stale.length > 0) await storage.remove(stale);
}

/** One size of one photo, from a prefix the database returned. Null when it is missing. */
export async function downloadPhoto(prefix: string, width: PhotoWidth): Promise<Blob | null> {
  const storage = createAdminClient()?.storage.from(BUCKET);
  if (!storage) return null;
  const file = await storage.download(`${prefix}${width}.webp`);
  if (file.error || file.data.type !== "image/webp") return null;
  return file.data;
}
