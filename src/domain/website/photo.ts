/**
 * Pure rules for the guest website's photos (RF-04B, ADR-060). A website has at most two photos, a
 * cover and an optional story photo. Each is stored as three fixed WebP widths, needs alt text, and
 * needs the couple to say they may use it. Nothing here touches a file or a URL: the database
 * re-checks the same limits in `set_site_photo`, so keep them in step.
 */

import { sniffMime } from "@/domain/documents/validate";

export const PHOTO_SLOTS = ["cover", "story"] as const;
export type PhotoSlot = (typeof PHOTO_SLOTS)[number];
export const PHOTO_SLOT_LABELS: Record<PhotoSlot, string> = {
  cover: "Cover photo",
  story: "Story photo",
};
export const PHOTO_SLOT_HINTS: Record<PhotoSlot, string> = {
  cover: "Shown at the top of your website, and on guests' reply confirmation.",
  story: "Shown beside your story. Optional.",
};

export function isPhotoSlot(value: unknown): value is PhotoSlot {
  return typeof value === "string" && (PHOTO_SLOTS as readonly string[]).includes(value);
}

/** The widths stored for every photo. A source narrower than one is never enlarged. */
export const PHOTO_WIDTHS = [480, 960, 1600] as const;
export type PhotoWidth = (typeof PHOTO_WIDTHS)[number];

export function isPhotoWidth(value: number): value is PhotoWidth {
  return (PHOTO_WIDTHS as readonly number[]).includes(value);
}

export const PHOTO_LIMITS = {
  alt: 200,
  /** The file the couple sends. The stored sizes are far smaller. */
  bytes: 10 * 1024 * 1024,
  /** Refuse images that decode to more than this many pixels (a decompression-bomb guard). */
  pixels: 40_000_000,
  /** Shortest side before the picture is too small to look good at the top of a page. */
  minWidth: 600,
} as const;

/** The only two answers the couple can give. "Inspiration only" is not a right to publish. */
export const PHOTO_RIGHTS = ["own", "permission"] as const;
export type PhotoRights = (typeof PHOTO_RIGHTS)[number];
export const PHOTO_RIGHTS_LABELS: Record<PhotoRights, string> = {
  own: "I took it, or I own it",
  permission: "I have permission to use it",
};
export function isPhotoRights(value: unknown): value is PhotoRights {
  return typeof value === "string" && (PHOTO_RIGHTS as readonly string[]).includes(value);
}

/** What the editor knows about a saved photo. */
export type DraftPhoto = {
  id: string;
  alt: string;
  width: number;
  height: number;
  rights: PhotoRights;
};
export type DraftPhotos = Partial<Record<PhotoSlot, DraftPhoto>>;

