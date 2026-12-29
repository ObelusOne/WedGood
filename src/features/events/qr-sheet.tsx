"use client";

import qrcode from "qrcode-generator";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import type { BulkLinkResult } from "@/domain/events/bulk-links";
import {
  PAPER_CSS,
  PAPER_LABEL,
  qrModulesPath,
  qrViewSize,
  type PaperSize,
} from "@/domain/events/qr-path";

/**
 * The printable QR sheet for the links just created (RF-03D, D4): one card per household or guest,
 * with their name, events, a QR code of their link and the link itself in small type for anyone
 * who can't scan. Codes are made here in the browser from the links on screen; nothing is sent or
 * stored. Loaded only when the couple asks for it, so the encoder is not part of the page.
 */
export default function QrSheet({ links }: { links: readonly BulkLinkResult[] }) {
  const [paper, setPaper] = useState<PaperSize>("a4");
  const cards = links.filter((l): l is BulkLinkResult & { url: string } => l.url !== null);

  return (
    <section aria-labelledby="qr-sheet-title" className="space-y-4">
      {/* Only this sheet prints; the paper size is the one chosen below. */}
      <style>{`@page { size: ${PAPER_CSS[paper]}; margin: 12mm; }`}</style>
      <div className="space-y-3 print:hidden">
        <h2 id="qr-sheet-title" className="font-serif text-headline-sm text-ink">
          QR codes to print
        </h2>
        <p className="text-body-md text-ink-muted">
          One card per household or guest. Anyone who scans a code can reply for the people on it,
          so treat the printout like the links themselves.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <SelectField
            label="Paper size"
            value={paper}
            onChange={(e) => setPaper(e.target.value === "letter" ? "letter" : "a4")}
          >
            {(["a4", "letter"] as const).map((p) => (
              <option key={p} value={p}>
                {PAPER_LABEL[p]}
              </option>
            ))}
          </SelectField>
          <Button type="button" onClick={() => window.print()}>
            Print QR codes
          </Button>
        </div>
      </div>
      <ul
        aria-label="QR code cards"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-2 print:gap-[6mm]"
      >
        {cards.map((l, i) => (
          <li
            key={`${l.label}-${i}`}
            data-testid="qr-card"
            className="flex break-inside-avoid flex-col items-center gap-2 rounded-card border border-border-hairline bg-white p-4 text-center text-black print:min-h-[80mm] print:justify-center print:rounded-none print:border-dashed print:border-black/40 print:p-[4mm]"
          >
            <p className="font-serif text-headline-sm wrap-anywhere">{l.label}</p>
            {l.household && l.guests.length > 0 && (
              <p className="text-body-sm wrap-anywhere">{l.guests.map((g) => g.name).join(", ")}</p>
            )}
            <QrCode value={l.url} label={`QR code to reply for ${l.label}`} />
            <p className="text-body-sm">Scan to reply · {l.events.join(", ")}</p>
            <p className="font-mono text-[9px] leading-tight break-all text-black/70">{l.url}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A QR code drawn as plain SVG: black on white with its quiet zone, so it scans when printed. */
function QrCode({ value, label }: { value: string; label: string }) {
  const { path, size } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value, "Byte");
    qr.make();
    const count = qr.getModuleCount();
    return {
      path: qrModulesPath(count, (r, c) => qr.isDark(r, c)),
      size: qrViewSize(count),
    };
  }, [value]);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="size-44 shrink-0 print:size-[42mm]"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
