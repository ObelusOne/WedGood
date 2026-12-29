"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { bulkLinksCsv, type BulkLinkResult, type BulkLinksState } from "@/domain/events/bulk-links";
import { SHARE_LIMIT, shareKey } from "@/domain/events/share-by-hand";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { generateInviteToken } from "@/server/members/invite-token";
import { createUserClient } from "@/server/supabase/server";
import { friendlyEventError } from "./errors";
import { eventLinkUrl, linkAddressConfigured, partyLinkUrl } from "./link-urls";
import { loadShareList } from "./share-read";

const ids = z.object({
  workspaceId: z.uuid(),
  key: z.string().min(8).max(128),
});
const shareKeyPattern = /^(event|party):[0-9a-f-]{36}$/;

/**
 * Makes the links for the prepared invitations the couple ticked (ADR-078, INV-4) and marks each
 * one Shared by hand. The tokens are made here and only their digests go to the database; the
 * links come back once, with the spreadsheet built from them, and are never stored or logged. The
 * database refuses the whole call if any ticked invitation changed since the page was read.
 */
export async function shareInvitationsByHand(
  _: BulkLinksState,
  form: FormData,
): Promise<BulkLinksState> {
  const input = ids.safeParse({
    workspaceId: form.get("workspaceId"),
    key: form.get("idempotencyKey"),
  });
  if (!input.success) return fail("Reload the page and try again.");
  const keys = [...new Set(form.getAll("share").map(String))].filter((k) =>
    shareKeyPattern.test(k),
  );
  if (keys.length === 0) return fail("Tick at least one invitation.");
  if (keys.length > SHARE_LIMIT) {
    return fail(
      `Tick ${SHARE_LIMIT} at most at a time. Make those links, then come back for the rest.`,
    );
  }
  const { workspaceId } = input.data;
  try {
    await requireCapability(workspaceId, "guests.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return fail(friendlyEventError({ code: "42501" }));
    throw e;
  }
  if (!linkAddressConfigured()) {
    return fail(
      "Links can't be made because the app's web address isn't set up. Nothing was made.",
    );
  }

  // Who is on each ticked invitation, read now; the database re-checks every version under its lock.
  const list = await loadShareList(workspaceId);
  if (!list) return fail("We couldn't read your invitations. Nothing was made. Try again.");
  const byKey = new Map(list.units.map((u) => [shareKey(u), u]));
  const chosen = keys.map((k) => byKey.get(k));
  if (chosen.some((u) => u === undefined)) {
    return fail(CHANGED);
  }
  const units = chosen.filter((u) => u !== undefined);
  const tokens = units.map(() => generateInviteToken());

  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("share_invitations_by_hand", {
    p_wedding: workspaceId,
    p_items: units.map((u, i) => ({
      kind: u.kind,
      id: u.id,
      version: u.version,
      hash: tokens[i]!.hash,
    })),
    p_idempotency_key: input.data.key,
  });
  if (error) return fail(friendlyShareError(error));
  revalidatePath(`/app/${workspaceId}`, "layout");

  const replayed = z.object({ replayed: z.boolean() }).safeParse(data);
  if (!replayed.success || replayed.data.replayed) {
    return {
      status: "ok",
      message:
        "These links were already made. For privacy they can't be shown again: make a new link for an invitation in Invitations & replies if you need it.",
      links: [],
      csv: null,
      leftOut: list.units.length - units.length,
    };
  }
  const links: BulkLinkResult[] = units.map((u, i) => ({
    label: u.label,
    household: u.household,
    guests: u.guests,
    events: u.events,
    url: u.kind === "party" ? partyLinkUrl(tokens[i]!.raw) : eventLinkUrl(tokens[i]!.raw),
  }));
  return {
    status: "ok",
    message: `Made ${links.length} ${links.length === 1 ? "link" : "links"}, marked Shared by you.`,
    links,
    csv: bulkLinksCsv(links),
    leftOut: list.units.length - units.length,
  };
}

const CHANGED =
  "Some of these invitations changed since you opened this page. Nothing was made. Reload and try again.";

function friendlyShareError(error: { code?: string }): string {
  switch (error.code) {
    case "40001":
      return CHANGED;
    case "23505":
      return "This request was already used with different invitations. Reload the page and try again.";
    case "22023":
      return "Check the ticked invitations, then try again. Nothing was made.";
    default:
      return friendlyEventError(error);
  }
}

function fail(message: string): BulkLinksState {
  return { status: "error", message, fieldErrors: {} };
}
