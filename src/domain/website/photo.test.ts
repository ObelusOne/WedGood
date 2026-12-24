import { describe, expect, it } from "vitest";
import {
  checkPhotoFile,
  parseAlt,
  parsePhotoWidth,
  photoAspect,
  photoAttributes,
  photoObjectKey,
  readDraftPhotos,
  toPublicPhoto,
} from "./photo";

const ID = "0b9f4e2a-5d3c-4c1e-9a77-2f1d6e8b3c10";
const source = (id: string, w: number) => `/p/${id}/${w}`;

describe("parseAlt", () => {
  it("is required, and tidied", () => {
    expect(parseAlt("   ")).toMatchObject({ ok: false });
    expect(parseAlt("  Two   people\n laughing ")).toEqual({
      ok: true,
      alt: "Two people laughing",
    });
  });
  it("has a limit and refuses control characters", () => {
    expect(parseAlt("a".repeat(200)).ok).toBe(true);
    expect(parseAlt("a".repeat(201)).ok).toBe(false);
    expect(parseAlt("bad\u0007bell").ok).toBe(false);
  });
});

describe("checkPhotoFile", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
  it("accepts a JPEG whether or not the browser named its type", () => {
    expect(checkPhotoFile(jpeg, "image/jpeg").ok).toBe(true);
    expect(checkPhotoFile(jpeg, "").ok).toBe(true);
  });
  it("decides from the bytes", () => {
    expect(checkPhotoFile(jpeg, "image/png")).toMatchObject({ ok: false });
    expect(checkPhotoFile(new TextEncoder().encode("<svg/>"), "image/svg+xml").ok).toBe(false);
    expect(checkPhotoFile(new TextEncoder().encode("%PDF-1.4"), "application/pdf").ok).toBe(false);
    expect(checkPhotoFile(new Uint8Array(), "image/jpeg").ok).toBe(false);
  });
});

describe("readDraftPhotos", () => {
  it("keeps well-formed photos and drops anything else", () => {
    const photos = readDraftPhotos({
      cover: { id: ID, alt: "A", w: 1600, h: 900, rights: "own" },
      story: { id: "not-a-uuid", alt: "B", w: 1, h: 1, rights: "own" },
      extra: { id: ID },
    });
    expect(Object.keys(photos)).toEqual(["cover"]);
    expect(photos.cover).toEqual({ id: ID, alt: "A", width: 1600, height: 900, rights: "own" });
  });
  it("refuses a rights answer that is not one of the two", () => {
    expect(
      readDraftPhotos({ cover: { id: ID, alt: "A", w: 1, h: 1, rights: "reference" } }),
    ).toEqual({});
    expect(readDraftPhotos(null)).toEqual({});
  });
  it("never lets the rights answer reach a visitor", () => {
    const photo = readDraftPhotos({
      cover: { id: ID, alt: "A", w: 2, h: 3, rights: "own" },
    }).cover!;
    expect(toPublicPhoto(photo)).toEqual({ id: ID, alt: "A", width: 2, height: 3 });
  });
});

describe("photoObjectKey and parsePhotoWidth", () => {
  it("builds keys from ids and fixed widths only", () => {
    expect(photoObjectKey("draft", "w1", ID, 960)).toBe(`draft/w1/${ID}/960.webp`);
    expect(photoObjectKey("published", "w1", ID, 480)).toBe(`published/w1/${ID}/480.webp`);
  });
  it("accepts only the three stored widths", () => {
    expect(parsePhotoWidth("480")).toBe(480);
    expect(parsePhotoWidth("1600")).toBe(1600);
    for (const bad of ["", "100", "0960", "960.webp", "../1600", "1600 ", "99999"]) {
      expect(parsePhotoWidth(bad)).toBeNull();
    }
  });
});

describe("photoAttributes", () => {
  it("lists each stored width and states a file's true width", () => {
    const a = photoAttributes(source, { id: ID, alt: "x", width: 1600, height: 900 }, "100vw");
    expect(a.srcSet).toBe(`/p/${ID}/480 480w, /p/${ID}/960 960w, /p/${ID}/1600 1600w`);
    expect(a.src).toBe(`/p/${ID}/1600`);
  });
  it("does not claim a larger width than a small photo has", () => {
    const a = photoAttributes(source, { id: ID, alt: "x", width: 700, height: 500 }, "100vw");
    expect(a.srcSet).toBe(`/p/${ID}/480 480w, /p/${ID}/960 700w`);
    const tiny = photoAttributes(source, { id: ID, alt: "x", width: 600, height: 400 }, "50vw");
    expect(tiny.srcSet).toBe(`/p/${ID}/480 480w, /p/${ID}/960 600w`);
  });
});

describe("photoAspect", () => {
  it("is the real shape, within a sane band", () => {
    expect(photoAspect({ width: 1600, height: 1000 })).toBeCloseTo(1.6);
    expect(photoAspect({ width: 100, height: 1000 })).toBe(0.6);
    expect(photoAspect({ width: 5000, height: 100 })).toBe(2.4);
  });
});
