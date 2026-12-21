/**
 * Draws a QR code's modules as one SVG path (RF-03D QR sheet). Pure: it takes the size and a
 * "is this module dark" reader, so any encoder can feed it and the page renders plain SVG with no
 * HTML from the library. Each dark module is a 1×1 square, offset by a quiet zone.
 */

/** The blank border a scanner needs around a code, in modules (the standard asks for 4). */
export const QR_QUIET_ZONE = 4;

export function qrModulesPath(
  count: number,
  isDark: (row: number, col: number) => boolean,
  quiet = QR_QUIET_ZONE,
): string {
  const parts: string[] = [];
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (isDark(row, col)) parts.push(`M${col + quiet} ${row + quiet}h1v1h-1z`);
    }
  }
  return parts.join("");
}

/** The side of the whole drawing, quiet zone included, in modules. */
export function qrViewSize(count: number, quiet = QR_QUIET_ZONE): number {
  return count + quiet * 2;
}

export type PaperSize = "a4" | "letter";

/** The CSS `@page` size keyword for each paper the sheet offers. */
export const PAPER_CSS: Record<PaperSize, string> = { a4: "A4", letter: "letter" };
export const PAPER_LABEL: Record<PaperSize, string> = { a4: "A4", letter: "US Letter" };
