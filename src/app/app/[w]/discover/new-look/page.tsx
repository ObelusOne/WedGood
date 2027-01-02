import { FileText, Mail, NotebookPen } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { ButtonLink } from "@/components/ui/button";
import { formatMinorDisplay } from "@/domain/money/money";
import { estimate, estimateHeadline } from "@/features/prototype/estimate";
import { PrototypeNote } from "@/features/prototype/new-look-review";
import { SAMPLES, SAMPLE_WEDDING, type Sample } from "@/features/prototype/samples";
import { requireWorkspace } from "@/server/auth/workspace-guard";

export const metadata: Metadata = { title: "New look (prototype)" };

const nameLink =
  "inline-block py-0.5 text-body-lg font-semibold wrap-anywhere text-ink underline-offset-4 hover:underline";

const { guests, currency } = SAMPLE_WEDDING;

/** The one line a row says about its file: the answer the couple wants first. */
function gist(s: Sample): string {
  if (s.gist) return s.gist;
  if (!s.read) return "Not read: a few questions to answer from your notes";
  if (s.costs) {
    const e = estimate(s.costs, guests, currency);
    return `${estimateHeadline(e, currency)} ${s.estimateFor ?? ""}`.trim();
  }
  if (s.packages) {
    const prices = s.packages.map((p) => p.costs[0]?.amountMinor ?? 0);
    const low = formatMinorDisplay(Math.min(...prices), currency);
    const high = formatMinorDisplay(Math.max(...prices), currency);
    return `${s.packages.length} packages, ${low} to ${high} a guest`;
  }
  return s.glance.map((g) => g.value).join(" · ");
}

const icon = (s: Sample) => (!s.read ? NotebookPen : s.file.kind === "Email" ? Mail : FileText);

/**
 * The "New look" prototype's inbox (a proposal for To check, ADR-082): the sample files as rows
 * that say what each one means for the wedding before it is opened. Sample data only; nothing is
 * read from or written to the database. The real To check is unchanged.
 */
export default async function NewLookPage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const base = `/app/${access.wedding.id}/discover`;
  return (
    <PageTemplate
      kind="list"
      header={
        <PageHeader
          title="New from your files"
          detail={`${SAMPLES.length} to look over`}
          meta={<PrototypeNote />}
          action={
            <ButtonLink href={`${base}/to-check`} variant="outline" size="sm">
              Back to To check
            </ButtonLink>
          }
        />
      }
    >
      <p className="max-w-[45rem] text-body-md">
        A simpler way to add venues and vendors from files: each one opens as a card that answers
        your questions first (what it costs for your guests, whether it fits, what to know), and you
        fix only what&apos;s wrong. Figures are for a sample wedding on {SAMPLE_WEDDING.dateLabel}{" "}
        with {guests} guests.
      </p>
      <ul
        className="divide-y divide-border-hairline border-y border-border-hairline"
        data-testid="new-look-list"
      >
        {SAMPLES.map((s) => {
          const Icon = icon(s);
          const name = s.record.name || s.file.name;
          return (
            <li key={s.slug} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
              <Icon aria-hidden="true" className="size-5 shrink-0 text-ink-muted" />
              <div className="min-w-0 flex-1 basis-56">
                <Link href={`${base}/new-look/${s.slug}`} className={nameLink}>
                  {name}
                </Link>
                <p className="text-body-md">{gist(s)}</p>
                <p className="text-body-sm text-ink-muted">
                  {s.kindLabel} · {s.file.name}
                  {s.record.saved ? " · for a saved " + s.record.kind : ""}
                </p>
              </div>
              <ButtonLink
                href={`${base}/new-look/${s.slug}`}
                variant="outline"
                size="sm"
                aria-label={`Look over ${name}`}
              >
                Look it over
              </ButtonLink>
            </li>
          );
        })}
      </ul>
    </PageTemplate>
  );
}
