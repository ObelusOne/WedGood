import { crc32, inflateRawSync } from "node:zlib";

/**
 * A small, strict reader for the zip containers Word and Excel use (INTAKE-2, ADR-082). Server only;
 * no dependency. It reads the central directory, refuses what an Office file never needs (zip64,
 * encryption, unusual compression, odd paths, thousands of entries) and caps the uncompressed size
 * from the declared sizes before inflating anything. Each entry is inflated with an output limit equal
 * to its declared size and checked against its CRC, so a file that lies about its sizes (a zip bomb)
 * is refused rather than expanded.
 */

export const ZIP_LIMITS = {
  maxEntries: 1000,
  /** All entries together, uncompressed. */
  maxTotalBytes: 50 * 1024 * 1024,
  /** One entry, uncompressed. */
  maxEntryBytes: 25 * 1024 * 1024,
  /** Uncompressed to compressed, for entries over 1 MB. Real Office XML compresses around 10:1. */
  maxRatio: 200,
} as const;

export type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  crc: number;
  localOffset: number;
};

export type ZipArchive = {
  entries: ReadonlyMap<string, ZipEntry>;
  /** The entry's bytes, or null if it is missing or fails its checks. */
  read: (name: string) => Uint8Array | null;
};

export type ZipResult = { ok: true; zip: ZipArchive } | { ok: false; reason: string };

const DAMAGED = "This file couldn't be opened. It may be damaged; save it again and add it.";
const TOO_BIG =
  "This file expands to more than we can read safely. Remove large pictures or split it, then add it again.";

export function openZip(bytes: Uint8Array): ZipResult {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => view.getUint16(o, true);
  const u32 = (o: number) => view.getUint32(o, true);

  // End of central directory: 22 bytes plus a comment of up to 65,535 bytes, at the very end.
  let eocd = -1;
  for (let o = bytes.byteLength - 22; o >= Math.max(0, bytes.byteLength - 65557); o--) {
    if (u32(o) === 0x06054b50) {
      eocd = o;
      break;
    }
  }
  if (eocd < 0) return { ok: false, reason: DAMAGED };
  const count = u16(eocd + 10);
  const cdSize = u32(eocd + 12);
  const cdOffset = u32(eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    return { ok: false, reason: TOO_BIG }; // zip64: never needed for a 10 MB Office file
  }
  if (count > ZIP_LIMITS.maxEntries) return { ok: false, reason: TOO_BIG };
  if (cdOffset + cdSize > eocd) return { ok: false, reason: DAMAGED };

  const entries = new Map<string, ZipEntry>();
  let total = 0;
  let o = cdOffset;
  for (let i = 0; i < count; i++) {
    if (o + 46 > eocd || u32(o) !== 0x02014b50) return { ok: false, reason: DAMAGED };
    const flags = u16(o + 8);
    const method = u16(o + 10);
    const crc = u32(o + 16);
    const compressedSize = u32(o + 20);
    const size = u32(o + 24);
    const nameLength = u16(o + 28);
    const extraLength = u16(o + 30);
    const commentLength = u16(o + 32);
    const localOffset = u32(o + 42);
    const nameEnd = o + 46 + nameLength;
    if (nameEnd > eocd) return { ok: false, reason: DAMAGED };
    const name = new TextDecoder("utf-8").decode(bytes.subarray(o + 46, nameEnd));
    o = nameEnd + extraLength + commentLength;

    if (flags & 0x1) {
      return {
        ok: false,
        reason:
          "This file is protected by a password. Remove the password, save it and add it again.",
      };
    }
    if (method !== 0 && method !== 8) return { ok: false, reason: DAMAGED };
    if (
      name === "" ||
      name.length > 300 ||
      name.startsWith("/") ||
      name.includes("\\") ||
      name.split("/").includes("..") ||
      /[\u0000-\u001f]/.test(name)
    ) {
      return { ok: false, reason: DAMAGED };
    }
    if (entries.has(name)) return { ok: false, reason: DAMAGED };
    if (size > ZIP_LIMITS.maxEntryBytes) return { ok: false, reason: TOO_BIG };
    if (method === 0 && size !== compressedSize) return { ok: false, reason: DAMAGED };
    if (size > 1024 * 1024 && size > compressedSize * ZIP_LIMITS.maxRatio) {
      return { ok: false, reason: TOO_BIG };
    }
    total += size;
    if (total > ZIP_LIMITS.maxTotalBytes) return { ok: false, reason: TOO_BIG };
    entries.set(name, { name, method, compressedSize, size, crc, localOffset });
  }

  const read = (name: string): Uint8Array | null => {
    const entry = entries.get(name);
    if (!entry) return null;
    const lo = entry.localOffset;
    if (lo + 30 > cdOffset || u32(lo) !== 0x04034b50) return null;
    const start = lo + 30 + u16(lo + 26) + u16(lo + 28);
    const end = start + entry.compressedSize;
    if (end > cdOffset) return null;
    const raw = bytes.subarray(start, end);
    let out: Uint8Array;
    if (entry.method === 0) {
      out = raw;
    } else {
      try {
        // The limit makes an entry that inflates past its declared size throw, not expand.
        out = inflateRawSync(raw, { maxOutputLength: Math.max(1, entry.size) });
      } catch {
        return null;
      }
    }
    if (out.byteLength !== entry.size || crc32(out) >>> 0 !== entry.crc) return null;
    return out;
  };

  return { ok: true, zip: { entries, read } };
}
