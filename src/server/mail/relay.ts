// No `server-only` import: this module holds no secret (the caller passes it in), and the e2e
// tests and `pnpm mail:inbound` sign requests with it outside the Next.js server.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * The `relay` inbound mail format (INTAKE-8, ADR-082): the message exactly as received, with the
 * envelope and the provider's sender-authentication verdict in headers, all covered by one
 * HMAC-SHA256 signature. The signature is checked over the raw bytes before anything is parsed.
 *
 *   POST /api/inbound-mail
 *   Content-Type: message/rfc822
 *   X-Inbound-Timestamp: <unix seconds>
 *   X-Inbound-Recipient: <envelope recipient>
 *   X-Inbound-Sender: <envelope sender, may be empty>
 *   X-Inbound-Auth: spf=pass smtp.mailfrom=…; dkim=pass header.d=…; dmarc=pass header.from=…
 *   X-Inbound-Signature: v1=<hex HMAC-SHA256(secret, canonical)>
 *
 * canonical = "v1\n" + timestamp + "\n" + recipient + "\n" + sender + "\n" + auth + "\n" +
 *             hex SHA-256 of the body
 */

export const RELAY_HEADERS = {
  timestamp: "x-inbound-timestamp",
  recipient: "x-inbound-recipient",
  sender: "x-inbound-sender",
  auth: "x-inbound-auth",
  signature: "x-inbound-signature",
} as const;

/** A request older or newer than this is refused, so a captured request can't be replayed later. */
export const RELAY_TOLERANCE_SECONDS = 300;

export type RelayEnvelope = { recipient: string; sender: string; auth: string };

export type InboundMailProvider = {
  id: "relay";
  /** Checks the signature and freshness over the raw body. Nothing is parsed before it passes. */
  verify(
    headers: Headers,
    body: Uint8Array,
    nowSeconds: number,
  ): { ok: true; envelope: RelayEnvelope } | { ok: false; reason: "signature" | "stale" };
};

function canonical(timestamp: string, env: RelayEnvelope, body: Uint8Array): string {
  const digest = createHash("sha256").update(body).digest("hex");
  return ["v1", timestamp, env.recipient, env.sender, env.auth, digest].join("\n");
}

const sign = (secret: string, text: string) =>
  createHmac("sha256", secret).update(text).digest("hex");

/** The headers a relay sends: used by `pnpm mail:inbound` and the tests. */
export function relayHeaders(
  secret: string,
  env: RelayEnvelope,
  body: Uint8Array,
  nowSeconds: number,
): Record<string, string> {
  const timestamp = String(Math.floor(nowSeconds));
  return {
    "content-type": "message/rfc822",
    [RELAY_HEADERS.timestamp]: timestamp,
    [RELAY_HEADERS.recipient]: env.recipient,
    [RELAY_HEADERS.sender]: env.sender,
    [RELAY_HEADERS.auth]: env.auth,
    [RELAY_HEADERS.signature]: `v1=${sign(secret, canonical(timestamp, env, body))}`,
  };
}

const ONE_LINE = /^[^\r\n]{0,2000}$/;

export function relayProvider(secret: string): InboundMailProvider {
  return {
    id: "relay",
    verify(headers, body, nowSeconds) {
      const timestamp = headers.get(RELAY_HEADERS.timestamp) ?? "";
      const env: RelayEnvelope = {
        recipient: headers.get(RELAY_HEADERS.recipient) ?? "",
        sender: headers.get(RELAY_HEADERS.sender) ?? "",
        auth: headers.get(RELAY_HEADERS.auth) ?? "",
      };
      const given = /^v1=([0-9a-f]{64})$/.exec(headers.get(RELAY_HEADERS.signature) ?? "");
      if (
        !given ||
        !/^\d{1,12}$/.test(timestamp) ||
        ![env.recipient, env.sender, env.auth].every((v) => ONE_LINE.test(v))
      ) {
        return { ok: false, reason: "signature" };
      }
      const expected = Buffer.from(sign(secret, canonical(timestamp, env, body)), "hex");
      const actual = Buffer.from(given[1] as string, "hex");
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        return { ok: false, reason: "signature" };
      }
      if (Math.abs(nowSeconds - Number(timestamp)) > RELAY_TOLERANCE_SECONDS) {
        return { ok: false, reason: "stale" };
      }
      return { ok: true, envelope: env };
    },
  };
}
