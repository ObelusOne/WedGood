"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { pickFollowLinks, sameSite, visibleText } from "@/domain/links/crawl";
import { parseLookupUrl } from "@/domain/links/url";
import { findInclusions, looksLikeOwnSite } from "@/domain/inclusions/website";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { loadCandidate } from "@/server/candidates/queries";
import { fetchPublicPage, fetchPublicPages } from "@/server/links/fetch-page";
import { lookupLimiter } from "@/server/links/rate-limit";
import { createUserClient } from "@/server/supabase/server";
import type { InclusionActionState } from "./actions";

const EXTRA_PAGES_MS = 6_000;
const COULD_NOT_READ =
  "We couldn't read their website. You can still mark what they include yourself.";

/**
 * Reads what a record's own website says it includes (VEN-2 part 3). Member-initiated, rate limited
 * like any website lookup, public addresses only, and the page and up to five pages it links to are
 * matched against fixed phrases: nothing on the page is followed as an instruction. Findings are saved
 * unconfirmed, only for needs not set yet, with the words they came from.
 */
export async function readInclusionsFromWebsite(
  _: InclusionActionState,
  form: FormData,
): Promise<InclusionActionState> {
  const fail = (message: string): InclusionActionState => ({
    status: "error",
    message,
    fieldErrors: {},
  });
  const parsed = z
    .object({ workspaceId: z.uuid(), candidateId: z.uuid() })
    .safeParse({ workspaceId: form.get("workspaceId"), candidateId: form.get("candidateId") });
  if (!parsed.success) return fail("Reload the page and try again.");
  const { workspaceId, candidateId } = parsed.data;

  let access;
  try {
    access = await requireCapability(workspaceId, "vendors.manage");
  } catch (e) {
    if (e instanceof ForbiddenError)
      return fail("You don't have permission to change this. Ask the workspace owner.");
    throw e;
  }
  const record = await loadCandidate(workspaceId, candidateId);
  if (!record) return fail("Reload the page and try again.");
  const website = record.contactWebsite ?? record.sourceUrl;
  if (!website) return fail("Add their website on Details first.");
  const target = parseLookupUrl(website);
  if (!target.ok) return fail(COULD_NOT_READ);
  if (!lookupLimiter.take(access.user.id))
    return fail("That's a lot of lookups. Please wait a minute and try again.");

  const page = await fetchPublicPage(target.url);
  if (!page.ok) {
    // Fixed categories only: never the URL, the user or raw errors.
    console.warn("[website-inclusions] page failed", { reason: page.reason });
    return fail(COULD_NOT_READ);
  }
  // On their own site, a few more pages (pricing, FAQ) are worth reading. On a listing site the
  // other pages are about other businesses, so only the page about them is read (2026-12-18).
  const ownSite = looksLikeOwnSite(page.finalUrl.hostname, record.name);
  const extra = ownSite
    ? await fetchPublicPages(pickFollowLinks(page.html, page.finalUrl), Date.now() + EXTRA_PAGES_MS)
    : [];
  const texts = [visibleText(page.html)];
  for (const e of extra) {
    if (sameSite(e.finalUrl, page.finalUrl)) texts.push(visibleText(e.html));
  }
  const found = findInclusions(texts.join("\n"), { name: record.name });
  if (found.length === 0) {
    return {
      status: "ok",
      message: "Their website doesn't say what's included in a way we can read. Nothing changed.",
    };
  }

  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("add_website_inclusions", {
    p_wedding: workspaceId,
    p_candidate: candidateId,
    p_found: found.map((f) => ({ need: f.need, status: f.status, evidence: f.evidence })),
  });
  if (error) return fail("We couldn't save what we read. Try again.");
  revalidatePath(`/app/${workspaceId}`, "layout");
  const added = typeof data === "number" ? data : 0;
  return {
    status: "ok",
    message:
      added === 0
        ? "Their website only mentions needs you've already set. Nothing changed."
        : `Added ${added} ${added === 1 ? "need" : "needs"} from their website. Check ${added === 1 ? "it" : "each"} below.`,
  };
}
