import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GuestThemeScope } from "@/components/theme/guest-theme-scope";
import { publicPhotoSource } from "@/domain/website/photo";
import { SiteView } from "@/features/website/site-view";
import { lookupPublishedSite } from "@/server/website/public";

// Always read live so an unpublish takes effect immediately and nothing stale is cached.
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const result = await lookupPublishedSite(slug);
  if (result.kind !== "ok")
    return { title: "Wedding website", robots: { index: false, follow: false } };
  const { site } = result;
  // The cover photo is what a link preview shows. Crawlers fetch the public photo route, which
  // serves it only while the site is published, so an unpublished site shows no image.
  const cover = site.photos?.cover;
  const image = cover && {
    url: publicPhotoSource(slug.toLowerCase())(cover.id, 1600),
    width: Math.min(cover.width, 1600),
    height: cover.height,
    alt: cover.alt,
  };
  return {
    title: site.title,
    ...(site.tagline !== undefined && { description: site.tagline }),
    referrer: "strict-origin-when-cross-origin",
    openGraph: {
      type: "website",
      title: site.title,
      ...(site.tagline !== undefined && { description: site.tagline }),
      ...(image && { images: [image] }),
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title: site.title,
      ...(site.tagline !== undefined && { description: site.tagline }),
      ...(image && { images: [{ url: image.url, alt: image.alt }] }),
    },
  };
}

export default async function PublicSitePage({ params }: Props) {
  const { slug } = await params;
  const result = await lookupPublishedSite(slug);
  if (result.kind === "missing") notFound();
  if (result.kind === "unavailable") {
    return (
      <main id="main" className="mx-auto min-h-dvh max-w-xl px-4 py-10">
        <h1 className="font-serif text-headline-mobile">Wedding website</h1>
        <p className="mt-4 text-body-md">
          This page isn&apos;t available right now. Please try again later.
        </p>
      </main>
    );
  }
  if (result.kind !== "ok") notFound();
  return (
    <GuestThemeScope theme={result.theme} page>
      <main id="main" className="min-h-dvh">
        <SiteView site={result.site} photoSource={publicPhotoSource(slug.toLowerCase())} />
      </main>
    </GuestThemeScope>
  );
}
