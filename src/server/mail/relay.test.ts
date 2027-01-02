import { describe, expect, it } from "vitest";
import { parseInboundMailConfig } from "./config";
import { messageKey } from "./receive";
import { RELAY_TOLERANCE_SECONDS, relayHeaders, relayProvider } from "./relay";

const SECRET = "unit-test-only-signing-value-0123456789";
const env = {
  recipient: "w0123456789abcdef0123456789abcdef@in.example.test",
  sender: "alex@example.test",
  auth: "dmarc=pass header.from=example.test",
};
const body = new TextEncoder().encode("From: alex@example.test\r\n\r\nHello");
const NOW = 1_800_000_000;

describe("relayProvider", () => {
  const provider = relayProvider(SECRET);
  const signed = (over: Record<string, string> = {}) =>
    new Headers({ ...relayHeaders(SECRET, env, body, NOW), ...over });

  it("accepts a fresh request signed with the secret", () => {
    expect(provider.verify(signed(), body, NOW)).toEqual({ ok: true, envelope: env });
  });

  it("refuses a changed body, recipient, sender or verdict", () => {
    const other = new TextEncoder().encode("From: alex@example.test\r\n\r\nHellO");
    expect(provider.verify(signed(), other, NOW)).toEqual({ ok: false, reason: "signature" });
    for (const [name, value] of [
      ["x-inbound-recipient", "w11111111111111111111111111111111@in.example.test"],
      ["x-inbound-sender", "mallory@example.test"],
      ["x-inbound-auth", "dmarc=pass header.from=attacker.test"],
    ] as const) {
      expect(provider.verify(signed({ [name]: value }), body, NOW)).toEqual({
        ok: false,
        reason: "signature",
      });
    }
  });

  it("refuses another secret, a missing or malformed signature", () => {
    const wrong = new Headers(relayHeaders(`${SECRET}x`, env, body, NOW));
    expect(provider.verify(wrong, body, NOW).ok).toBe(false);
    const headers = signed();
    headers.delete("x-inbound-signature");
    expect(provider.verify(headers, body, NOW).ok).toBe(false);
    expect(provider.verify(signed({ "x-inbound-signature": "v1=zz" }), body, NOW).ok).toBe(false);
    expect(provider.verify(signed({ "x-inbound-timestamp": "soon" }), body, NOW).ok).toBe(false);
  });

  it("refuses a request outside the time window, either way", () => {
    expect(provider.verify(signed(), body, NOW + RELAY_TOLERANCE_SECONDS + 1)).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(provider.verify(signed(), body, NOW - RELAY_TOLERANCE_SECONDS - 1).ok).toBe(false);
    expect(provider.verify(signed(), body, NOW + RELAY_TOLERANCE_SECONDS).ok).toBe(true);
  });
});

describe("parseInboundMailConfig", () => {
  it("is off unless set, and ready only with all three settings", () => {
    expect(parseInboundMailConfig({})).toEqual({ state: "off" });
    expect(parseInboundMailConfig({ INBOUND_MAIL_PROVIDER: "off" })).toEqual({ state: "off" });
    expect(
      parseInboundMailConfig({
        INBOUND_MAIL_PROVIDER: "relay",
        INBOUND_MAIL_DOMAIN: "in.example.test",
        INBOUND_MAIL_WEBHOOK_SECRET: SECRET,
      }),
    ).toEqual({ state: "ready", provider: "relay", domain: "in.example.test", secret: SECRET });
  });

  it("names what is missing or wrong without repeating a value", () => {
    const missing = parseInboundMailConfig({ INBOUND_MAIL_PROVIDER: "relay" });
    expect(missing).toEqual({
      state: "incomplete",
      issues: ["INBOUND_MAIL_DOMAIN is not set", "INBOUND_MAIL_WEBHOOK_SECRET is not set"],
    });
    const short = parseInboundMailConfig({
      INBOUND_MAIL_PROVIDER: "relay",
      INBOUND_MAIL_DOMAIN: "In.Example.test",
      INBOUND_MAIL_WEBHOOK_SECRET: "tooshort-value",
    });
    expect(short.state).toBe("incomplete");
    expect(JSON.stringify(short)).not.toContain("tooshort-value");
  });
});

describe("messageKey", () => {
  it("hashes the Message-ID, else the bytes", () => {
    expect(messageKey("<a@b>", body)).toBe(messageKey("a@b", new Uint8Array()));
    expect(messageKey(null, body)).toMatch(/^[0-9a-f]{64}$/);
    expect(messageKey(null, body)).not.toBe(messageKey("<a@b>", body));
    expect(messageKey("  ", body)).toBe(messageKey(null, body));
  });
});
