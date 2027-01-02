import { NextResponse } from "next/server";
import sharp from "sharp";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { unscannedDownloadsAllowed } from "@/server/supabase/admin";
import { createUserClient } from "@/server/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_PIXELS = 40_000_000;
const WIDTH = 1600;

const plain = (status: number, body: string) =>
  new NextResponse(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });

/**
 * A To check photo for the review screen (INTAKE-3), drawn again on the server: rotated upright,
 * at most 1600 pixels wide, WebP, with no EXIF, location or embedded thumbnail. Same access and
 * scan rule as downloading the original (ADR-020); the storage policy re-checks it, because the
 * bytes are read with the member's own session.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ w: string; itemId: string }> },
) {
  const { w, itemId } = await params;
  const access = await requireWorkspace(w);
  if (!UUID.test(itemId) || !hasCapability(access, "budget.manage")) return plain(404, "Not found");
  const wid = access.wedding.id;

  const supabase = await createUserClient();
  const { data: item } = await supabase
    .from("intake_items")
    .select("document_id")
    .eq("id", itemId)
    .eq("wedding_id", wid)
    .maybeSingle();
  if (!item) return plain(404, "Not found");
  const { data: doc } = await supabase
    .from("documents")
    .select("mime, storage_key, scan_status, archived_at")
    .eq("id", item.document_id)
    .eq("wedding_id", wid)
    .maybeSingle();
  if (
    !doc ||
    doc.archived_at !== null ||
    !IMAGE_MIMES.has(doc.mime) ||
    !["unscanned", "clean"].includes(doc.scan_status)
  ) {
    return plain(404, "Not found");
  }
  if (doc.scan_status === "unscanned" && !unscannedDownloadsAllowed()) {
    return plain(
      403,
      "Photos open once a malware scanner is configured for this workspace's server.",
    );
  }
  const file = await supabase.storage.from("wedding-documents").download(doc.storage_key);
  if (file.error || !file.data) return plain(404, "Not found");
  try {
    const out = await sharp(new Uint8Array(await file.data.arrayBuffer()), {
      limitInputPixels: MAX_PIXELS,
      failOn: "error",
      animated: false,
    })
      .rotate()
      .resize({ width: WIDTH, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    return new NextResponse(new Uint8Array(out), {
      status: 200,
      headers: {
        "content-type": "image/webp",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-disposition": "inline",
      },
    });
  } catch {
    return plain(422, "This photo couldn't be shown. Open the original instead.");
  }
}
