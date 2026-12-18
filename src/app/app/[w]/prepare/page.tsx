import { redirect } from "next/navigation";

/** Prepare became Vendors (ADR-042); ?weights=1 goes straight to the scoring weights in Settings. */
export default async function PreparePage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<{ weights?: string | string[] }>;
}) {
  const { weights } = await searchParams;
  const { w } = await params;
  redirect(
    weights === "1" ? `/app/${w}/settings/planning-preferences?weights=1` : `/app/${w}/vendors`,
  );
}
