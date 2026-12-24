import sharp, { type Sharp } from "sharp";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { processSitePhoto } from "./photo-process";

/** A real picture: a gradient, so it is not a flat colour the encoder can shrink to nothing. */
async function picture(
  width: number,
  height: number,
  format: "jpeg" | "png" | "webp" = "jpeg",
  extra?: (s: Sharp) => Sharp,
) {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3;
      raw[i] = (x * 255) / width;
      raw[i + 1] = (y * 255) / height;
      raw[i + 2] = 128;
    }
  }
  const base = sharp(raw, { raw: { width, height, channels: 3 } });
  const shaped = extra ? extra(base) : base;
  return new Uint8Array(await shaped[format]().toBuffer());
}

describe("processSitePhoto", () => {
  it("stores three WebP sizes and never enlarges a smaller photo", async () => {
    const out = await processSitePhoto(await picture(1200, 800), "image/jpeg");
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.photo.files.map((f) => f.width)).toEqual([480, 960, 1600]);
    const sizes = await Promise.all(
      out.photo.files.map(async (f) => {
        const meta = await sharp(f.bytes).metadata();
        return [meta.format, meta.width];
      }),
    );
    expect(sizes).toEqual([
      ["webp", 480],
      ["webp", 960],
      ["webp", 1200],
    ]);
    expect(out.photo).toMatchObject({ width: 1200, height: 800 });
  });

  it("drops EXIF, including the location, and any embedded profile", async () => {
    const withMetadata = await picture(1000, 700, "jpeg", (s) =>
      s.withExif({
        IFD0: { Copyright: "Private Person", Artist: "Someone Real" },
        IFD3: {
          GPSLatitudeRef: "N",
          GPSLatitude: "51/1 30/1 0/1",
          GPSLongitudeRef: "W",
          GPSLongitude: "0/1 7/1 0/1",
        },
      }),
    );
    // The fixture really does carry the data we expect to lose.
    const before = await sharp(withMetadata).metadata();
    expect(before.exif).toBeDefined();
    expect(Buffer.from(withMetadata).includes(Buffer.from("Someone Real"))).toBe(true);

    const out = await processSitePhoto(withMetadata, "image/jpeg");
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    for (const file of out.photo.files) {
      const meta = await sharp(file.bytes).metadata();
      expect(meta.exif).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.icc).toBeUndefined();
      const raw = Buffer.from(file.bytes);
      for (const marker of ["Someone Real", "Private Person", "EXIF", "GPS"]) {
        expect(raw.includes(Buffer.from(marker))).toBe(false);
      }
    }
  });

  it("applies the camera's rotation before the tag is dropped", async () => {
    // Stored sideways (1400 wide, 900 tall) with orientation 6: it is really upright 900 by 1400.
    const sideways = await picture(1400, 900, "jpeg", (s) => s.withMetadata({ orientation: 6 }));
    const out = await processSitePhoto(sideways, "image/jpeg");
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.photo).toMatchObject({ width: 900, height: 1400 });
    const meta = await sharp(out.photo.files[2]!.bytes).metadata();
    expect([meta.width, meta.height, meta.orientation]).toEqual([900, 1400, undefined]);
  });

  it("accepts PNG and WebP, and decides from the bytes", async () => {
    expect((await processSitePhoto(await picture(900, 600, "png"), "image/png")).ok).toBe(true);
    expect((await processSitePhoto(await picture(900, 600, "webp"), "")).ok).toBe(true);
    // A PNG sent as if it were a JPEG is refused.
    const lie = await processSitePhoto(await picture(900, 600, "png"), "image/jpeg");
    expect(lie).toMatchObject({ ok: false });
  });

  it("refuses text, scripts, PDFs and SVG renamed as pictures", async () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    for (const bytes of [
      enc("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"),
      enc("%PDF-1.7\n1 0 obj"),
      enc("<?php echo 1; ?>"),
      new Uint8Array(),
    ]) {
      expect((await processSitePhoto(bytes, "image/jpeg")).ok).toBe(false);
    }
  });

  it("refuses a file whose signature is right but whose picture is broken", async () => {
    const good = await picture(1200, 800);
    const broken = good.slice(0, Math.floor(good.length / 3));
    expect((await processSitePhoto(broken, "image/jpeg")).ok).toBe(false);
    const hollow = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect((await processSitePhoto(hollow, "image/jpeg")).ok).toBe(false);
  });

  it("refuses a picture that is too small to look good, and says why", async () => {
    const out = await processSitePhoto(await picture(300, 200), "image/jpeg");
    expect(out).toMatchObject({ ok: false });
    if (!out.ok) expect(out.reason).toMatch(/at least 600 pixels/);
  });

  it("refuses a file over the size limit before decoding it", async () => {
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    big.set([0xff, 0xd8, 0xff]);
    const out = await processSitePhoto(big, "image/jpeg");
    expect(out).toMatchObject({ ok: false });
    if (!out.ok) expect(out.reason).toMatch(/larger than 10 MB/);
  });

  it("refuses a small file that expands past the pixel limit", async () => {
    // 7000 x 7000 is 49 million pixels: a few hundred kilobytes as a flat PNG, too large to decode.
    const flat = await sharp({
      create: { width: 7000, height: 7000, channels: 3, background: "#cccccc" },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(flat.length).toBeLessThan(10 * 1024 * 1024);
    const out = await processSitePhoto(new Uint8Array(flat), "image/png");
    expect(out.ok).toBe(false);
  });
});
