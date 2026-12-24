import "server-only";
import {
  readDraftPhotos,
  toPublicPhoto,
  type DraftPhotos,
  type PublicPhoto,
} from "@/domain/website/photo";
import { readDraft, type SiteDraft } from "@/domain/website/site";
import { createUserClient } from "@/server/supabase/server";

export type SiteRecord = {
  id: string;
  version: number;
  draft: SiteDraft;
  /** The cover and story photos beside the draft (RF-04B). */
  photos: DraftPhotos;
  slug: string | null;
  published: boolean;
  publishedAt: string | null;
  draftRev: number;
  publishedDraftRev: number | null;
};

/** RLS limits the row to owners and partners. A wedding with no site yet returns null. */
export async function loadSite(workspaceId: string): Promise<SiteRecord | null> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("wedding_sites")
    .select("id, version, draft, photos, slug, published_at, draft_rev, published_draft_rev")
    .eq("wedding_id", workspaceId)
    .maybeSingle();
  if (error) throw new Error("Could not load the guest website");
  if (!data) return null;
  return {
    id: data.id,
    version: data.version,
    draft: readDraft(data.draft),
    photos: readDraftPhotos(data.photos),
    slug: data.slug,
    published: data.published_at !== null,
    publishedAt: data.published_at,
    draftRev: data.draft_rev,
    publishedDraftRev: data.published_draft_rev,
  };
}

/**
 * The published cover photo for Home's hero (RF-05B), with the site's address, or null. Home waits
 * for publishing: the database returns nothing while the site is unpublished, and answers any
 * member only because the photo is already public. Never the rights answer.
 */
export async function loadHomeCover(
  workspaceId: string,
): Promise<{ slug: string; photo: PublicPhoto } | null> {
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("site_cover_photo", { p_wedding: workspaceId });
  if (error || data === null || typeof data !== "object" || Array.isArray(data)) return null;
  const { slug, ...cover } = data as { slug?: unknown } & Record<string, unknown>;
  const photo = readDraftPhotos({ cover: { ...cover, rights: "own" } }).cover;
  return typeof slug === "string" && photo ? { slug, photo: toPublicPhoto(photo) } : null;
}
