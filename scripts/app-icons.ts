/**
 * Draws the installed app's icons (INTAKE-9): two linked rings in deep dusty rose on the ivory
 * canvas (03-DESIGN.md). Original artwork, drawn here; run `node scripts/app-icons.ts` after a
 * change and commit the PNGs in public/icons.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, "public", "icons");
const IVORY = "#FBF9F6";
const ROSE = "#8B4B58";

/** `inset` is the share of the canvas the rings may use (maskable icons keep a safe zone). */
function svg(size: number, inset: number, rounded: boolean): string {
  const c = size / 2;
  const r = (size * inset) / 4.2;
  const stroke = r * 0.28;
  const gap = r * 0.62;
  const corner = rounded ? size * 0.22 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${corner}" fill="${IVORY}"/>
  <g fill="none" stroke="${ROSE}" stroke-width="${stroke}">
    <circle cx="${c - gap}" cy="${c}" r="${r}"/>
    <circle cx="${c + gap}" cy="${c}" r="${r}"/>
  </g>
</svg>`;
}

const icons = [
  { file: "icon-192.png", size: 192, inset: 0.82, rounded: true },
  { file: "icon-512.png", size: 512, inset: 0.82, rounded: true },
  { file: "maskable-512.png", size: 512, inset: 0.62, rounded: false },
  { file: "apple-touch-icon.png", size: 180, inset: 0.74, rounded: false },
];

mkdirSync(out, { recursive: true });
for (const icon of icons) {
  await sharp(Buffer.from(svg(icon.size, icon.inset, icon.rounded)))
    .png({ compressionLevel: 9 })
    .toFile(path.join(out, icon.file));
  console.log(`public/icons/${icon.file}`);
}
