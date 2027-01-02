import "server-only";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { MAX_COMBINED_BYTES, MAX_PHOTO_PAGES } from "@/domain/intake/phone";

/** Refuse images that decode to more than this many pixels (a decompression-bomb guard). */
const MAX_PIXELS = 40_000_000;
/** The longer side of each page, in PDF points (A4's long side). */
const PAGE_LONG_SIDE = 842;
/** Tried in turn until the document fits the cap: longest side in pixels and JPEG quality. */
const STEPS = [
  { pixels: 2000, quality: 80 },
  { pixels: 1600, quality: 70 },
  { pixels: 1200, quality: 60 },
] as const;

export type CombineResult = { ok: true; bytes: Uint8Array } | { ok: false; reason: string };

/**
 * Photos of a printed brochure saved as one PDF, one page per photo in the order given (ADR-082,
 * INTAKE-9). Each photo has already passed the intake checks as a JPEG, PNG or WebP. It is decoded
 * and drawn again: turned upright from the camera's tag, at most 2000 pixels on its longer side,
 * on white (no transparency), as JPEG with no EXIF, location or camera details. The PDF carries no
 * producer, dates or other metadata, so the same photos in the same order give the same bytes and
 * a retried upload finds the document it already stored. If the pages don't fit 10 MB they are
 * drawn smaller; if they still don't, the person is asked to split them.
 */
export async function combinePhotos(photos: readonly Uint8Array[]): Promise<CombineResult> {
  if (photos.length < 2 || photos.length > MAX_PHOTO_PAGES) {
    return { ok: false, reason: `Combine 2 to ${MAX_PHOTO_PAGES} photos into one document.` };
  }
  for (const step of STEPS) {
    const pages: { jpeg: Uint8Array; width: number; height: number }[] = [];
    for (const [index, photo] of photos.entries()) {
      try {
        const out = await sharp(photo, {
          limitInputPixels: MAX_PIXELS,
          failOn: "error",
          animated: false,
        })
          .rotate()
          .resize({
            width: step.pixels,
            height: step.pixels,
            fit: "inside",
            withoutEnlargement: true,
          })
          .flatten({ background: "#ffffff" })
          .jpeg({ quality: step.quality, mozjpeg: true })
          .toBuffer({ resolveWithObject: true });
        pages.push({
          jpeg: new Uint8Array(out.data),
          width: out.info.width,
          height: out.info.height,
        });
      } catch {
        return {
          ok: false,
          reason: `Photo ${index + 1} couldn't be read. Take it again or add it as its own file.`,
        };
      }
    }
    const bytes = await toPdf(pages);
    if (bytes.byteLength <= MAX_COMBINED_BYTES) return { ok: true, bytes };
  }
  return {
    ok: false,
    reason: "Those photos make a document over 10 MB. Add the pages in two goes.",
  };
}

async function toPdf(
  pages: readonly { jpeg: Uint8Array; width: number; height: number }[],
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (const page of pages) {
    const image = await pdf.embedJpg(page.jpeg);
    const scale = PAGE_LONG_SIDE / Math.max(page.width, page.height);
    const width = Math.round(page.width * scale * 100) / 100;
    const height = Math.round(page.height * scale * 100) / 100;
    pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  }
  return pdf.save({ useObjectStreams: false });
}
