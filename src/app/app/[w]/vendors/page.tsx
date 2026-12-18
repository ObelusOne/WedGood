import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MyTeam } from "@/features/vendors/my-team";

export const metadata: Metadata = { title: "Vendors" };

export default async function VendorsPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<{ weights?: string | string[] }>;
}) {
  const [{ w }, { weights }] = await Promise.all([params, searchParams]);
  // The scoring weights used to open from here; they live in Settings now.
  if (weights === "1") redirect(`/app/${w}/settings/planning-preferences?weights=1`);
  return <MyTeam workspaceId={w} />;
}
