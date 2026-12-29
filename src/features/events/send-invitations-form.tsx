"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink, buttonClasses } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { bulkResultPeople } from "@/domain/events/bulk-links";
import {
  SEND_LIMIT,
  sendButtonLabel,
  sendCounts,
  type NoEmailUnit,
  type SendResult,
  type SendState,
  type SendUnit,
} from "@/domain/events/invitation-mail";
import { shareKey } from "@/domain/events/share-by-hand";
import { replyLinkParts } from "@/domain/guests/guest-mail";
import { sendInvitations } from "@/server/events/send-actions";

const idle: SendState = { status: "idle" };

/**
 * Send invitations (ADR-078, INV-3): the couple reviews who each prepared invitation goes to and
 * the email itself, then the owner or partner approves once for exactly the ticked list. Each email
 * gets a link of its own when approved; the preview shows where it goes, never a link. People with
 * no email address are listed apart, pointing to Share by hand.
 */
type FormProps = {
  workspaceId: string;
  ready: readonly SendUnit[];
  noEmail: readonly NoEmailUnit[];
  /** The member is the owner or partner. */
  canSend: boolean;
  /** Why nothing can be sent at all (email not set up), or null. */
  blocked: string | null;
  captureOnly: boolean;
  shareHref: string;
  backHref: string;
};

/**
 * The page's form, started again (a new review and approval key) after a send when the couple
 * reviews what's left, with the list read again from the server.
 */
export function SendInvitations(props: FormProps) {
  const router = useRouter();
  const [round, setRound] = useState(0);
  return (
    <SendInvitationsForm
      key={round}
      {...props}
      onAgain={() => {
        setRound((r) => r + 1);
        router.refresh();
      }}
    />
  );
}

