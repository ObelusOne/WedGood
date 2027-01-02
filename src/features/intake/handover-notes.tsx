import type { BookingPrefill, ContractTerms, FigureSource } from "@/domain/intake/contract-receipt";
import { whereFound } from "@/domain/intake/contract-receipt";

const link = "font-semibold text-action-emphasis underline underline-offset-4";

/**
 * What a contract or receipt filled in on Record a booking or Record a payment (INTAKE-7), each
 * with the file's own words, then what to check. Server-rendered; nothing here is saved.
 */
export function HandoverNotes({
  testId,
  heading,
  fileTitle,
  fileHref,
  filled,
  flags,
  signature,
  cancellation,
  partLabels,
}: {
  testId: string;
  heading: string;
  fileTitle: string;
  fileHref: string;
  filled: BookingPrefill["filled"];
  flags: string[];
  signature?: ContractTerms["signature"];
  cancellation?: { text: string; source: FigureSource } | null;
  partLabels: Record<number, string>;
}) {
  const where = (s: FigureSource) => whereFound(s, (part) => partLabels[part] ?? `Part ${part}`);
  return (
    <section
      aria-labelledby={`${testId}-heading`}
      className="space-y-3 rounded-card border border-border-hairline bg-surface p-4"
      data-testid={testId}
    >
      <h2 id={`${testId}-heading`} className="text-label-lg font-semibold">
        {heading}
      </h2>
      {filled.length > 0 ? (
        <>
          <p className="text-body-md">
            Filled in from “{fileTitle}”. Check each figure against the file before you record it.
          </p>
          <ul className="divide-y divide-border-hairline" data-testid={`${testId}-filled`}>
            {filled.map((f, i) => (
              <li key={i} className="py-2 text-body-md">
                <span className="font-semibold">{f.label}:</span> {f.value}
                <span className="block text-body-sm text-ink-muted wrap-anywhere">
                  {f.source.seen
                    ? `Seen ${where(f.source).startsWith("page") ? "on" : "in"} ${where(f.source)}, check it.`
                    : `${capitalize(where(f.source))}: “${f.source.quote}”`}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-body-md">
          Nothing could be confirmed in “{fileTitle}”, so nothing is filled in. Enter the figures
          from the file.
        </p>
      )}
      {flags.length > 0 && (
        <div className="space-y-1" data-testid={`${testId}-flags`}>
          <h3 className="text-label-md font-semibold">To check</h3>
          <ul className="list-disc space-y-1 pl-5 text-body-md">
            {flags.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      )}
      {signature === "seen" && (
        <p className="text-body-md" data-testid={`${testId}-signature`}>
          A signature appears on the file. That describes the file only; tick the box below only if
          you have signed or agreed.
        </p>
      )}
      {signature === "empty" && (
        <p className="text-body-md" data-testid={`${testId}-signature`}>
          The file’s signature line looks empty. Record the booking once you have signed or agreed.
        </p>
      )}
      {cancellation && (
        <details className="text-body-md">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-action-emphasis">
            Cancellation terms, in the contract’s words
          </summary>
          <p className="wrap-anywhere">{cancellation.text}</p>
          <p className="text-body-sm text-ink-muted">{capitalize(where(cancellation.source))}.</p>
        </details>
      )}
      <p className="text-body-sm">
        <a href={fileHref} download className={link}>
          Open the file
        </a>
      </p>
    </section>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
