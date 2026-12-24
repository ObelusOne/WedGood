"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { GUEST_THEMES, GUEST_THEME_LABELS } from "@/domain/display/theme";
import { parseGuestTitle } from "@/domain/events/guest-event";
import {
  isPhotoRights,
  parseAlt,
  PHOTO_SLOTS,
  PHOTO_SLOT_LABELS,
  readDraftPhotos,
} from "@/domain/website/photo";
import { LIMITS, parseSiteForm, validateSlug } from "@/domain/website/site";
import { createRateLimiter } from "@/server/links/rate-limit";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { createUserClient } from "@/server/supabase/server";
import { friendlyWebsiteError } from "./errors";
import { processSitePhoto } from "./photo-process";
import {
  copyPhotosToPublished,
  removeDraftPhoto,
  sitePhotoStorageAvailable,
  storeDraftPhoto,
  sweepPublishedPhotos,
} from "./photo-storage";

export type WebsiteActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | {
      status: "error";
      message: string;
      fieldErrors: Record<string, string>;
      values: Record<string, string>;
    };

const uuid = z.uuid();
const version = z.coerce.number().int().min(0);

function fail(
  message: string,
  fieldErrors: Record<string, string> = {},
  values: Record<string, string> = {},
): WebsiteActionState {
  return { status: "error", message, fieldErrors, values };
}

/**
 * The draft names events, which need guest access to read, so editing it takes both areas; saving
 * from a view that cannot list events would drop the events already chosen. Publishing is not a
 * grantable area (site.publish).
 */
async function authorize(
  workspaceId: string,
  publishing = false,
): Promise<WebsiteActionState | null> {
  try {
    await requireCapability(workspaceId, "plan.edit");
    await requireCapability(workspaceId, "guests.manage");
    if (publishing) await requireCapability(workspaceId, "site.publish");
    return null;
  } catch (e) {
    if (e instanceof ForbiddenError) return fail(friendlyWebsiteError({ code: "42501" }));
    throw e;
  }
}

const refresh = (workspaceId: string) => revalidatePath(`/app/${workspaceId}/website`, "layout");
const RELOAD = "Reload the page and try again.";

/** Echoes every submitted text field so a failed save never loses what was typed. */
function readValues(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of form.entries()) {
    if (typeof value === "string" && name.length <= 80 && !name.startsWith("$")) out[name] = value;
  }
  return out;
}

export async function saveSite(_: WebsiteActionState, form: FormData): Promise<WebsiteActionState> {
  const values = readValues(form);
  const ids = z
    .object({ workspaceId: uuid, version })
    .safeParse({ workspaceId: form.get("workspaceId"), version: form.get("version") });
  if (!ids.success) return fail(RELOAD, {}, values);
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;

  const supabase = await createUserClient();
  // Only this workspace's own events can be shown; RLS limits the read to owners and partners.
  const events = await supabase
    .from("events")
    .select("id")
    .eq("wedding_id", ids.data.workspaceId)
    .order("created_at")
    .limit(LIMITS.eventCount);
  if (events.error) return fail(friendlyWebsiteError(events.error), {}, values);

  const parsed = parseSiteForm(
    values,
    events.data.map((e) => e.id),
  );
  if (!parsed.ok) return fail("Please check the highlighted details.", parsed.errors, values);

  const { error } = await supabase.rpc("save_site_draft", {
    p_wedding: ids.data.workspaceId,
    p_expected_version: ids.data.version,
    p_draft: parsed.draft,
  });
  if (error) return fail(friendlyWebsiteError(error), {}, values);
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Draft saved. Nothing is public until you publish." };
}

export async function publishSite(
  _: WebsiteActionState,
  form: FormData,
): Promise<WebsiteActionState> {
  const values = readValues(form);
  const ids = z
    .object({ workspaceId: uuid, version })
    .safeParse({ workspaceId: form.get("workspaceId"), version: form.get("version") });
  if (!ids.success) return fail(RELOAD, {}, values);
  const denied = await authorize(ids.data.workspaceId, true);
  if (denied) return denied;
  // The page asks for two confirmations, audience then content; the server needs both.
  const missing: Record<string, string> = {};
  if (form.get("confirmAudience") !== "yes") {
    missing.confirmAudience = "Please confirm you've checked who can see each part.";
  }
  if (form.get("confirm") !== "yes") {
    missing.confirm = "Please confirm that you want this page to be public.";
  }
  if (Object.keys(missing).length > 0) {
    return fail("Please confirm both reviews before publishing.", missing, values);
  }
  const slug = validateSlug(String(form.get("slug") ?? ""));
  if (!slug.ok) return fail("Please check the web address.", { slug: slug.error }, values);

  const supabase = await createUserClient();
  // Photos go to the published area first; the database refuses to publish until all three sizes are
  // there, and serves them only once the snapshot names them (ADR-060).
  const draftPhotos = await supabase
    .from("wedding_sites")
    .select("photos")
    .eq("wedding_id", ids.data.workspaceId)
    .maybeSingle();
  if (draftPhotos.error) return fail(friendlyWebsiteError(draftPhotos.error), {}, values);
  const photoIds = Object.values(readDraftPhotos(draftPhotos.data?.photos)).map((p) => p.id);
  if (photoIds.length > 0) {
    const copied = await copyPhotosToPublished(ids.data.workspaceId, photoIds);
    if (copied) return fail(copied, {}, values);
  }
  const { error } = await supabase.rpc("publish_site", {
    p_wedding: ids.data.workspaceId,
    p_expected_version: ids.data.version,
    p_slug: slug.slug,
  });
  if (error) {
    const message = friendlyWebsiteError(error);
    return error.code === "23505"
      ? fail(message, { slug: "That address is taken." }, values)
      : fail(message, {}, values);
  }
  // A replaced or removed photo's published copy is no longer named by the page: delete it.
  await sweepPublishedPhotos(ids.data.workspaceId, photoIds);
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Published. Your website is now public." };
}

