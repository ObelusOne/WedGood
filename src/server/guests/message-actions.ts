"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { draftMatchesPlan, withReplyLink } from "@/domain/guests/guest-mail";
import { eventLinkUrl, partyLinkUrl } from "@/server/events/link-urls";
import { getMailProvider, type MailOutcome } from "@/server/mail/provider";
import { generateInviteToken } from "@/server/members/invite-token";
import { guestEmailEnabled } from "@/server/rsvp/flags";
import { createUserClient } from "@/server/supabase/server";
import { planEventMessages } from "./messages";

export type GuestMessageActionState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

const OFF = "Guest emails are switched off.";
const RELOAD = "Reload the page and try again.";
const MAX_ITEMS = 200;

function friendlyMessageError(error: { code?: string }): string {
  switch (error.code) {
    case "42501":
      return "Only the workspace owner can approve sending email to guests.";
    case "28000":
      return "Please sign in again to continue.";
    case "55000":
      return "This email changed or was already handled. Reload to see the latest.";
    case "GM409":
      return "This email no longer matches: a reply, the guest's address or the invitation changed. Discard it and prepare a new one.";
    case "22023":
      return "Please check the details and try again.";
    default:
      return "We couldn't do that. Nothing was sent. Try again.";
  }
}

/** Gives the denial wording for a missing capability instead of an error page. */
async function guard(workspaceId: string, capability: "guests.manage" | "external.send") {
  try {
    await requireCapability(workspaceId, capability);
    return null;
  } catch (e) {
    if (e instanceof ForbiddenError) {
      return capability === "external.send"
        ? friendlyMessageError({ code: "42501" })
        : "Guest emails can only be managed by people who manage guests.";
    }
    throw e;
  }
}

/**
 * Prepares drafts for one event: confirmations for invitations a guest has replied to, or
 * reminders for people still waiting. The text is written from one read of the replies; the
 * database re-checks each item against that read and skips anything that changed or exists.
 * Nothing is sent.
 */
export async function prepareGuestMessages(
  _: GuestMessageActionState,
  form: FormData,
): Promise<GuestMessageActionState> {
  if (!guestEmailEnabled()) return { status: "error", message: OFF };
  const parsed = z
    .object({
      workspaceId: z.uuid(),
      eventId: z.uuid(),
      kind: z.enum(["rsvp_confirmation", "reply_reminder"]),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      eventId: form.get("eventId"),
      kind: form.get("kind"),
    });
  if (!parsed.success) return { status: "error", message: RELOAD };
  const { workspaceId, eventId, kind } = parsed.data;
  const denied = await guard(workspaceId, "guests.manage");
  if (denied) return { status: "error", message: denied };
  const access = await requireCapability(workspaceId, "guests.manage");

  const planned = await planEventMessages(workspaceId, eventId, kind, access.wedding, new Date());
  if (!planned) return { status: "error", message: RELOAD };
  if (planned.length === 0) {
    return {
      status: "ok",
      message:
        kind === "rsvp_confirmation"
          ? "No one to confirm: no guest with an email address has replied to this event yet."
          : "No one to remind: everyone with an email address on an open invitation has replied.",
    };
  }
  const items = planned.slice(0, MAX_ITEMS).map((p) => ({
    kind: p.kind,
    invitationId: p.invitationId,
    guestId: p.guestId,
    dedupeKey: p.dedupeKey,
    stateHash: p.stateHash,
    subject: p.subject,
    body: p.body,
  }));
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("prepare_guest_messages", {
    p_wedding: workspaceId,
    p_items: items,
  });
  if (error) return { status: "error", message: friendlyMessageError(error) };
  const counts = z.object({ created: z.number().int(), skipped: z.number().int() }).safeParse(data);
  if (!counts.success) return { status: "error", message: RELOAD };
  revalidatePath(`/app/${workspaceId}/guests/invitations`);
  const { created, skipped } = counts.data;
  const more = planned.length > MAX_ITEMS ? ` Prepare again for the next ${MAX_ITEMS}.` : "";
  const noun = kind === "rsvp_confirmation" ? "confirmation" : "reminder";
  if (created === 0) {
    return {
      status: "ok",
      message: `No new ${noun}s: they are already prepared for today, or the replies changed while preparing.${more}`,
    };
  }
  return {
    status: "ok",
    message: `Prepared ${created} ${noun}${created === 1 ? "" : "s"} to review${
      skipped > 0 ? ` (${skipped} already prepared or no longer needed)` : ""
    }. Nothing has been sent.${more}`,
  };
}

