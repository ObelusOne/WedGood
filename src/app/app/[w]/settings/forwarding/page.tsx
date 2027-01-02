import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import {
  forwardingAddress,
  MAX_INBOUND_ATTACHMENTS,
  MAX_INBOUND_PER_DAY,
  REFUSAL_LABELS,
} from "@/domain/mail/forwarding";
import { ForwardingAddressControls } from "@/features/intake/forwarding-controls";
import { SettingsScopeNote } from "@/features/workspace/settings-scope-note";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { inboundMailServerState } from "@/server/mail/config";
import { loadForwardingAddress, loadRefusalCounts } from "@/server/mail/queries";

export const metadata: Metadata = { title: "Forwarding email" };

/**
 * Settings › Forwarding email (INTAKE-8, ADR-082): the wedding's own address for forwarding
 * vendor emails into To check. Seen and changed by those who manage documents, like To check.
 * Says honestly when the server can't receive mail.
 */
export default async function ForwardingSettingsPage({
  params,
}: {
  params: Promise<{ w: string }>;
}) {
  const access = await requireWorkspace((await params).w);
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  const canManage = hasCapability(access, "budget.manage");
  const server = inboundMailServerState();
  const [address, refusals] = canManage
    ? await Promise.all([loadForwardingAddress(wid), loadRefusalCounts(wid, new Date())])
    : [null, {}];
  const refused = Object.entries(REFUSAL_LABELS).flatMap(([reason, label]) => {
    const n = refusals[reason as keyof typeof REFUSAL_LABELS] ?? 0;
    return n > 0 ? [{ reason, n, label }] : [];
  });

  return (
    <PageTemplate
      kind="reading"
      header={
        <PageHeader
          title="Forwarding email"
          detail="Forward emails from venues and vendors to your wedding's own address. Their text and attachments arrive in To check for you to enter."
        />
      }
    >
      <SettingsScopeNote scope="wedding" name={access.wedding.name} />

      {!canManage ? (
        <p className="text-body-md">
          The forwarding address is private, like Documents: only the owner, a partner or an editor
          trusted with the budget can see it and forward to it.
        </p>
      ) : (
        <>
          <section aria-labelledby="address-heading" className="space-y-3">
            <h2 id="address-heading" className="text-title">
              {address ? "Your address" : "No address yet"}
            </h2>
            {!server.ok ? (
              <p className="text-body-md" data-testid="forwarding-unavailable">
                {server.message}
              </p>
            ) : (
              <>
                {!address && (
                  <p className="text-body-md">
                    Create a private address for this wedding. Anyone else who can add files can
                    forward to it from their own sign-in email.
                  </p>
                )}
                {/* Kept in the same place either way, so it announces a new address. */}
                <ForwardingAddressControls
                  workspaceId={wid}
                  current={
                    address
                      ? {
                          id: address.id,
                          address: forwardingAddress(address.localPart, server.domain),
                        }
                      : null
                  }
                  note={
                    <p className="text-body-md">
                      Send from the email address you sign in with
                      {access.user.email ? (
                        <>
                          , <span className="font-semibold wrap-anywhere">{access.user.email}</span>
                        </>
                      ) : null}
                      . Mail from any other address is refused, even if it has this address.
                    </p>
                  }
                />
              </>
            )}
          </section>

          <section aria-labelledby="what-happens-heading" className="space-y-3">
            <h2 id="what-happens-heading" className="text-title">
              What happens to a forwarded email
            </h2>
            <ul className="list-disc space-y-1 pl-5 text-body-md">
              <li>
                Its text and up to {MAX_INBOUND_ATTACHMENTS} attachments (PDF, photos, Word, Excel,
                CSV or text, 10 MB each) are kept with your private documents and listed in{" "}
                <Link href={`${base}/discover/to-check`} className="underline underline-offset-4">
                  To check
                </Link>
                .
              </li>
              <li>
                When the vendor who first sent it is one of your saved venues or vendors, it&apos;s
                filed under them; otherwise you choose whose it is.
              </li>
              <li>
                Nothing is booked, paid, replied to or shared. You check each file before anything
                is saved.
              </li>
              <li>
                Mail that isn&apos;t from a member&apos;s own address, or whose sender can&apos;t be
                confirmed, is refused and not kept. Up to {MAX_INBOUND_PER_DAY} messages a day are
                accepted.
              </li>
            </ul>
          </section>

          {refused.length > 0 && (
            <section aria-labelledby="refused-heading" className="space-y-3">
              <h2 id="refused-heading" className="text-title">
                Refused in the last 30 days
              </h2>
              <ul
                className="list-disc space-y-1 pl-5 text-body-md"
                data-testid="forwarding-refused"
              >
                {refused.map(({ reason, n, label }) => (
                  <li key={reason}>
                    {n} {n === 1 ? "message" : "messages"} {label}
                  </li>
                ))}
              </ul>
              <p className="text-body-sm text-ink-muted">
                Only the count is kept, never the message.
              </p>
            </section>
          )}
        </>
      )}
    </PageTemplate>
  );
}