export async function unpublishSite(
  _: WebsiteActionState,
  form: FormData,
): Promise<WebsiteActionState> {
  const ids = z
    .object({ workspaceId: uuid, version })
    .safeParse({ workspaceId: form.get("workspaceId"), version: form.get("version") });
  if (!ids.success) return fail(RELOAD);
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;
  if (form.get("confirm") !== "yes") {
    return fail("Please confirm that you want to take the website down.", {
      confirm: "Please confirm that guests will no longer be able to open the website.",
    });
  }
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("unpublish_site", {
    p_wedding: ids.data.workspaceId,
    p_expected_version: ids.data.version,
  });
  if (error) return fail(friendlyWebsiteError(error));
  // The page already refuses these (the snapshot is gone); this removes the files too.
  await sweepPublishedPhotos(ids.data.workspaceId, []);
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Unpublished. The public page is gone." };
}

/**
 * The title at the top of the RSVP pages, its own field (ADR-057). Presentation only, like the theme:
 * it applies at once and has the same permission. Blank goes back to the couple's names.
 */
export async function saveGuestTitle(
  _: WebsiteActionState,
  form: FormData,
): Promise<WebsiteActionState> {
  const ids = z.object({ workspaceId: uuid }).safeParse({ workspaceId: form.get("workspaceId") });
  if (!ids.success) return fail("Reload the page and try again.");
  const raw = form.get("title");
  const title = parseGuestTitle(typeof raw === "string" ? raw : "");
  if (!title.ok) return fail(title.message);
  try {
    await requireCapability(ids.data.workspaceId, "site.publish");
  } catch (e) {
    if (e instanceof ForbiddenError) return fail(friendlyWebsiteError({ code: "42501" }));
    throw e;
  }
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("set_guest_title", {
    p_wedding: ids.data.workspaceId,
    p_title: title.value ?? "",
  });
  if (error) return fail(friendlyWebsiteError(error));
  refresh(ids.data.workspaceId);
  return {
    status: "ok",
    message: title.value
      ? `Saved. Guest pages are titled "${title.value}".`
      : "Saved. Guest pages use your names again.",
  };
}

/**
 * Light, dark or each guest's device for the website and RSVP links (ADR-041). Presentation only, so
 * it applies at once without republishing. Same permission as publishing: it changes what the public
 * sees. The database re-checks both the permission and the value.
 */
export async function saveGuestTheme(
  _: WebsiteActionState,
  form: FormData,
): Promise<WebsiteActionState> {
  const parsed = z
    .object({ workspaceId: uuid, theme: z.enum(GUEST_THEMES) })
    .safeParse({ workspaceId: form.get("workspaceId"), theme: form.get("theme") });
  if (!parsed.success) return fail("Choose how guest pages should look.");
  try {
    await requireCapability(parsed.data.workspaceId, "site.publish");
  } catch (e) {
    if (e instanceof ForbiddenError) return fail(friendlyWebsiteError({ code: "42501" }));
    throw e;
  }
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("set_guest_theme", {
    p_wedding: parsed.data.workspaceId,
    p_theme: parsed.data.theme,
  });
  if (error) return fail(friendlyWebsiteError(error));
  refresh(parsed.data.workspaceId);
  return {
    status: "ok",
    message: `Saved. Guest pages now use: ${GUEST_THEME_LABELS[parsed.data.theme]}.`,
  };
}

// ---------------------------------------------------------------- photos (RF-04B, ADR-060)
const photoLimiter = createRateLimiter(12, 10 * 60_000);
// Errors that prove nothing was committed, so the files just stored can be deleted.
const NOT_COMMITTED = ["22023", "28000", "42501", "55000"];

const photoFields = z.object({
  workspaceId: uuid,
  version,
  slot: z.enum(PHOTO_SLOTS),
});

