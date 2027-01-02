import { parseInboundMailConfig } from "@/server/mail/config";
import { receiveInboundMail } from "@/server/mail/receive";
import { startReadings } from "@/server/intake/reading";
import { createAdminClient } from "@/server/supabase/admin";

/**
 * Forwarded mail arrives here from the relay (INTAKE-8, ADR-082). No session: the request is
 * trusted only after its signature checks out, and the member is found from the message's
 * authenticated sender. Answers: 200 kept (or already kept), 4xx refused for good, 503 try again.
 * The body names only the outcome and a reason code, never what the message held.
 */
export async function POST(request: Request): Promise<Response> {
  const { status, body } = await receiveInboundMail(request, {
    config: parseInboundMailConfig(),
    admin: createAdminClient(),
    nowSeconds: () => Date.now() / 1000,
    onItems: async (weddingId, actorId, itemIds) => {
      // Reads them only when the owner has turned reading on; the items are kept either way.
      await startReadings(weddingId, actorId, itemIds);
    },
  });
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
