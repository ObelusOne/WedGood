import qrcode from "qrcode-generator";
import { describe, expect, it } from "vitest";
import { QR_QUIET_ZONE, qrModulesPath, qrViewSize } from "./qr-path";

describe("qrModulesPath", () => {
  it("draws one square per dark module, offset by the quiet zone", () => {
    const dark = new Set(["0,0", "1,1"]);
    expect(qrModulesPath(2, (r, c) => dark.has(`${r},${c}`))).toBe("M4 4h1v1h-1zM5 5h1v1h-1z");
    expect(qrModulesPath(2, () => false)).toBe("");
  });

  it("counts the quiet zone on both sides", () => {
    expect(qrViewSize(21)).toBe(21 + 2 * QR_QUIET_ZONE);
  });

  it("draws a real code for a link of the length the app makes, with its three finder squares", () => {
    const link = `https://wedding.example/rsvp/party/${"A".repeat(43)}`;
    const qr = qrcode(0, "M");
    qr.addData(link, "Byte");
    qr.make();
    const n = qr.getModuleCount();
    // A version 5 to 7 code: small enough to scan from a printed card.
    expect(n).toBeGreaterThanOrEqual(37);
    expect(n).toBeLessThanOrEqual(45);
    // Finder patterns: dark corners top-left, top-right and bottom-left; the bottom-right has none.
    for (const [r, c] of [
      [0, 0],
      [0, n - 1],
      [n - 1, 0],
      [3, 3],
    ] as const) {
      expect(qr.isDark(r, c)).toBe(true);
    }
    expect(qr.isDark(7, 7)).toBe(false);
    const path = qrModulesPath(n, (r, c) => qr.isDark(r, c));
    expect(path.startsWith(`M${QR_QUIET_ZONE} ${QR_QUIET_ZONE}h1`)).toBe(true);
  });
});
