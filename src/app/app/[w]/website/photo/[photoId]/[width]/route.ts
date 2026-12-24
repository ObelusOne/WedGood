import { NextResponse } from "next/server";
import { z } from "zod";
import { parsePhotoWidth } from "@/domain/website/photo";
import { requireWorkspace } from "@/server/auth/workspace-guard";
import { createUserClient } from "@/server/supabase/server";
import { downloadPhoto } from "@/server/website/photo-storage";

// The couple's DRAFT photo, for the editor, the draft preview and Home's hero (RF-04B, ADR-060).
// The signed-in lookup decides: every member may see the cover; the story photo is for those who
// edit the plan. Nothing here is reachable without a session.
const ids = z.object({ w: z.string(), photoId: z.uuid(), width: z.string() });
const missing = () =>
  new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } });

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ w: string; photoId: string; width: string }> },
) {
  const target = ids.safeParse(await params);
  if (!target.success) return missing();
  const width = parsePhotoWidth(target.data.width);
  if (width === null) return missing();
  const access = await requireWorkspace(target.data.w);
  const supabase = await createUserClient();
  const { data: prefix } = await supabase.rpc("site_draft_photo_prefix", {
    p_wedding: access.wedding.id,
    p_photo: target.data.photoId,
  });
  if (!prefix) return missing();
  const file = await downloadPhoto(prefix, width);
  if (!file) return missing();
  return new NextResponse(file, {
    headers: {
      "content-type": "image/webp",
      "content-disposition": "inline",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, max-age=300",
      "referrer-policy": "no-referrer",
    },
  });
}
