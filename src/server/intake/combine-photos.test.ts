import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { readIntakeFile } from "./readers";
import { combinePhotos } from "./combine-photos";

async function photo(
  width: number,
  height: number,
  color: { r: number; g: number; b: number },
  options: { format?: "jpeg" | "png"; orientation?: number } = {},
): Promise<Uint8Array> {
  let image = sharp({ create: { width, height, channels: 3, background: color } });
  image = options.format === "png" ? image.png() : image.jpeg({ quality: 90 });
  if (options.orientation) {
    image = image.withMetadata({ orientation: options.orientation });
  }
  return new Uint8Array(await image.toBuffer());
}

async function pages(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  return pdf.getPages().map((p) => p.getSize());
}

describe("combinePhotos", () => {
  it("keeps one page per photo in the order given, each the shape of its photo", async () => {
    const wide = await photo(1200, 600, { r: 200, g: 40, b: 40 });
    const tall = await photo(500, 1000, { r: 40, g: 200, b: 40 }, { format: "png" });
    const square = await photo(800, 800, { r: 40, g: 40, b: 200 });
    const result = await combinePhotos([tall, wide, square]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const sizes = await pages(result.bytes);
    expect(sizes).toHaveLength(3);
    expect(sizes[0]?.height).toBeGreaterThan(sizes[0]?.width ?? 0);
    expect(sizes[1]?.width).toBeGreaterThan(sizes[1]?.height ?? 0);
    expect(sizes[2]?.width).toBe(sizes[2]?.height);
  });

  it("turns a photo upright from the camera's tag", async () => {
    // Stored wide, tagged "turn a quarter": shown tall.
    const turned = await photo(1200, 600, { r: 90, g: 90, b: 90 }, { orientation: 6 });
    const plain = await photo(600, 600, { r: 10, g: 10, b: 10 });
    const result = await combinePhotos([turned, plain]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [first] = await pages(result.bytes);
    expect(first?.height).toBeGreaterThan(first?.width ?? 0);
  });

  it("gives the same bytes for the same photos, with no producer or dates", async () => {
    const a = await photo(600, 800, { r: 1, g: 2, b: 3 });
    const b = await photo(800, 600, { r: 3, g: 2, b: 1 });
    const first = await combinePhotos([a, b]);
    const second = await combinePhotos([a, b]);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(Buffer.from(first.bytes).equals(Buffer.from(second.bytes))).toBe(true);
    const text = Buffer.from(first.bytes).toString("latin1");
    expect(text).not.toMatch(/\/Producer|\/CreationDate|\/ModDate|\/Creator/);
    expect(text).not.toMatch(/Exif/);
  });

  it("reads as a PDF whose pages are pictures", async () => {
    const result = await combinePhotos([
      await photo(600, 800, { r: 250, g: 250, b: 250 }),
      await photo(600, 800, { r: 240, g: 240, b: 240 }),
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const read = await readIntakeFile(result.bytes, "photos.pdf", "application/pdf");
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.mime).toBe("application/pdf");
    expect(read.parts).toHaveLength(2);
    expect(read.parts.every((p) => p.image_only === true)).toBe(true);
  });

  it("refuses one photo, more than ten, and names a photo that can't be read", async () => {
    const one = await photo(100, 100, { r: 0, g: 0, b: 0 });
    expect((await combinePhotos([one])).ok).toBe(false);
    expect((await combinePhotos(Array.from({ length: 11 }, () => one))).ok).toBe(false);
    const broken = one.slice(0, 40);
    const result = await combinePhotos([one, broken]);
    expect(result).toEqual({
      ok: false,
      reason: "Photo 2 couldn't be read. Take it again or add it as its own file.",
    });
  });
});
