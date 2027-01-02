// pnpm mail:inbound <file.eml> --to <address> (INTAKE-8, ADR-082): posts a saved email to the local
// app's forwarding webhook exactly as the relay would, signed with INBOUND_MAIL_WEBHOOK_SECRET.
// Only to this machine (localhost or 127.0.0.1): it is a development and test tool, never a way to
// send mail anywhere.
//
// Options: --to <forwarding address, or its local part> (required), --url <app origin>
// (default http://localhost:3000), --auth "<verdict>" (default: DMARC passes for the From domain;
// use --auth "dmarc=fail" to see a spoofed sender refused), --sender <envelope sender>.
// Reads INBOUND_MAIL_DOMAIN and INBOUND_MAIL_WEBHOOK_SECRET from the environment or .env.local.
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { parseAddressList, addressDomain } from "../src/domain/mail/message.ts";
import { rawHeader, parseMessage } from "../src/domain/mail/mime.ts";
import { parseInboundMailConfig } from "../src/server/mail/config.ts";
import { relayHeaders } from "../src/server/mail/relay.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    to: { type: "string" },
    url: { type: "string", default: "http://localhost:3000" },
    auth: { type: "string" },
    sender: { type: "string" },
  },
});

const path = positionals[0];
if (!path || !values.to) {
  console.error(
    'Usage: pnpm mail:inbound <file.eml> --to <forwarding address> [--url http://localhost:3000] [--auth "dmarc=pass header.from=example.test"] [--sender <envelope sender>]',
  );
  process.exit(2);
}

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const config = parseInboundMailConfig();
if (config.state !== "ready") {
  console.error(
    config.state === "off"
      ? "Forwarding is off: set INBOUND_MAIL_PROVIDER=relay, INBOUND_MAIL_DOMAIN and INBOUND_MAIL_WEBHOOK_SECRET."
      : `Forwarding isn't fully set up:\n- ${config.issues.join("\n- ")}`,
  );
  process.exit(2);
}

const origin = new URL(values.url);
if (!["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) {
  console.error("mail:inbound only posts to this machine (localhost or 127.0.0.1).");
  process.exit(2);
}

const body = new Uint8Array(readFileSync(path));
const parsed = parseMessage(body);
const from = parsed.ok ? parseAddressList(rawHeader(parsed.message.headers, "from") ?? "") : null;
const fromAddress = from?.length === 1 ? from[0]?.address : undefined;
const recipient = values.to.includes("@") ? values.to : `${values.to}@${config.domain}`;
const auth =
  values.auth ??
  (fromAddress ? `dmarc=pass header.from=${addressDomain(fromAddress)}` : "dmarc=none");

const response = await fetch(new URL("/api/inbound-mail", origin), {
  method: "POST",
  headers: relayHeaders(
    config.secret,
    { recipient, sender: values.sender ?? fromAddress ?? "", auth },
    body,
    Date.now() / 1000,
  ),
  body,
});
const text = await response.text();
console.log(`${response.status} ${text}`);
process.exit(response.ok ? 0 : 1);
