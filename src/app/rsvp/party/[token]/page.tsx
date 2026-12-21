import type { Metadata } from "next";
import { GuestThemeScope } from "@/components/theme/guest-theme-scope";
import { Card } from "@/components/ui/card";
import { PartyRsvpForm } from "@/features/events/party-rsvp-form";
import { partyLinksEnabled } from "@/server/rsvp/flags";
import { lookupParty } from "@/server/rsvp/public";

// Token pages are private: never indexed, never cached, never leak the URL through Referer.
export const metadata: Metadata = {
  title: "Your invitation",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";

const BROKEN =
  "This invitation link isn't working. It may have expired or been replaced. Please ask the couple for a new one.";

function Notice({ message }: { message: string }) {
  return (
    <main id="main" className="mx-auto min-h-dvh max-w-xl space-y-6 px-4 py-10">
      <h1 className="font-serif text-headline-mobile">Invitation</h1>
      <Card>
        <p className="text-body-md">{message}</p>
      </Card>
    </main>
  );
}

/** One link for every event a party is invited to (UX-06). */
export default async function PartyRsvpPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!partyLinksEnabled()) return <Notice message={BROKEN} />;
  const result = await lookupParty(token);
  if (result.kind !== "ok") {
    return (
      <Notice
        message={
          result.kind === "throttled"
            ? "Too many attempts. Please wait a few minutes and try again."
            : result.kind === "unavailable"
              ? "Responses aren't available right now. Please try again later."
              : BROKEN
        }
      />
    );
  }
  const view = result.view;
  if (view.events.length === 0) {
    return (
      <Notice message="There's nothing to answer on this link right now. Please contact the couple." />
    );
  }
  // The header (the couple's names, each event with its day, time and place) lives in the form, so
  // it can shrink to a slim bar once the guest is past the first step.
  return (
    <GuestThemeScope theme={result.theme} page>
      <main id="main" className="mx-auto min-h-dvh max-w-xl space-y-6 px-4 py-10">
        <PartyRsvpForm token={token} initial={view} />
      </main>
    </GuestThemeScope>
  );
}
