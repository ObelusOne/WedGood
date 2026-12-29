"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  SEND_LIMIT,
  SEND_SKIP_REASON,
  type SendResult,
  type SendState,
  type SendUnit,
} from "@/domain/events/invitation-mail";
import { shareKey } from "@/domain/events/share-by-hand";
import { withReplyLink } from "@/domain/guests/guest-mail";
import { requireWorkspace } from "@/server/auth/workspace-guard";
import { getMailProvider, type MailOutcome } from "@/server/mail/provider";
import { generateInviteToken } from "@/server/members/invite-token";
import { guestEmailEnabled } from "@/server/rsvp/flags";
import { createUserClient } from "@/server/supabase/server";
import { eventLinkUrl, linkAddressConfigured, partyLinkUrl } from "./link-urls";
import { loadSendPlan, sha256 } from "./send-read";

const input = z.object({ workspaceId: z.uuid(), key: z.string().min(8).max(128) });
/** "kind:id:reviewHash", one per ticked invitation, exactly as the review page wrote it. */
const reviewed = /^(event|party):([0-9a-f-]{36}):([0-9a-f]{64})$/;
/** Emails handed to the mail service at once. */
const PARALLEL = 4;

const begun = z.object({
  replayed: z.boolean(),
  items: z.array(
    z.object({
      kind: z.enum(["event", "party"]),
      id: z.uuid(),
      status: z.enum(["begun", "skipped"]),
      reason: z.string().optional(),
      messages: z
        .array(
          z.object({
            id: z.uuid(),
            version: z.number().int(),
            guest: z.uuid(),
            to: z.string(),
            link: z.uuid(),
            opens: z.enum(["invitation", "party"]),
          }),
        )
        .optional(),
    }),
  ),
});

