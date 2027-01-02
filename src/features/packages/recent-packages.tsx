import Link from "next/link";
import { Card } from "@/components/ui/card";
import { presetDef } from "@/domain/packages/catalog";
import type { Freshness, PackageSummary } from "@/server/packages/queries";
import { FreshnessBadge } from "./freshness-badge";
import { downloadHref, freshCopyHref, madeOn } from "./links";

const link = "font-semibold text-action-emphasis underline underline-offset-4";
const action = `${link} inline-flex min-h-11 items-center`;

/**
 * Dated copies already made, newest first, each with its files and, once the plan has moved, the
 * way to a fresh copy. Used on Share and on the coordinator handoff.
 */
export function RecentPackages({
  base,
  packages,
  freshness,
  headingId,
  heading,
  headingLevel: Heading = "h2",
  allHref,
}: {
  base: string;
  packages: readonly PackageSummary[];
  freshness: ReadonlyMap<string, Freshness>;
  headingId: string;
  heading: string;
  headingLevel?: "h2" | "h3";
  /** The full list of packages, linked under the recent ones (Share, ADR-080). */
  allHref?: string;
}) {
  if (packages.length === 0) return null;
  return (
    <Card as="section" aria-labelledby={headingId} className="space-y-1">
      <Heading id={headingId} className="text-title">
        {heading}
      </Heading>
      <ul className="divide-y divide-border-hairline" data-testid="recent-packages">
        {packages.map((p) => {
          const state = freshness.get(p.id) ?? "unknown";
          return (
            <li key={p.id} className="space-y-1 py-3 first:pt-2 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Link
                  href={`${base}/plan/packages/${p.id}`}
                  className={`${link} min-w-0 wrap-anywhere`}
                >
                  {p.title}
                </Link>
                <FreshnessBadge state={state} />
              </div>
              <p className="text-body-sm text-ink-muted">
                {presetDef(p.preset).label}
                {p.recipient ? ` · for ${p.recipient}` : ""} · {madeOn(p.createdAt)}
              </p>
              <p className="flex flex-wrap items-center gap-x-4">
                {p.artifacts.map((a) => (
                  <a key={a.format} href={downloadHref(base, p.id, a.format)} className={action}>
                    Download {a.format.toUpperCase()}
                    <span className="sr-only"> of {p.title}</span>
                  </a>
                ))}
                {state === "stale" && (
                  <Link href={freshCopyHref(base, p)} className={action}>
                    Make a fresh copy<span className="sr-only"> of {p.title}</span>
                  </Link>
                )}
              </p>
            </li>
          );
        })}
      </ul>
      {allHref && (
        <p className="border-t border-border-hairline pt-1">
          <Link href={allHref} className={action}>
            See all packages
          </Link>
        </p>
      )}
    </Card>
  );
}