/** What a visitor receives: no rights answer, no path. */
export type PublicPhoto = { id: string; alt: string; width: number; height: number };
export type PublicPhotos = Partial<Record<PhotoSlot, PublicPhoto>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Matches the database: no control characters other than tab and newline, and then none at all in alt text.
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Collapses runs of spaces and trims; the database does the same before it stores. */
export function cleanAlt(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export type PhotoFileCheck = { ok: true } | { ok: false; reason: string };

/**
 * Decides from the bytes, never the file name or the browser's claim: a JPEG, PNG or WebP of a
 * sensible size. The server then decodes and re-encodes it, which is the real test (the signature
 * only keeps obvious non-images out before any decoding starts).
 */
export function checkPhotoFile(bytes: Uint8Array, declaredMime: string): PhotoFileCheck {
  if (bytes.byteLength === 0) return { ok: false, reason: "Choose a photo to upload." };
  if (bytes.byteLength > PHOTO_LIMITS.bytes) {
    return { ok: false, reason: "That photo is larger than 10 MB. Choose a smaller one." };
  }
  const mime = sniffMime(bytes);
  if (mime !== "image/jpeg" && mime !== "image/png" && mime !== "image/webp") {
    return { ok: false, reason: "Use a JPEG, PNG or WebP photo." };
  }
  if (declaredMime !== "" && declaredMime !== mime) {
    return {
      ok: false,
      reason: "That file's contents don't match its type. Choose another photo.",
    };
  }
  return { ok: true };
}

export type AltResult = { ok: true; alt: string } | { ok: false; error: string };

export function parseAlt(raw: string): AltResult {
  const alt = cleanAlt(raw);
  if (alt === "") {
    return {
      ok: false,
      error:
        "Describe the photo for guests who can't see it, for example “Alex and Sam laughing on a beach”.",
    };
  }
  if (CONTROL.test(alt)) return { ok: false, error: "Use plain text." };
  if (alt.length > PHOTO_LIMITS.alt) {
    return { ok: false, error: `Use ${PHOTO_LIMITS.alt} characters or fewer.` };
  }
  return { ok: true, alt };
}

/** Reads the stored `photos` column defensively: anything malformed is left out. */
export function readDraftPhotos(raw: unknown): DraftPhotos {
  const out: DraftPhotos = {};
  if (typeof raw !== "object" || raw === null) return out;
  const record = raw as Record<string, unknown>;
  for (const slot of PHOTO_SLOTS) {
    const p = record[slot];
    if (typeof p !== "object" || p === null) continue;
    const { id, alt, w, h, rights } = p as Record<string, unknown>;
    if (
      typeof id === "string" &&
      UUID.test(id) &&
      typeof alt === "string" &&
      typeof w === "number" &&
      typeof h === "number" &&
      isPhotoRights(rights)
    ) {
      out[slot] = { id, alt, width: w, height: h, rights };
    }
  }
  return out;
}

/** The part of a draft photo a visitor may see. */
export function toPublicPhoto(photo: DraftPhoto): PublicPhoto {
  return { id: photo.id, alt: photo.alt, width: photo.width, height: photo.height };
}

/** Where a photo's files live in the private bucket. `place` is the couple's copy or the published copy. */
export function photoObjectKey(
  place: "draft" | "published",
  workspaceId: string,
  photoId: string,
  width: PhotoWidth,
): string {
  return `${place}/${workspaceId}/${photoId}/${width}.webp`;
}

/** Narrows a size from a URL to one of the stored widths; null for anything else. */
export function parsePhotoWidth(raw: string): PhotoWidth | null {
  const n = Number(raw);
  // The text must be the number exactly: no leading zeros, spaces or suffixes.
  return String(n) === raw && isPhotoWidth(n) ? n : null;
}

export type PhotoSource = (photoId: string, width: PhotoWidth) => string;

/** Where a published site's photos are served from. The slug is already validated and lower case. */
export const publicPhotoSource =
  (slug: string): PhotoSource =>
  (photoId, width) =>
    `/w/${encodeURIComponent(slug)}/photo/${photoId}/${width}`;

/** Where a signed-in member reads the couple's draft photos. */
export const memberPhotoSource =
  (workspaceId: string): PhotoSource =>
  (photoId, width) =>
    `/app/${workspaceId}/website/photo/${photoId}/${width}`;

/**
 * `src`, `srcset` and `sizes` for one photo, given where the page serves photos from. The stored
 * `width` is the widest file's true width (a source narrower than 1600 is never enlarged), so each
 * descriptor states the width its file really has.
 */
export function photoAttributes(
  source: PhotoSource,
  photo: PublicPhoto,
  sizes: string,
): { src: string; srcSet: string; sizes: string; width: number; height: number; alt: string } {
  const smaller = PHOTO_WIDTHS.filter((w) => w < photo.width);
  const widest =
    PHOTO_WIDTHS.find((w) => w >= photo.width) ?? PHOTO_WIDTHS[PHOTO_WIDTHS.length - 1];
  const candidates = [
    ...smaller.map((w) => `${source(photo.id, w)} ${w}w`),
    `${source(photo.id, widest ?? 1600)} ${Math.min(photo.width, 1600)}w`,
  ];
  return {
    src: source(photo.id, widest ?? 1600),
    srcSet: candidates.join(", "),
    sizes,
    width: photo.width,
    height: photo.height,
    alt: photo.alt,
  };
}

/** The ratio to reserve so the page does not jump when the picture loads, clamped to a sane band. */
export function photoAspect(photo: Pick<PublicPhoto, "width" | "height">): number {
  const ratio = photo.width / Math.max(photo.height, 1);
  return Math.min(Math.max(ratio, 0.6), 2.4);
}

/**
 * The picture for a guest's reply confirmation: the published cover photo, when there is a
 * published site with one. Both come from the guest views, which carry them only while published.
 */
export function confirmationPhoto(
  siteSlug: string | null,
  cover: PublicPhoto | null,
): ReturnType<typeof photoAttributes> | null {
  if (siteSlug === null || cover === null) return null;
  return photoAttributes(publicPhotoSource(siteSlug), cover, "(min-width: 640px) 576px, 100vw");
}
