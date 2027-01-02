import type { Metadata } from "next";
import { AuthFrame } from "@/components/auth/auth-frame";
import { ButtonLink } from "@/components/ui/button";
import { isShareProblem, type ShareProblem } from "@/domain/intake/phone";

export const metadata: Metadata = {
  title: "Couldn't add that",
  robots: { index: false, follow: false },
};

const EXPLANATIONS: Record<ShareProblem, string> = {
  "too-large":
    "That's more than the app takes at once: 30 MB in all, 10 MB a file. Share fewer files at a time.",
  "too-many": "Share up to 10 files at a time.",
  unreadable: "What was shared couldn't be read. Try sharing it again, or add it from the app.",
  empty: "Nothing came with the share. Try again from the other app.",
  unavailable:
    "Uploads aren't working on this server right now. Nothing was kept. Try again later, or add the files from the app.",
  "too-many-holds":
    "You have several shares waiting for a wedding. Finish or close those first, or wait an hour.",
};

/** Why a share from a phone couldn't be kept (INTAKE-9). Nothing was kept in any of these cases. */
export default async function ShareProblemPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>;
}) {
  const { reason } = await searchParams;
  return (
    <AuthFrame title="Couldn't add that" intro="Nothing was kept.">
      <p className="text-body-md">
        {isShareProblem(reason) ? EXPLANATIONS[reason] : "Try sharing it again."}
      </p>
      <ButtonLink href="/app" variant="outline">
        Go to your wedding
      </ButtonLink>
    </AuthFrame>
  );
}
