import { ScrollRegion } from "@/components/ui/scroll-region";
import type { SourcePart } from "@/server/intake/queries";
import { HighlightCell, HighlightText } from "./highlight";

const MAX_ROWS = 200;
const link =
  "inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4";

/**
 * The file's text beside the form (INTAKE-3): each page, part or sheet as the readers kept it
 * (INTAKE-2). It is shown as plain text, never as markup, and nothing in it is followed as an
 * instruction. A photo is shown re-encoded; the original opens under the ADR-020 download rules.
 */
export function SourcePanel({
  title,
  what,
  parts,
  downloadHref,
  photoHref,
}: {
  title: string;
  /** Such as "PDF · 24 KB · 2 pages". */
  what: string;
  parts: SourcePart[];
  /** Null when downloads wait for a malware scanner. */
  downloadHref: string | null;
  /** The re-encoded photo, for a photo item; null otherwise. */
  photoHref: string | null;
}) {
  const textParts = parts.filter((p) => p.kind !== "image");
  return (
    <section
      aria-labelledby="review-source-heading"
      className="space-y-4 rounded-card border border-border-hairline bg-surface p-4"
    >
      <div className="space-y-1">
        <h2 id="review-source-heading" className="text-title font-semibold wrap-anywhere">
          {title}
        </h2>
        <p className="text-body-sm text-ink-muted">{what}</p>
        {downloadHref ? (
          <a href={downloadHref} download className={link}>
            Open the original
          </a>
        ) : (
          <p className="text-body-sm text-ink-muted">
            The original can be opened once downloads are turned on for this workspace&apos;s
            server.
          </p>
        )}
      </div>
      <div
        tabIndex={0}
        aria-label="The file's text"
        role="region"
        className="max-h-[70vh] space-y-5 overflow-y-auto rounded-control lg:max-h-[calc(100vh-16rem)]"
        data-testid="review-source-text"
      >
        {photoHref && (
          // A re-encoded copy made on the server, never the uploaded bytes.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photoHref}
            alt={`The photo: ${title}`}
            className="w-full rounded-control border border-border-hairline"
          />
        )}
        {textParts.length === 0 && !photoHref && (
          <p className="text-body-md text-ink-muted">
            No text was read from this file. Open the original to read it.
          </p>
        )}
        {textParts.map((part) => (
          <article
            key={part.position}
            aria-labelledby={`part-${part.position}`}
            id={`source-part-${part.position}`}
            className="space-y-2"
          >
            <h3 id={`part-${part.position}`} className="text-label-lg font-semibold">
              {part.label}
            </h3>
            {part.imageOnly ? (
              <p className="text-body-sm text-ink-muted">
                No text on this page. It may be a scan or a picture: open the original to read it.
              </p>
            ) : part.cells && part.cells.length > 0 ? (
              <SheetTable part={part.position} label={part.label} rows={part.cells} />
            ) : (
              <p className="text-body-md whitespace-pre-wrap wrap-anywhere">
                <HighlightText part={part.position} text={part.body} />
              </p>
            )}
            {part.truncated && (
              <p className="text-body-sm text-ink-muted">
                This part is long. The rest is in the original.
              </p>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

function SheetTable({
  part,
  label,
  rows,
}: {
  part: number;
  label: string;
  rows: { r: string; v: string }[][];
}) {
  const shown = rows.slice(0, MAX_ROWS);
  return (
    <>
      <ScrollRegion label={label}>
        <table className="min-w-full border-collapse text-body-sm">
          <tbody>
            {shown.map((row, i) => (
              <tr key={i} className="border-b border-border-hairline align-top">
                <th scope="row" className="px-2 py-1 text-left font-normal text-ink-muted">
                  {(/\d+$/.exec(row[0]?.r ?? "") ?? [String(i + 1)])[0]}
                </th>
                {row.map((cell) => (
                  <td key={cell.r} className="px-2 py-1 whitespace-pre-wrap">
                    <span className="sr-only">{cell.r}: </span>
                    <HighlightCell part={part} cell={cell.r} text={cell.v} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
      {rows.length > MAX_ROWS && (
        <p className="text-body-sm text-ink-muted">
          Showing the first {MAX_ROWS} of {rows.length} rows. The rest is in the original.
        </p>
      )}
    </>
  );
}
