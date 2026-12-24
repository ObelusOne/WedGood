import "server-only";
import sharp from "sharp";
import {
  checkPhotoFile,
  PHOTO_LIMITS,
  PHOTO_WIDTHS,
  type PhotoWidth,
} from "@/domain/website/photo";

export type ProcessedPhoto = {
  /** The widest file's true size, in pixels (never more than the widest stored width). */
  width: number;
  height: number;
  files: { width: PhotoWidth; bytes: Uint8Array }[];
};

export type ProcessResult = { ok: true; photo: ProcessedPhoto } | { ok: false; reason: string };

/**
 * Turns an uploaded photo into the three stored files (RF-04B). The upload is never kept: it is
 * decoded and drawn again, so what is stored carries no EXIF (location, camera, time), no XMP, no
 * ICC profile and no embedded thumbnail, and cannot be anything but a picture. The camera's
 * rotation is applied first, so the photo is not turned on its side once the tag is gone.
 *
 * The signature is checked before decoding, the decoder refuses an image that expands to more than
 * `PHOTO_LIMITS.pixels` (a small file can describe a huge picture), and only the first frame of an
 * animated file is used.
 */
export async function processSitePhoto(
  bytes: Uint8Array,
  declaredMime: string,
): Promise<ProcessResult> {
  const checked = checkPhotoFile(bytes, declaredMime);
  if (!checked.ok) return checked;
  const open = () =>
    sharp(bytes, { limitInputPixels: PHOTO_LIMITS.pixels, failOn: "error", animated: false });
  try {
    const meta = await open().metadata();
    // EXIF orientations 5 to 8 turn the picture a quarter turn: its upright width is its stored height.
    const turned = (meta.orientation ?? 1) >= 5;
    const sourceWidth = turned ? meta.height : meta.width;
    if (!sourceWidth || sourceWidth < PHOTO_LIMITS.minWidth) {
      return {
        ok: false,
        reason: `That photo is too small. Use one at least ${PHOTO_LIMITS.minWidth} pixels wide.`,
      };
    }
    const files: ProcessedPhoto["files"] = [];
    let widest: { width: number; height: number } | null = null;
    for (const width of PHOTO_WIDTHS) {
      const out = await open()
        .rotate()
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: 82, effort: 4 })
        .toBuffer({ resolveWithObject: true });
      files.push({ width, bytes: new Uint8Array(out.data) });
      widest = { width: out.info.width, height: out.info.height };
    }
    if (!widest) return { ok: false, reason: "That photo could not be read." };
    return { ok: true, photo: { width: widest.width, height: widest.height, files } };
  } catch {
    // Truncated, corrupt, too many pixels, or not really an image.
    return { ok: false, reason: "That photo could not be read. Try saving it again as a JPEG." };
  }
}
