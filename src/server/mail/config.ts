import "server-only";
import { z } from "zod";

/**
 * Forwarding configuration (INTAKE-8, ADR-082). Off unless all three settings are present and
 * valid; an incomplete setup says what is missing without echoing any value. The only provider is
 * `relay`: a small function at the mail service (see 09-AI-AND-INTEGRATIONS.md) posts each message
 * as received, signed with the shared secret.
 */

export const INBOUND_PROVIDERS = ["off", "relay"] as const;
export type InboundProviderId = (typeof INBOUND_PROVIDERS)[number];

export type InboundMailConfig =
  | { state: "ready"; provider: "relay"; domain: string; secret: string }
  | { state: "off" }
  | { state: "incomplete"; issues: string[] };

const schema = z.object({
  INBOUND_MAIL_PROVIDER: z.enum(INBOUND_PROVIDERS).optional(),
  INBOUND_MAIL_DOMAIN: z
    .string()
    .regex(
      /^(?=.{4,200}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
      "must be a lower-case domain such as in.example.com",
    )
    .optional(),
  INBOUND_MAIL_WEBHOOK_SECRET: z.string().min(32, "must be at least 32 characters").optional(),
});

type EnvSource = Record<string, string | undefined>;

export function parseInboundMailConfig(env: EnvSource = process.env): InboundMailConfig {
  const clean = Object.fromEntries(
    Object.entries(env).filter(
      ([k, v]) => k.startsWith("INBOUND_MAIL_") && v !== undefined && v.trim() !== "",
    ),
  );
  const parsed = schema.safeParse(clean);
  if (!parsed.success) {
    return {
      state: "incomplete",
      issues: parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`),
    };
  }
  const v = parsed.data;
  if (!v.INBOUND_MAIL_PROVIDER || v.INBOUND_MAIL_PROVIDER === "off") return { state: "off" };
  const missing = [
    !v.INBOUND_MAIL_DOMAIN && "INBOUND_MAIL_DOMAIN is not set",
    !v.INBOUND_MAIL_WEBHOOK_SECRET && "INBOUND_MAIL_WEBHOOK_SECRET is not set",
  ].filter((m): m is string => typeof m === "string");
  if (missing.length > 0 || !v.INBOUND_MAIL_DOMAIN || !v.INBOUND_MAIL_WEBHOOK_SECRET) {
    return { state: "incomplete", issues: missing };
  }
  return {
    state: "ready",
    provider: "relay",
    domain: v.INBOUND_MAIL_DOMAIN,
    secret: v.INBOUND_MAIL_WEBHOOK_SECRET,
  };
}

/** What a page may say about the setup: never the secret. */
export function inboundMailServerState():
  { ok: true; domain: string } | { ok: false; message: string } {
  const config = parseInboundMailConfig();
  if (config.state === "ready") return { ok: true, domain: config.domain };
  return {
    ok: false,
    message:
      config.state === "off"
        ? "Forwarding by email isn't set up on this server yet, so there's no address to send to. Add files or paste the message instead."
        : "Forwarding by email isn't fully set up on this server, so mail can't be received yet. Add files or paste the message instead.",
  };
}
