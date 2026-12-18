import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { AuthFrame } from "@/components/auth/auth-frame";
import { FormErrorFocus } from "@/components/ui/form-error-focus";
import { listTimeZones } from "@/domain/wedding/settings";
import { SettingsForm } from "@/features/workspace/settings-form";
import { requireSessionUser } from "@/server/auth/session";
import { createUserClient } from "@/server/supabase/server";
import { createWorkspace } from "@/server/workspace/actions";

export const metadata: Metadata = {
  title: "Start your wedding workspace",
  robots: { index: false, follow: false },
};

export default async function OnboardingPage() {
  const user = await requireSessionUser("/app/onboarding");
  const supabase = await createUserClient();
  const { count, error } = await supabase
    .from("memberships")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .eq("status", "active");
  if (error) throw new Error("Could not load workspaces");
  const hasWorkspaces = (count ?? 0) > 0;

  return (
    <AuthFrame
      title="Let's start your wedding workspace"
      intro="Add your names or a name for the wedding. Everything else can wait until you're ready."
    >
      {/* Outside the workspace layout, so the error-focus helper is mounted here too. */}
      <FormErrorFocus />
      <SettingsForm
        action={createWorkspace}
        timeZones={listTimeZones()}
        detectTimeZone
        layout="onboarding"
        submitLabel="Create workspace"
        pendingLabel="Creating…"
        // One key per page load: a double click or retry can't create a second workspace.
        hidden={{ idempotencyKey: randomUUID() }}
        defaults={{
          partnerOneName: "",
          partnerTwoName: "",
          name: "",
          date: "",
          timezone: "America/New_York",
          baseCurrency: "USD",
          targetBudget: "",
          targetGuestCount: "",
          location: "",
        }}
      />
      {hasWorkspaces ? (
        <p>
          <Link
            href="/app?all=1"
            className="font-semibold text-action-emphasis underline underline-offset-4"
          >
            Back to your workspaces
          </Link>
        </p>
      ) : (
        <p className="text-body-md break-words text-ink-muted">
          Invited to help with someone else&apos;s wedding? Open the link they sent you while signed
          in as {user.email ?? "this account"}. You don&apos;t need to create a workspace.
        </p>
      )}
    </AuthFrame>
  );
}