/**
 * Adds, replaces, or changes the alt text of one of the website's photos. The upload is decoded and
 * re-encoded (metadata dropped) and only the three resulting sizes are kept, privately. Alt text
 * and a rights answer are required for a new photo; changing only the alt text needs no new file.
 */
export async function saveSitePhoto(
  _: WebsiteActionState,
  form: FormData,
): Promise<WebsiteActionState> {
  const values = readValues(form);
  const ids = photoFields.safeParse({
    workspaceId: form.get("workspaceId"),
    version: form.get("version"),
    slot: form.get("slot"),
  });
  if (!ids.success) return fail(RELOAD, {}, values);
  const { workspaceId, slot } = ids.data;
  const denied = await authorize(workspaceId);
  if (denied) return denied;
  const access = await requireCapability(workspaceId, "plan.edit");

  const alt = parseAlt(values.alt ?? "");
  if (!alt.ok) return fail("Please check the highlighted details.", { alt: alt.error }, values);
  if (!sitePhotoStorageAvailable()) {
    return fail(
      "Photo uploads aren't set up on this server yet, so nothing was saved. The owner needs to configure private storage.",
      {},
      values,
    );
  }

  const supabase = await createUserClient();
  const site = await supabase
    .from("wedding_sites")
    .select("photos")
    .eq("wedding_id", workspaceId)
    .maybeSingle();
  if (site.error) return fail(friendlyWebsiteError(site.error), {}, values);
  if (!site.data) {
    return fail("Save the draft once, then add photos.", {}, values);
  }
  const current = readDraftPhotos(site.data.photos)[slot];

  const file = form.get("photo");
  const hasFile = file instanceof File && file.size > 0;

  // Only the words changed: keep the stored photo and its rights answer.
  if (!hasFile) {
    if (!current) {
      return fail(
        "Please check the highlighted details.",
        { photo: "Choose a photo to upload." },
        values,
      );
    }
    const { error } = await supabase.rpc("set_site_photo", {
      p_wedding: workspaceId,
      p_expected_version: ids.data.version,
      p_slot: slot,
      p_photo: current.id,
      p_alt: alt.alt,
      p_rights: current.rights,
      p_width: current.width,
      p_height: current.height,
    });
    if (error) return fail(friendlyWebsiteError(error), {}, values);
    refresh(workspaceId);
    return { status: "ok", message: `${PHOTO_SLOT_LABELS[slot]} description saved.` };
  }

  const rights = values.rights ?? "";
  if (!isPhotoRights(rights)) {
    return fail(
      "Please check the highlighted details.",
      { rights: "Tell us you may use this photo." },
      values,
    );
  }
  if (!photoLimiter.take(access.user.id)) {
    return fail("Please wait a few minutes before uploading more photos.", {}, values);
  }

  const processed = await processSitePhoto(new Uint8Array(await file.arrayBuffer()), file.type);
  if (!processed.ok) {
    return fail("This photo can't be used.", { photo: processed.reason }, values);
  }
  const photoId = randomUUID();
  const stored = await storeDraftPhoto(workspaceId, photoId, processed.photo.files);
  if (stored) return fail(stored, {}, values);

  const { data: retired, error } = await supabase.rpc("set_site_photo", {
    p_wedding: workspaceId,
    p_expected_version: ids.data.version,
    p_slot: slot,
    p_photo: photoId,
    p_alt: alt.alt,
    p_rights: rights,
    p_width: processed.photo.width,
    p_height: processed.photo.height,
  });
  if (error) {
    // An interrupted response can hide a commit, so delete only when the database refused.
    if (NOT_COMMITTED.includes(error.code)) await removeDraftPhoto(workspaceId, photoId);
    return fail(friendlyWebsiteError(error), {}, values);
  }
  if (retired) await removeDraftPhoto(workspaceId, retired);
  refresh(workspaceId);
  return {
    status: "ok",
    message: `${PHOTO_SLOT_LABELS[slot]} saved. It goes public when you publish.`,
  };
}

/** Takes a photo off the draft and deletes its private copies. A live page keeps showing it until you publish again. */
export async function removeSitePhoto(
  _: WebsiteActionState,
  form: FormData,
): Promise<WebsiteActionState> {
  const ids = photoFields.safeParse({
    workspaceId: form.get("workspaceId"),
    version: form.get("version"),
    slot: form.get("slot"),
  });
  if (!ids.success) return fail(RELOAD);
  const { workspaceId, slot } = ids.data;
  const denied = await authorize(workspaceId);
  if (denied) return denied;
  const supabase = await createUserClient();
  const { data: removed, error } = await supabase.rpc("remove_site_photo", {
    p_wedding: workspaceId,
    p_expected_version: ids.data.version,
    p_slot: slot,
  });
  if (error) return fail(friendlyWebsiteError(error));
  if (removed) await removeDraftPhoto(workspaceId, removed);
  refresh(workspaceId);
  return { status: "ok", message: `${PHOTO_SLOT_LABELS[slot]} removed.` };
}
