import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageTemplate } from "@/components/shell/page-template";
import { NewLookReview } from "@/features/prototype/new-look-review";
import { nextSample, sampleBySlug } from "@/features/prototype/samples";
import { requireWorkspace } from "@/server/auth/workspace-guard";

export const metadata: Metadata = { title: "New look (prototype)" };

/** One sample file in the "New look" prototype. Sample data only; nothing is saved. */
export default async function NewLookSamplePage({
  params,
}: {
  params: Promise<{ w: string; sample: string }>;
}) {
  const { w, sample: slug } = await params;
  const access = await requireWorkspace(w);
  const sample = sampleBySlug(slug);
  if (!sample) notFound();
  const next = nextSample(slug);
  const base = `/app/${access.wedding.id}/discover/new-look`;
  return (
    <PageTemplate kind="list">
      <NewLookReview
        key={sample.slug}
        sample={sample}
        nextHref={`${base}/${next.slug}`}
        nextName={next.record.name || next.file.name}
        listHref={base}
      />
    </PageTemplate>
  );
}
