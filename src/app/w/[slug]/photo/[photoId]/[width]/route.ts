import { NextResponse } from "next/server";
import { z } from "zod";
import { parsePhotoWidth } from "@/domain/website/photo";
import { validateSlug } from "@/domain/website/site";
import { downloadPhoto } from "@/server/website/photo-storage";
import { createAdminClient } from "@/server/supabase/admin";

// A published website's photo (RF-04B, ADR-060). Served only while the live snapshot names it:
// `public_site_photo` answers from the published document, so Unpublish ends access at once and a
// draft, replaced or other wedding's photo is a plain 404 that says nothing about why.
const ids = z.object({ slug: z.string(), photoId: z.uuid(), width: z.string() });
const missing = () =>
  new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } });

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string; photoId: string; width: string }> },
) {
  const target = ids.safeParse(await params);
  if (!target.success) return missing();
  const slug = validateSlug(target.data.slug);
  const width = parsePhotoWidth(target.data.width);
  const admin = createAdminClient();
  if (!slug.ok || width === null || !admin) return missing();
  const { data: prefix, error } = await admin.rpc("public_site_photo", {
    p_slug: slug.slug,
    p_photo: target.data.photoId,
  });
  if (error || !prefix) return missing();
  const file = await downloadPhoto(prefix, width);
  if (!file) return missing();
  return new NextResponse(file, {
    headers: {
      "content-type": "image/webp",
      "content-disposition": "inline",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      // Short, so a taken-down photo does not linger in caches. A new photo has a new address.
      "cache-control": "public, max-age=120",
    },
  });
}