const oneMessage = z.object({
  workspaceId: z.uuid(),
  messageId: z.uuid(),
  version: z.coerce.number().int().min(1).max(999_999_999),
});
function parseOne(form: FormData) {
  return oneMessage.safeParse({
    workspaceId: form.get("workspaceId"),
    messageId: form.get("messageId"),
    version: form.get("version"),
  });
}

export async function discardGuestMessage(
  _: GuestMessageActionState,
  form: FormData,
): Promise<GuestMessageActionState> {
  if (!guestEmailEnabled()) return { status: "error", message: OFF };
  const parsed = parseOne(form);
  if (!parsed.success) return { status: "error", message: RELOAD };
  const { workspaceId, messageId, version } = parsed.data;
  const denied = await guard(workspaceId, "guests.manage");
  if (denied) return { status: "error", message: denied };
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("discard_guest_message", {
    p_wedding: workspaceId,
    p_message: messageId,
    p_expected_version: version,
  });
  if (error) return { status: "error", message: friendlyMessageError(error) };
  revalidatePath(`/app/${workspaceId}/guests/invitations`);
  return { status: "ok", message: "Discarded. It won't be sent." };
}

/** Adapter call that never throws: an adapter exception is a failed send, not a crash. */
async function deliver(message: {
  to: string;
  subject: string;
  text: string;
  idempotencyKey: string;
}): Promise<MailOutcome> {
  try {
    return await getMailProvider().send(message);
  } catch {
    return { status: "failed", reason: "The email service did not answer." };
  }
}

const begun = z.object({
  id: z.uuid(),
  version: z.number().int(),
  to: z.string().min(3).max(254),
  subject: z.string().min(1).max(200),
  body: z.string().min(1).max(5000),
  link: z.object({ id: z.uuid(), opens: z.enum(["invitation", "party"]) }).nullable(),
});

/**
 * The owner's approval of one message. The database marks it as being sent (and re-checks that it
 * still matches the replies and address), then the provider is called with the message id as the
 * idempotency key, then the outcome is recorded. Success is claimed only on the provider's receipt.
 */
