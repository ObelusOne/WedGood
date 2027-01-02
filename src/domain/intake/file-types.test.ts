import { describe, expect, it } from "vitest";
import { checkIntakeFile, CSV_MIME, decodeTextBytes, TEXT_MIME } from "./file-types";

const enc = new TextEncoder();
const PDF = enc.encode("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF");

describe("checkIntakeFile", () => {
  it("decides from the bytes: PDF and images as ADR-020, zips for the server to open", () => {
    expect(checkIntakeFile(PDF, "quote.pdf", "application/pdf")).toEqual({
      ok: true,
      type: "document",
      mime: "application/pdf",
    });
    expect(checkIntakeFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0]), "menu.docx", "")).toEqual({
      ok: true,
      type: "zip",
    });
  });

  it("a PDF named .csv is still a PDF", () => {
    expect(checkIntakeFile(PDF, "prices.csv", "")).toMatchObject({
      ok: true,
      mime: "application/pdf",
    });
  });

  it("recognises CSV and text by name, whatever Windows declares", () => {
    expect(checkIntakeFile(enc.encode("a,b"), "prices.csv", "application/vnd.ms-excel")).toEqual({
      ok: true,
      type: "text",
      mime: CSV_MIME,
    });
    expect(checkIntakeFile(enc.encode("a\tb"), "prices.TSV", "")).toMatchObject({ mime: CSV_MIME });
    expect(checkIntakeFile(enc.encode("hello"), "note.txt", "")).toMatchObject({ mime: TEXT_MIME });
    expect(checkIntakeFile(enc.encode("hello"), "note", TEXT_MIME)).toMatchObject({
      mime: TEXT_MIME,
    });
  });

  it("refuses OLE containers (passwords, old .doc/.xls), other types, empty and oversized files", () => {
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]);
    expect(checkIntakeFile(ole, "contract.doc", "")).toMatchObject({ ok: false });
    expect(checkIntakeFile(enc.encode("{\\rtf1}"), "menu.rtf", "")).toMatchObject({ ok: false });
    expect(checkIntakeFile(new Uint8Array(), "x.pdf", "")).toEqual({
      ok: false,
      reason: "The file is empty.",
    });
    expect(checkIntakeFile(new Uint8Array(10 * 1024 * 1024 + 1), "x.txt", "")).toMatchObject({
      ok: false,
      reason: "The file is larger than 10 MB.",
    });
  });
});

describe("decodeTextBytes", () => {
  it("reads UTF-8 with and without a byte-order mark, and UTF-16 with one", () => {
    expect(decodeTextBytes(enc.encode("Café"))).toEqual({
      ok: true,
      text: "Café",
      encoding: "utf-8",
    });
    expect(decodeTextBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode("Hi")]))).toMatchObject({
      text: "Hi",
    });
    expect(decodeTextBytes(new Uint8Array([0xff, 0xfe, 0x48, 0, 0x69, 0]))).toMatchObject({
      text: "Hi",
      encoding: "utf-16le",
    });
    expect(decodeTextBytes(new Uint8Array([0xfe, 0xff, 0, 0x48, 0, 0x69]))).toMatchObject({
      text: "Hi",
      encoding: "utf-16be",
    });
  });

  it("falls back to Windows-1252 for bytes that aren't UTF-8", () => {
    expect(decodeTextBytes(new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x20, 0x80]))).toEqual({
      ok: true,
      text: "Café €",
      encoding: "windows-1252",
    });
  });

  it("refuses NUL and other control bytes, and text with nothing in it", () => {
    expect(decodeTextBytes(new Uint8Array([0x41, 0x00, 0x42])).ok).toBe(false);
    expect(decodeTextBytes(new Uint8Array([0x41, 0x1b, 0x42])).ok).toBe(false);
    expect(decodeTextBytes(enc.encode(" \n\t "))).toEqual({
      ok: false,
      reason: "The file has no text in it.",
    });
    expect(decodeTextBytes(enc.encode("a\tb\r\nc\fd")).ok).toBe(true);
  });
});
