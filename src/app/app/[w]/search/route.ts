import { NextResponse } from "next/server";
import { normalizeSearchQuery, searchableKinds } from "@/domain/search";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { searchWorkspace } from "@/server/search/read";
import { searchLimiter } from "@/server/search/rate-limit";
import { createUserClient } from "@/server/supabase/server";

const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };

/**
 * Search everything (RF-06D): `GET /app/<workspace>/search?q=<text>`. Names and titles only, read
 * through the member's own database session so row-level security applies, filtered again here by
 * what this member may open. Rate limited per member; never cached.
 */
export async function GET(request: Request, { params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const query = normalizeSearchQuery(new URL(request.url).searchParams.get("q") ?? "");
  const guests = hasCapability(access, "guests.manage");
  const kinds = searchableKinds({ guests });
  if (!query) return NextResponse.json({ query: "", results: [], kinds }, { headers });

  if (!searchLimiter.take(access.user.id)) {
    const wait = Math.max(1, Math.ceil(searchLimiter.waitMs(access.user.id) / 1000));
    return NextResponse.json(
      { error: "wait", retryAfterSeconds: wait },
      { status: 429, headers: { ...headers, "retry-after": String(wait) } },
    );
  }

  try {
    const found = await searchWorkspace(await createUserClient(), query, {
      workspaceId: access.wedding.id,
      guests,
    });
    // The last filter: only kinds this member may search, whatever the lookups returned.
    const results = found.filter((r) => kinds.includes(r.kind));
    return NextResponse.json({ query, results, kinds }, { headers });
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 500, headers });
  }
}