function fail(message: string): SendState {
  return { status: "error", message };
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

/**
 * The owner's or partner's one approval for the reviewed invitations (ADR-078, INV-3). Only the
 * ticked invitations go, and only if each still reads exactly as reviewed; anything changed is left
 * out with its reason, never added. The database begins each one under its lock, then each email
 * gets its own link, made here and put only in the text handed to the mail adapter (never stored,
 * logged or returned), and its outcome is recorded. Success is claimed only on the adapter's receipt.
 */
export async function sendInvitations(_: SendState, form: FormData): Promise<SendState> {
  if (!guestEmailEnabled()) return fail("Guest emails are switched off. Nothing was sent.");
  const parsed = input.safeParse({
    workspaceId: form.get("workspaceId"),
    key: form.get("idempotencyKey"),
  });
  if (!parsed.success) return fail("Reload the page and try again.");
  const { workspaceId, key } = parsed.data;
  const access = await requireWorkspace(workspaceId);
  const role = access.membership.role;
  if (role !== "owner" && role !== "partner") {
    return fail("Only the owner or partner can send invitations. Nothing was sent.");
  }
  const provider = getMailProvider();
  if (!provider.configured) return fail("Email sending isn't set up, so nothing was sent.");
  if (!linkAddressConfigured()) {
    return fail("The app's web address isn't set up, so links can't be made. Nothing was sent.");
  }
  const ticked = [...new Set(form.getAll("send").map(String))]
    .map((v) => reviewed.exec(v))
    .filter((m): m is RegExpExecArray => m !== null);
  if (ticked.length === 0) return fail("Tick at least one invitation to send.");
  if (ticked.length > SEND_LIMIT) {
    return fail(`Send ${SEND_LIMIT} at most at a time. Nothing was sent.`);
  }

  // The list as it reads now. An invitation is sent only if it still reads exactly as reviewed.
  const plan = await loadSendPlan(workspaceId, access.wedding);
  if (!plan) return fail("We couldn't read your invitations. Nothing was sent. Try again.");
  const now = new Map(plan.ready.map((u) => [shareKey(u), u]));
  const results: SendResult[] = [];
  const toSend: SendUnit[] = [];
  for (const [, kind, id, hash] of ticked) {
    const unit = now.get(`${kind}:${id}`);
    if (!unit) {
      results.push({
        label: "An invitation",
        name: "",
        email: null,
        status: "not_sent",
        detail: SEND_SKIP_REASON.gone!,
      });
    } else if (unit.reviewHash !== hash) {
      results.push(...notSent(unit, SEND_SKIP_REASON.changed!));
    } else {
      toSend.push(unit);
    }
  }

  const tokens = new Map<string, ReturnType<typeof generateInviteToken>>();
  if (toSend.length > 0) {
    const items = toSend.map((u) => ({
      kind: u.kind,
      id: u.id,
      version: u.version,
      messages: u.recipients.map((r) => {
        const token = generateInviteToken();
        tokens.set(`${shareKey(u)}:${r.guestId}`, token);
        return {
          guest: r.guestId,
          invitation: r.invitationId,
          email: r.email,
          subject: u.subject,
          body: u.body,
          state: sha256(r.stateText),
          hash: token.hash,
        };
      }),
    }));
    const supabase = await createUserClient();
    const { data, error } = await supabase.rpc("begin_invitation_sends", {
      p_wedding: workspaceId,
      p_items: items,
      p_idempotency_key: key,
    });
    if (error) return fail(friendlySendError(error));
    const start = begun.safeParse(data);
    if (!start.success) return fail("Reload the page to see what was sent.");
    if (start.data.replayed) {
      return fail(
        "This approval was already used. Nothing more was sent. Reload the page to see each invitation's status.",
      );
    }
    const unitOf = new Map(toSend.map((u) => [shareKey(u), u]));
    const jobs: (() => Promise<SendResult>)[] = [];
    for (const item of start.data.items) {
      const unit = unitOf.get(`${item.kind}:${item.id}`)!;
      if (item.status === "skipped") {
        results.push(
          ...notSent(unit, SEND_SKIP_REASON[item.reason ?? ""] ?? SEND_SKIP_REASON.changed!),
        );
        continue;
      }
      for (const m of item.messages ?? []) {
        const recipient = unit.recipients.find((r) => r.guestId === m.guest);
        const token = tokens.get(`${shareKey(unit)}:${m.guest}`);
        jobs.push(async () => {
          const url = token
            ? m.opens === "party"
              ? partyLinkUrl(token.raw)
              : eventLinkUrl(token.raw)
            : null;
          const text = url ? withReplyLink(unit.body, url) : null;
          // The key is the email's link, so another try after an unknown result is a new email
          // with a new link, never folded into the attempt whose link was stopped.
          const outcome: MailOutcome = text
            ? await deliver({ to: m.to, subject: unit.subject, text, idempotencyKey: m.link })
            : { status: "failed", reason: "The link couldn't be added." };
          const error =
            outcome.status === "failed"
              ? outcome.reason.slice(0, 300)
              : outcome.status === "rate_limited"
                ? `Rate limited; try again in ${outcome.retryAfterSeconds} seconds.`
                : null;
          const finish = await supabase.rpc("finish_guest_message_send", {
            p_wedding: workspaceId,
            p_message: m.id,
            p_version: m.version,
            p_outcome: outcome.status,
            p_provider: provider.id,
            ...(outcome.status === "succeeded" ? { p_receipt: outcome.providerReceipt } : {}),
            ...(error ? { p_error: error } : {}),
          });
          const base = { label: unit.label, name: recipient?.name ?? "", email: m.to };
          if (finish.error) {
            return {
              ...base,
              status: outcome.status === "succeeded" ? "sent" : "failed",
              detail:
                outcome.status === "succeeded"
                  ? "The email service took it, but we couldn't record that. Reload before trying again."
                  : "It didn't go out, and we couldn't record that. Reload before trying again.",
            };
          }
          return outcome.status === "succeeded"
            ? { ...base, status: "sent", detail: null }
            : {
                ...base,
                status: "failed",
                detail:
                  outcome.status === "rate_limited"
                    ? `The email service asked us to wait ${outcome.retryAfterSeconds} seconds. Try again then.`
                    : outcome.status === "unconfigured"
                      ? "Email sending isn't set up."
                      : "The email service refused it.",
              };
        });
      }
    }
    for (let i = 0; i < jobs.length; i += PARALLEL) {
      results.push(...(await Promise.all(jobs.slice(i, i + PARALLEL).map((job) => job()))));
    }
    revalidatePath(`/app/${workspaceId}`, "layout");
  }

  const sent = results.filter((r) => r.status === "sent").length;
  const failed = results.filter((r) => r.status === "failed").length;
  const word = (n: number) => `${n} ${n === 1 ? "email" : "emails"}`;
  return {
    status: "ok",
    captureOnly: provider.captureOnly,
    results,
    message:
      sent === 0
        ? failed > 0
          ? `None of the emails went out. ${word(failed)} failed; you can try again.`
          : "Nothing was sent."
        : provider.captureOnly
          ? `${word(sent)} captured by the local test sink. ${sent === 1 ? "It was" : "They were"} not delivered to anyone.`
          : `${word(sent)} handed to the email service. That doesn't mean ${sent === 1 ? "it was" : "they were"} delivered or read.`,
  };
}

function notSent(unit: SendUnit, detail: string): SendResult[] {
  return unit.recipients.map((r) => ({
    label: unit.label,
    name: r.name,
    email: r.email,
    status: "not_sent",
    detail,
  }));
}

function friendlySendError(error: { code?: string }): string {
  switch (error.code) {
    case "42501":
      return "Only the owner or partner can send invitations. Nothing was sent.";
    case "28000":
      return "Please sign in again to continue.";
    case "23505":
      return "This approval was already used for a different list. Reload the page and review again.";
    case "22023":
      return "Something in the list wasn't right. Nothing was sent. Reload and review again.";
    default:
      return "We couldn't send these. Nothing was sent. Try again.";
  }
}
