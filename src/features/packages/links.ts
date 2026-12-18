import type { PackageSummary } from "@/server/packages/queries";

/** Dated, in UTC, like the rest of the package screens. */
export function madeOn(iso: string): string {
  return `${new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(iso))} UTC`;
}

/** The preview step prefilled with the same recipient, sections and options as a saved copy. */
export function freshCopyHref(base: string, pkg: PackageSummary): string {
  const q = new URLSearchParams({
    preset: pkg.preset,
    customized: "1",
    preview: "1",
    title: pkg.title,
    recipient: pkg.recipient,
    paper: pkg.paper,
    orientation: pkg.orientation,
  });
  pkg.sections.forEach((s) => q.append("sections", s));
  pkg.formats.forEach((f) => q.append("formats", f));
  if (pkg.options.includeContacts) q.set("includeContacts", "on");
  if (pkg.options.includeNotes) q.set("includeNotes", "on");
  return `${base}/plan/packages/new?${q.toString()}`;
}

export const downloadHref = (base: string, id: string, format: string) =>
  `${base}/plan/packages/${id}/download?format=${format}`;