export async function sendGuestMessage(
  _: GuestMessageActionState,
  form: FormData,
): Promise<GuestMessageActionState> {
  if (!guestEmailEnabled()) return { status: "error", message: OFF };
  const parsed = parseOne(form);
  if (!parsed.success) return { status: "error", message: RELOAD };
  const { workspaceId, messageId, version } = parsed.data;
  const denied = await guard(workspaceId, "external.send");
  if (denied) return { status: "error", message: denied };
  const provider = getMailProvider();
  if (!provider.configured) {
    return { status: "error", message: "Email sending isn't set up, so nothing was sent." };
  }
  if (!eventLinkUrl("check")) {
    return {
      status: "error",
      message:
        "The app's web address isn't set up, so reply links can't be made. Nothing was sent.",
    };
  }

  const supabase = await createUserClient();
  // Only text the app's own composer would write now is sent (review finding 2): the stored draft
  // is compared with a fresh composition from the current replies before anything is marked.
  const access = await requireCapability(workspaceId, "external.send");
  const stored = await supabase
    .from("guest_messages")
    .select("event_id, kind, invitation_id, guest_id, subject, body")
    .eq("wedding_id", workspaceId)
    .eq("id", messageId)
    .maybeSingle();
  if (stored.error || !stored.data) return { status: "error", message: RELOAD };
  const kind = stored.data.kind;
  if (kind !== "rsvp_confirmation" && kind !== "reply_reminder") {
    return { status: "error", message: RELOAD };
  }
  const planned = await planEventMessages(
    workspaceId,
    stored.data.event_id,
    kind,
    access.wedding,
    new Date(),
  );
  const check = draftMatchesPlan(
    {
      kind,
      invitationId: stored.data.invitation_id,
      guestId: stored.data.guest_id,
      subject: stored.data.subject,
      body: stored.data.body,
    },
    planned ?? [],
  );
  if (check !== "match") {
    return {
      status: "error",
      message:
        "This email no longer matches what we would write today (a reply, the event details or the reply date changed). Nothing was sent. Discard it and prepare a new one.",
    };
  }
  // A reminder carries a reply link of its own (GC-5, ADR-076). The token is made only now, at
  // approval; the database receives its hash, and the raw link goes only into the text handed to
  // the mail adapter below. It is never stored, logged or returned to the page.
  const token = kind === "reply_reminder" ? generateInviteToken() : null;
  const start = await supabase.rpc("begin_guest_message_send", {
    p_wedding: workspaceId,
    p_message: messageId,
    p_expected_version: version,
    ...(token ? { p_link_hash: token.hash } : {}),
  });
  if (start.error) return { status: "error", message: friendlyMessageError(start.error) };
  const msg = begun.safeParse(start.data);
  if (!msg.success) return { status: "error", message: RELOAD };

  const link = msg.data.link;
  let text: string | null = msg.data.body;
  if (kind === "reply_reminder") {
    const url =
      link && token
        ? link.opens === "party"
          ? partyLinkUrl(token.raw)
          : eventLinkUrl(token.raw)
        : null;
    text = url ? withReplyLink(msg.data.body, url) : null;
  } else if (link) {
    text = null;
  }
  // A reminder's key is its link, so approving again after an unknown result sends a fresh email
  // with the new link instead of being folded into the attempt whose link was just stopped.
  const outcome: MailOutcome = text
    ? await deliver({
        to: msg.data.to,
        subject: msg.data.subject,
        text,
        idempotencyKey: link ? link.id : msg.data.id,
      })
    : { status: "failed", reason: "The reply link couldn't be added." };
  const error =
    outcome.status === "failed"
      ? outcome.reason.slice(0, 300)
      : outcome.status === "rate_limited"
        ? `Rate limited; try again in ${outcome.retryAfterSeconds} seconds.`
        : null;
  const finish = await supabase.rpc("finish_guest_message_send", {
    p_wedding: workspaceId,
    p_message: messageId,
    p_version: msg.data.version,
    p_outcome: outcome.status,
    p_provider: provider.id,
    ...(outcome.status === "succeeded" ? { p_receipt: outcome.providerReceipt } : {}),
    ...(error ? { p_error: error } : {}),
  });
  revalidatePath(`/app/${workspaceId}/guests/invitations`);
  if (finish.error) {
    // The provider answered but the record didn't save; the row stays "sending" and can be
    // approved again after ten minutes with the same idempotency key.
    return {
      status: "error",
      message:
        outcome.status === "succeeded"
          ? "The email service accepted it, but we couldn't record that. Reload before trying again."
          : "Nothing was sent, and we couldn't record the result. Reload and try again.",
    };
  }
  switch (outcome.status) {
    case "succeeded":
      return {
        status: "ok",
        message: provider.captureOnly
          ? "Captured by the local test sink. It was not delivered to anyone."
          : "Handed to the email service. That doesn't mean it was delivered or read.",
      };
    case "unconfigured":
      return { status: "error", message: "Email sending isn't set up, so nothing was sent." };
    case "rate_limited":
      return {
        status: "error",
        message: `The email service asked us to wait. Try again in ${outcome.retryAfterSeconds} seconds.`,
      };
    case "failed":
      return { status: "error", message: "The email service refused it. Nothing was sent." };
  }
}

/**
 * Stops the reply link a sent reminder carried (GC-5). Anyone who manages guests may; the
 * invitation's own link keeps working.
 */
export async function revokeReminderLink(
  _: GuestMessageActionState,
  form: FormData,
): Promise<GuestMessageActionState> {
  if (!guestEmailEnabled()) return { status: "error", message: OFF };
  const parsed = z
    .object({ workspaceId: z.uuid(), messageId: z.uuid() })
    .safeParse({ workspaceId: form.get("workspaceId"), messageId: form.get("messageId") });
  if (!parsed.success) return { status: "error", message: RELOAD };
  const { workspaceId, messageId } = parsed.data;
  const denied = await guard(workspaceId, "guests.manage");
  if (denied) return { status: "error", message: denied };
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("revoke_reminder_link", {
    p_wedding: workspaceId,
    p_message: messageId,
  });
  if (error) {
    return {
      status: "error",
      message:
        error.code === "55000"
          ? "That link had already stopped working. Reload to see the latest."
          : friendlyMessageError(error),
    };
  }
  revalidatePath(`/app/${workspaceId}/guests/invitations`);
  return {
    status: "ok",
    message: "The reminder's link no longer works. The link in their invitation still does.",
  };
}
