import { NextResponse, type NextRequest } from "next/server";
import { parsePublicEnv } from "@/lib/env";
import { getSessionUser } from "@/server/auth/session";
import { receiveShare } from "@/server/share/receive";
import { createAdminClient } from "@/server/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * The installed app's share target (ADR-082, INTAKE-9): Android posts what was shared here.
 * Checks, in order, the origin, sign-in and size, holds what the readers accept for one hour for
 * this person, then asks which wedding it is for.
 */
export async function POST(request: NextRequest) {
  const appOrigin = parsePublicEnv(process.env).appUrl.origin;
  const result = await receiveShare(request, {
    appOrigins: [appOrigin, request.nextUrl.origin],
    userId: async () => (await getSessionUser())?.id ?? null,
    admin: createAdminClient(),
  });
  if (result.status === 403) {
    return new NextResponse(result.text, {
      status: 403,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return new NextResponse(null, {
    status: 303,
    headers: { location: result.location, "cache-control": "no-store" },
  });
}

/** Opened by hand: there is nothing to show here, so go to the app. */
export function GET(request: NextRequest) {
  return NextResponse.redirect(new URL("/app", request.url), 303);
}