function SendInvitationsForm({
  workspaceId,
  ready,
  noEmail,
  canSend,
  blocked,
  captureOnly,
  shareHref,
  backHref,
  onAgain,
}: FormProps & { onAgain: () => void }) {
  const [state, formAction, pending] = useActionState(sendInvitations, idle);
  const [chosen, setChosen] = useState<Set<string>>(
    () => new Set(ready.slice(0, SEND_LIMIT).map(shareKey)),
  );
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  // One key per visit: a double click or a retry of the same approval never sends twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  if (state.status === "ok") {
    return (
      <SendResults state={state} backHref={backHref} onAgain={onAgain} captureOnly={captureOnly} />
    );
  }

  const picked = ready.filter((u) => chosen.has(shareKey(u)));
  const emails = picked.reduce((n, u) => n + u.recipients.length, 0);
  const over = picked.length > SEND_LIMIT;
  const preview = picked.find((u) => shareKey(u) === previewKey) ?? picked[0] ?? ready[0] ?? null;
  const allTicked = ready.length > 0 && picked.length === ready.length;
  const set = (units: readonly SendUnit[], on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      for (const u of units) {
        if (on) next.add(shareKey(u));
        else next.delete(shareKey(u));
      }
      return next;
    });

  return (
    <form action={formAction} className="space-y-8" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />

      {ready.length > 0 && (
        <fieldset className="min-w-0 space-y-2" aria-describedby="send-ready-hint">
          <legend className="font-serif text-headline-sm text-ink">
            Who gets an email <span className="text-body-md text-ink-muted">({ready.length})</span>
          </legend>
          <p id="send-ready-hint" className="text-body-md text-ink-muted">
            Each person with an email address gets their own email. Untick anyone you&apos;re not
            ready to invite.
          </p>
          <label className="flex min-h-11 items-center gap-3 px-1 text-body-md font-semibold">
            <input
              type="checkbox"
              checked={allTicked}
              ref={(el) => {
                if (el) el.indeterminate = picked.length > 0 && !allTicked;
              }}
              onChange={(e) => set(ready, e.currentTarget.checked)}
              className="size-5 shrink-0 accent-action-secondary"
            />
            Tick all {ready.length}
          </label>
          <ul className="space-y-1 rounded-card border border-border-hairline p-2">
            {ready.map((u) => (
              <li key={shareKey(u)} data-testid="send-row">
                <label className="flex min-h-11 items-start gap-3 px-1 py-2">
                  <input
                    type="checkbox"
                    name="send"
                    value={`${shareKey(u)}:${u.reviewHash}`}
                    checked={chosen.has(shareKey(u))}
                    onChange={(e) => set([u], e.currentTarget.checked)}
                    className="mt-0.5 size-5 shrink-0 accent-action-secondary"
                  />
                  <span className="min-w-0 space-y-0.5">
                    <span className="block text-label-lg font-semibold wrap-anywhere">
                      {u.label}
                    </span>
                    <span className="block text-body-sm text-ink-muted wrap-anywhere">
                      {u.household ? `${bulkResultPeople(u)} · ` : ""}
                      {u.events.join(", ")}
                    </span>
                    <span className="block text-body-sm wrap-anywhere">
                      To: {u.recipients.map((r) => `${r.name} (${r.email})`).join(", ")}
                    </span>
                    {u.lastFailure && (
                      <span className="block">
                        <Badge tone="danger">Didn&apos;t go out last time</Badge>{" "}
                        <span className="text-body-sm text-ink-muted">{u.lastFailure}</span>
                      </span>
                    )}
                    {u.partlySent && (
                      <span className="block text-body-sm text-ink-muted">
                        Some people on it already have their email; only these get one now.
                      </span>
                    )}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      {noEmail.length > 0 && (
        <section aria-labelledby="send-no-email" className="space-y-2">
          <h2 id="send-no-email" className="font-serif text-headline-sm text-ink">
            No email address <span className="text-body-md text-ink-muted">({noEmail.length})</span>
          </h2>
          <p className="text-body-md text-ink-muted">
            Nobody on these invitations has an email address. Share them by hand, or add an address
            on the guest&apos;s page and come back.
          </p>
          <ul className="space-y-1 rounded-card border border-border-hairline p-2">
            {noEmail.map((u) => (
              <li key={shareKey(u)} className="px-1 py-2" data-testid="no-email-row">
                <span className="block text-label-lg font-semibold wrap-anywhere">{u.label}</span>
                <span className="block text-body-sm text-ink-muted wrap-anywhere">
                  {u.household ? `${bulkResultPeople(u)} · ` : ""}
                  {u.events.join(", ")}
                </span>
              </li>
            ))}
          </ul>
          <ButtonLink href={shareHref} variant="outline" size="sm">
            Share by hand
          </ButtonLink>
        </section>
      )}

      {preview && <EmailPreview units={picked} preview={preview} onChoose={setPreviewKey} />}

      {ready.length > 0 && (
        <section
          aria-label="What will happen"
          aria-live="polite"
          data-testid="send-summary"
          className="space-y-1 rounded-card border border-border-hairline bg-surface-sunken p-4 text-body-sm"
        >
          <p className="text-body-md font-semibold text-ink">
            {picked.length === 0
              ? "Tick an invitation to send it."
              : `${picked.length} ${picked.length === 1 ? "invitation" : "invitations"} will be sent, as ${emails} ${emails === 1 ? "email" : "emails"}.`}
          </p>
          <p className="text-ink-muted">
            Each email gets a link of its own, made when you send. Their guests move from Not sent
            yet to Waiting. Anything that changed since you opened this page is left out and named.
          </p>
          {captureOnly && (
            <p className="font-semibold text-ink">
              Emails are captured by the local test sink and not delivered to anyone.
            </p>
          )}
          {over && (
            <p className="font-semibold text-danger">
              Send {SEND_LIMIT} at most at a time. Send those, then come back for the rest.
            </p>
          )}
        </section>
      )}

      {state.status === "error" && (
        <p role="alert" className="rounded-control bg-danger-bg p-3 text-body-sm text-on-danger-bg">
          {state.message}
        </p>
      )}

      {ready.length > 0 &&
        (blocked ? (
          <p className="text-body-md font-semibold" data-testid="send-blocked">
            {blocked}
          </p>
        ) : canSend ? (
          <div className="flex flex-wrap justify-end">
            <Button
              type="submit"
              variant="primary"
              disabled={pending || picked.length === 0 || over}
            >
              {pending ? "Sending…" : sendButtonLabel(picked.length, emails)}
            </Button>
          </div>
        ) : (
          <p className="text-body-md font-semibold" data-testid="send-blocked">
            Only the owner or partner can send invitations. They can review this list and send it.
          </p>
        ))}
    </form>
  );
}

function EmailPreview({
  units,
  preview,
  onChoose,
}: {
  units: readonly SendUnit[];
  preview: SendUnit;
  onChoose: (key: string) => void;
}) {
  const id = useId();
  const parts = replyLinkParts(preview.body);
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-3" data-testid="email-preview">
      <h2 id={`${id}-title`} className="font-serif text-headline-sm text-ink">
        Email preview
      </h2>
      {units.length > 1 && (
        <SelectField
          label="Preview the email for"
          value={shareKey(preview)}
          onChange={(e) => onChoose(e.currentTarget.value)}
        >
          {units.map((u) => (
            <option key={shareKey(u)} value={shareKey(u)}>
              {u.label}
            </option>
          ))}
        </SelectField>
      )}
      <div className="space-y-2 rounded-card border border-border-hairline bg-surface p-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-body-sm">
          <dt className="font-semibold">To</dt>
          <dd className="wrap-anywhere">
            {preview.recipients.map((r) => r.email).join(", ")}
            {preview.recipients.length > 1 && " (one email each)"}
          </dd>
          <dt className="font-semibold">Subject</dt>
          <dd className="wrap-anywhere">{preview.subject}</dd>
        </dl>
        <div className="border-t border-border-hairline pt-3 text-body-md whitespace-pre-wrap wrap-anywhere">
          {parts ? (
            <>
              {parts.before}
              {"\n"}
              <span className="rounded-control bg-surface-sunken px-1 font-semibold">
                [A link just for them is added when you send]
              </span>
              {"\n"}
              {parts.after}
            </>
          ) : (
            preview.body
          )}
        </div>
      </div>
    </section>
  );
}

const STATUS_TITLE: Record<SendResult["status"], string> = {
  sent: "Sent",
  failed: "Didn't go out",
  not_sent: "Not sent",
};

function SendResults({
  state,
  backHref,
  onAgain,
  captureOnly,
}: {
  state: Extract<SendState, { status: "ok" }>;
  backHref: string;
  onAgain: () => void;
  captureOnly: boolean;
}) {
  const counts = sendCounts(state.results);
  const groups = (["sent", "failed", "not_sent"] as const).filter((s) =>
    state.results.some((r) => r.status === s),
  );
  return (
    <div className="space-y-6" data-testid="send-results">
      <p role="status" className="text-body-md font-semibold text-action-secondary">
        {state.message}
      </p>
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-body-md" aria-label="What happened">
        <div className="flex gap-2">
          <dt>{captureOnly ? "Captured" : "Sent"}</dt>
          <dd className="font-semibold">{counts.sent}</dd>
        </div>
        <div className="flex gap-2">
          <dt>Didn&apos;t go out</dt>
          <dd className="font-semibold">{counts.failed}</dd>
        </div>
        <div className="flex gap-2">
          <dt>Not sent</dt>
          <dd className="font-semibold">{counts.notSent}</dd>
        </div>
      </dl>
      {groups.map((s) => (
        <section key={s} aria-labelledby={`send-result-${s}`} className="space-y-2">
          <h2 id={`send-result-${s}`} className="text-label-lg font-semibold">
            {s === "sent" && captureOnly ? "Captured, not delivered" : STATUS_TITLE[s]}
          </h2>
          <ul className="space-y-1 rounded-card border border-border-hairline p-2">
            {state.results
              .filter((r) => r.status === s)
              .map((r, i) => (
                <li key={`${r.label}-${r.email}-${i}`} className="px-1 py-2 text-body-sm">
                  <span className="block font-semibold wrap-anywhere">
                    {r.name ? `${r.name} · ${r.label}` : r.label}
                  </span>
                  {r.email && <span className="block text-ink-muted wrap-anywhere">{r.email}</span>}
                  {r.detail && <span className="block wrap-anywhere">{r.detail}</span>}
                </li>
              ))}
          </ul>
        </section>
      ))}
      <div className="flex flex-wrap gap-3">
        {counts.failed + counts.notSent > 0 && (
          <Button type="button" variant="primary" onClick={onAgain}>
            Review the rest again
          </Button>
        )}
        <Link href={backHref} className={buttonClasses({ variant: "outline" })}>
          Back to invitations and replies
        </Link>
      </div>
    </div>
  );
}
