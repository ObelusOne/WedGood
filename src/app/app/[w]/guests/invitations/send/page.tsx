import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { SendInvitations } from "@/features/events/send-invitations-form";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { linkAddressConfigured } from "@/server/events/link-urls";
import { loadSendPlan } from "@/server/events/send-read";
import { getMailProvider } from "@/server/mail/provider";
import { guestEmailEnabled } from "@/server/rsvp/flags";

export const metadata: Metadata = { title: "Send invitations" };

/**
 * Send invitations (ADR-078, INV-3): review who each prepared invitation goes to and the email,
 * then the owner or partner approves once. Its own page, not a tray (ADR-051): the list is long
 * and the email needs room. People who manage guests can review; only the owner or partner sends.
 */
export default async function SendInvitationsPage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const wid = access.wedding.id;
  const back = `/app/${wid}/guests/invitations`;
  const title = "Send invitations";
  const header = (
    <PageHeader
      title={title}
      detail="Check who each invitation goes to and read the email, then send them all at once. Each email carries a link just for that invitation."
    />
  );
  if (!hasCapability(access, "guests.manage")) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title={title} />}>
        <p className="text-body-md">
          Invitations give access to guest replies, so sending them is limited to the people who
          manage the guest list.
        </p>
      </PageTemplate>
    );
  }
  if (!guestEmailEnabled()) {
    return (
      <PageTemplate kind="reading" header={header}>
        <div className="space-y-4">
          <p className="text-body-md">
            Guest emails are switched off for this app, so invitations can&apos;t be sent by email.
            You can share them by hand.
          </p>
          <ButtonLink href={`${back}/share`} variant="primary">
            Share by hand
          </ButtonLink>
        </div>
      </PageTemplate>
    );
  }
  const plan = await loadSendPlan(wid, access.wedding);
  if (!plan) {
    return (
      <PageTemplate kind="reading" header={header}>
        <p role="alert" className="text-body-md">
          We couldn&apos;t load your invitations. Reload the page to try again.
        </p>
      </PageTemplate>
    );
  }
  const ended =
    plan.ended > 0 ? (
      <p className="text-body-md text-ink-muted">
        {plan.ended} prepared {plan.ended === 1 ? "invitation" : "invitations"} ended before{" "}
        {plan.ended === 1 ? "it was" : "they were"} sent. Prepare invitations again for those
        guests.
      </p>
    ) : null;
  if (plan.ready.length === 0 && plan.noEmail.length === 0) {
    return (
      <PageTemplate kind="reading" header={header}>
        <div className="space-y-4">
          <p className="text-body-md">
            No invitations are waiting to be sent. Prepare invitations first, then come back here to
            send them.
          </p>
          {ended}
          <div className="flex flex-wrap gap-3">
            <ButtonLink href={`${back}/bulk`} variant="primary">
              Prepare invitations
            </ButtonLink>
            <ButtonLink href={back} variant="outline">
              Back to invitations and replies
            </ButtonLink>
          </div>
        </div>
      </PageTemplate>
    );
  }
  const provider = getMailProvider();
  const blocked = !provider.configured
    ? "Email sending isn't set up yet, so invitations can't be sent. You can share them by hand."
    : !linkAddressConfigured()
      ? "The app's web address isn't set up, so links can't be made. Nothing can be sent yet."
      : null;
  const role = access.membership.role;
  return (
    <PageTemplate kind="reading" header={header}>
      <div className="space-y-6">
        {ended}
        <SendInvitations
          workspaceId={wid}
          ready={plan.ready}
          noEmail={plan.noEmail}
          canSend={role === "owner" || role === "partner"}
          blocked={blocked}
          captureOnly={provider.captureOnly}
          shareHref={`${back}/share`}
          backHref={back}
        />
      </div>
    </PageTemplate>
  );
}
