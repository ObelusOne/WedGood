"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import {
  BULK_CSV_FILENAME,
  bulkResultPeople,
  type BulkLinkResult,
  type BulkLinksState,
} from "@/domain/events/bulk-links";

// The QR encoder loads only when the couple asks for the printable sheet.
const QrSheet = dynamic(() => import("./qr-sheet"), {
  ssr: false,
  loading: () => <p className="text-body-md text-ink-muted">Making QR codes…</p>,
});

/** Downloads text without sending it anywhere: the file is made here, from the links on screen. */
function saveText(text: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * New links, shown once (ADR-078, INV-4): a copy button per household or guest, the spreadsheet
 * and the printable QR sheet, all made in the browser from the links on screen. Leaving the page
 * forgets them; nothing here is stored or sent.
 */
export function LinkResults({
  state,
  backHref,
  backLabel,
}: {
  state: Extract<BulkLinksState, { status: "ok" }>;
  backHref: string;
  backLabel: string;
}) {
  const [copied, setCopied] = useState<number | null>(null);
  const [copyFailed, setCopyFailed] = useState<number | null>(null);
  const [qr, setQr] = useState(false);
  const shown = state.links.some((l) => l.url !== null);
  const copy = async (i: number, link: BulkLinkResult) => {
    try {
      await navigator.clipboard.writeText(link.url ?? "");
      setCopied(i);
      setCopyFailed(null);
    } catch {
      setCopyFailed(i);
    }
  };
  return (
    <div className="space-y-8" data-testid="link-results">
      <div className="space-y-4 print:hidden">
        <p role="status" className="text-body-md font-semibold text-action-secondary">
          {state.message}
        </p>
        {shown && (
          <div
            role="note"
            className="space-y-1 rounded-card border border-border-strong bg-surface-raised p-3 text-body-md"
          >
            <p className="font-semibold">Keep these links private</p>
            <p>
              Anyone who has a link, in the file or on a printed sheet, can answer for those guests.
              For privacy the links are shown only now. Leaving this page forgets them, and the file
              is not kept anywhere else. Delete it once you have used it.
            </p>
          </div>
        )}
        {state.leftOut > 0 && (
          <p className="text-body-md">
            {state.leftOut} {state.leftOut === 1 ? "invitation was" : "invitations were"} not ticked
            and still {state.leftOut === 1 ? "has" : "have"} no link. Come back when you are ready
            to share {state.leftOut === 1 ? "it" : "them"}.
          </p>
        )}
        {state.csv !== null && (
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="primary"
              onClick={() => saveText(state.csv ?? "", BULK_CSV_FILENAME, "text/csv;charset=utf-8")}
            >
              Download spreadsheet (CSV)
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-pressed={qr}
              onClick={() => setQr((v) => !v)}
            >
              QR codes to print
            </Button>
          </div>
        )}
        {state.links.length > 0 && (
          <ul className="space-y-2" aria-label="New links">
            {state.links.map((l, i) => (
              <li
                key={`${l.label}-${i}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border-hairline p-3"
              >
                <div className="min-w-0">
                  <p className="text-label-lg font-semibold wrap-anywhere">{l.label}</p>
                  <p className="text-body-sm text-ink-muted wrap-anywhere">
                    {l.household ? `${bulkResultPeople(l)} · ` : ""}
                    {l.events.join(", ")}
                  </p>
                </div>
                {l.url !== null && (
                  <div className="text-right">
                    <Button type="button" variant="outline" onClick={() => void copy(i, l)}>
                      {copied === i ? "Copied" : "Copy link"}
                      <span className="sr-only"> for {l.label}</span>
                    </Button>
                    {copyFailed === i && (
                      <p role="status" className="mt-1 text-body-sm text-danger">
                        Your browser wouldn&apos;t copy it. Use the spreadsheet instead.
                      </p>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <Link href={backHref} className={buttonClasses({ variant: "outline" })}>
          {backLabel}
        </Link>
      </div>
      {qr && shown && <QrSheet links={state.links} />}
    </div>
  );
}
