import type { Metadata } from "next";
import { GuestThemeScope } from "@/components/theme/guest-theme-scope";
import { Card } from "@/components/ui/card";
import { RsvpForm } from "@/features/events/rsvp-form";
import { lookupInvitation } from "@/server/rsvp/public";

// Token pages are private: never indexed, never cached, never leak the URL through Referer.
export const metadata: Metadata = {
  title: "Your invitation",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main id="main" className="mx-auto min-h-dvh max-w-xl space-y-6 px-4 py-10">
      {children}
    </main>
  );
}

export default async function RsvpPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const result = await lookupInvitation(token);

  if (result.kind !== "ok") {
    const message =
      result.kind === "throttled"
        ? "Too many attempts. Please wait a few minutes and try again."
        : result.kind === "unavailable"
          ? "Responses aren't available right now. Please try again later."
          : "This invitation link isn't working. It may have expired or been replaced. Please ask the couple for a new one.";
    return (
      <Shell>
        <h1 className="font-serif text-headline-mobile">Invitation</h1>
        <Card>
          <p className="text-body-md">{message}</p>
        </Card>
      </Shell>
    );
  }

  // The header (the couple's names, the event, its day, time and place) lives in the form, so it
  // can shrink to a slim bar once the guest is past the first step.
  return (
    <GuestThemeScope theme={result.theme} page>
      <Shell>
        <RsvpForm token={token} initial={result.view} />
      </Shell>
    </GuestThemeScope>
  );
}
