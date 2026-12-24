import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { presetDef, sectionDef } from "@/domain/packages/catalog";
import { reviewPackage } from "@/domain/packages/review";
import { FreshnessBadge } from "@/features/packages/freshness-badge";
import { downloadHref, freshCopyHref, madeOn } from "@/features/packages/links";
import { PackageDocumentView } from "@/features/packages/package-document-view";
import { PackageReviewCard } from "@/features/packages/package-review";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadPackage, packageChanges, packageFreshness } from "@/server/packages/queries";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";

export const metadata: Metadata = { title: "Package" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PackagePage({
  params,
}: {
  params: Promise<{ w: string; id: string }>;
}) {
  const { w, id } = await params;
  const access = await requireWorkspace(w);
  if (!hasCapability(access, "exports.create") || !UUID.test(id)) notFound();
  const pkg = await loadPackage(access.wedding.id, id);
  if (!pkg) notFound();
  const base = `/app/${access.wedding.id}`;
  const state = (await packageFreshness(access.wedding.id, [pkg])).get(pkg.id) ?? "unknown";
  const changes = state === "stale" ? await packageChanges(access.wedding.id, pkg) : null;
  const review = reviewPackage(pkg.sections, pkg.options);

  return (
    <PageTemplate
      kind="reading"
      header={
        <PageHeader
          title={pkg.title}
          detail={
            <>
              {presetDef(pkg.preset).label}
              {pkg.recipient ? ` · for ${pkg.recipient}` : ""} · made {madeOn(pkg.generatedAt)}
            </>
          }
          meta={
            <>
              <div className="flex flex-wrap items-center gap-3">
                <FreshnessBadge state={state} />
                <span className="text-body-sm text-ink-muted">Plan revision {pkg.revision}</span>
              </div>
              <p className="text-body-sm text-ink-muted">
                A downloaded file can&apos;t be taken back once you share it.
              </p>
            </>
          }
          action={
            <div className="flex flex-wrap items-center gap-3" data-testid="package-downloads">
              {pkg.artifacts.map((a) => (
                <ButtonLink
                  key={a.format}
                  href={downloadHref(base, pkg.id, a.format)}
                  variant={a.format === "pdf" ? "primary" : "outline"}
                  prefetch={false}
                >
                  Download {a.format.toUpperCase()} ({Math.max(1, Math.round(a.bytes / 1024))} KB)
                </ButtonLink>
              ))}
            </div>
          }
        />
      }
    >
      <Card as="section" aria-labelledby="freshness" className="space-y-3">
        <CardTitle id="freshness">
          {state === "stale" ? "Your plan has changed" : "Snapshot"}
        </CardTitle>
        <p role="status" className="text-body-md" data-testid="package-freshness">
          {state === "current"
            ? "Your plan still matches this package."
            : state === "stale"
              ? `${changes ? `${changes.sentence} ` : "Something in these sections has changed since this was made. "}The files and the contents below are unchanged and show the plan as it was.`
              : "We couldn't compare this with your current plan right now."}
        </p>
        {state === "stale" && (
          <p>
            <ButtonLink href={freshCopyHref(base, pkg)} variant="primary">
              Make a fresh copy
            </ButtonLink>
          </p>
        )}
        <dl className="grid gap-x-6 gap-y-2 text-body-md sm:grid-cols-[12rem_1fr]">
          <dt className="font-semibold text-ink-muted">Generated</dt>
          <dd>{madeOn(pkg.generatedAt)}</dd>
          <dt className="font-semibold text-ink-muted">Sections</dt>
          <dd>{pkg.sections.map((s) => sectionDef(s).label).join(", ")}</dd>
          <dt className="font-semibold text-ink-muted">Reference</dt>
          <dd className="break-all">{pkg.digest.slice(0, 16)}</dd>
        </dl>
      </Card>

      <PackageReviewCard
        review={review}
        headingId="in-it"
        title="What this copy carries"
        level="h2"
      />

      <section aria-labelledby="contents" className="space-y-4">
        <h2 id="contents" className="font-serif text-headline-sm">
          What it contains
        </h2>
        {pkg.document ? (
          <div className="rounded-card border border-border-hairline bg-surface p-4 sm:p-6">
            <PackageDocumentView doc={pkg.document} />
          </div>
        ) : (
          <Card>
            <p className="text-body-md">
              This snapshot can&apos;t be displayed. The files are unaffected.
            </p>
          </Card>
        )}
      </section>
    </PageTemplate>
  );
}
