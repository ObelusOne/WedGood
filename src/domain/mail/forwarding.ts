/**
 * Forwarding to a wedding address (INTAKE-8, ADR-082): the address format, the limits, which saved
 * venue or vendor a forwarded message belongs to, and what To check says about files that weren't
 * kept. Pure.
 */
import { MAX_INTAKE_FILES } from "@/domain/intake/paste";
import { addressDomain } from "./message";

/** The raw message, as received: generous for a 10 MB attachment sent as base64. */
export const MAX_INBOUND_BYTES = 15 * 1024 * 1024;
/** Attachments kept from one message; the rest are listed as not kept. */
export const MAX_INBOUND_ATTACHMENTS = MAX_INTAKE_FILES;
/** Messages accepted per wedding per UTC day (the database enforces it too). */
export const MAX_INBOUND_PER_DAY = 50;

const LOCAL_PART = /^w[0-9a-f]{32}$/;

export function isForwardingLocalPart(value: string): boolean {
  return LOCAL_PART.test(value);
}

export function forwardingAddress(localPart: string, domain: string): string {
  return `${localPart}@${domain}`;
}

/**
 * The forwarding address's local part from the envelope recipient, when it is at our domain and
 * has the address's shape; null otherwise.
 */
export function recipientLocalPart(recipient: string, domain: string): string | null {
  const value = recipient.trim().replace(/^<|>$/g, "").toLowerCase();
  const at = value.lastIndexOf("@");
  if (at <= 0 || value.slice(at + 1) !== domain.toLowerCase()) return null;
  const local = value.slice(0, at);
  return LOCAL_PART.test(local) ? local : null;
}

// ---------------------------------------------------------------- matching a record
/**
 * Webmail providers: their domain says nothing about which business sent a message, so only the
 * exact address can match.
 */
const SHARED_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "hotmail.co.uk",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.uk",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "gmx.net",
  "gmx.de",
  "web.de",
  "mail.com",
  "zoho.com",
  "fastmail.com",
  "hey.com",
  "comcast.net",
  "verizon.net",
  "att.net",
]);

/**
 * Sites that host many businesses' pages or send mail for them: a website or sender there
 * doesn't identify one venue or vendor.
 */
const SHARED_SITE_DOMAINS = [
  "facebook.com",
  "instagram.com",
  "linktr.ee",
  "wixsite.com",
  "squarespace.com",
  "weebly.com",
  "wordpress.com",
  "godaddysites.com",
  "business.site",
  "theknot.com",
  "weddingwire.com",
  "zola.com",
  "hitched.co.uk",
  "bridebook.com",
  "google.com",
  "goo.gl",
  "yelp.com",
  "tripadvisor.com",
  "honeybook.com",
  "dubsado.com",
  "docusign.net",
  "docusign.com",
  "calendly.com",
  "mailchimp.com",
  "mcsv.net",
  "sendgrid.net",
];

const isShared = (domain: string) =>
  SHARED_MAIL_DOMAINS.has(domain) ||
  SHARED_SITE_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));

/** The host of a website value, lower case and without "www."; null when it isn't a web address. */
export function websiteDomain(value: string): string | null {
  const trimmed = value.trim();
  // Another scheme (mailto:, tel:) or an address is not a website.
  if (trimmed === "" || /^[a-z][a-z0-9+.-]*:(?!\/\/|\d)/i.test(trimmed)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username) return null;
    const host = url.hostname
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

export type MatchableRecord = {
  id: string;
  emails: readonly (string | null)[];
  websites: readonly (string | null)[];
};

const sameOrInside = (domain: string, site: string) =>
  domain === site || domain.endsWith(`.${site}`);

/**
 * The one saved venue or vendor a forwarded message came from: an exact address match first, else
 * a business domain matching one record's email or website domain. Two or more matches, a
 * webmail or shared-site domain, or no sender: null, so the couple decides.
 */
export function matchRecord(
  sender: string | null,
  records: readonly MatchableRecord[],
): string | null {
  if (!sender) return null;
  const address = sender.toLowerCase();
  const byAddress = records.filter((r) =>
    r.emails.some((e) => e !== null && e.trim().toLowerCase() === address),
  );
  if (byAddress.length === 1) return byAddress[0]?.id ?? null;
  if (byAddress.length > 1) return null;

  const domain = addressDomain(address);
  if (isShared(domain)) return null;
  const byDomain = records.filter((r) => {
    const domains = [
      ...r.emails.flatMap((e) => (e && e.includes("@") ? [addressDomain(e.trim())] : [])),
      ...r.websites.flatMap((w) => {
        const host = w ? websiteDomain(w) : null;
        return host ? [host] : [];
      }),
    ].filter((d) => !isShared(d));
    return domains.some((d) => sameOrInside(domain, d));
  });
  return byDomain.length === 1 ? (byDomain[0]?.id ?? null) : null;
}

// ---------------------------------------------------------------- files not kept
export const SKIP_REASONS = ["type", "unreadable", "too_large", "too_many", "empty"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];
export type SkippedFile = { name: string; reason: SkipReason };

export function isSkipReason(value: unknown): value is SkipReason {
  return typeof value === "string" && (SKIP_REASONS as readonly string[]).includes(value);
}

/** The name the message text is listed under when it was cut short. */
export const MESSAGE_TEXT_NAME = "Message text";

export function skippedSentence(file: SkippedFile): string {
  if (file.name === MESSAGE_TEXT_NAME && file.reason === "too_large") {
    return "The message text was long, so only its first 50,000 characters were kept.";
  }
  const why: Record<SkipReason, string> = {
    type: "this kind of file can't be added",
    unreadable: "it couldn't be read",
    too_large: "it's larger than 10 MB",
    too_many: `only the first ${MAX_INBOUND_ATTACHMENTS} files are kept`,
    empty: "it's empty",
  };
  return `${file.name} wasn't kept: ${why[file.reason]}.`;
}

/** Sorts a reader's refusal into a reason code, so only the code and the file's name are stored. */
export function skipReasonFor(readerReason: string): SkipReason {
  if (/empty/i.test(readerReason)) return "empty";
  if (/larger than/i.test(readerReason)) return "too_large";
  if (/accepted|only pdf|only word|macros|password|old \.doc/i.test(readerReason)) return "type";
  return "unreadable";
}

// ---------------------------------------------------------------- refusals, as counted
// A message over the size cap is refused before its signature can be checked, so it isn't counted.
export const REFUSAL_REASONS = [
  "unknown_address",
  "replaced_address",
  "sender_not_member",
  "sender_not_authenticated",
  "over_limit",
  "unreadable",
  "nothing_kept",
] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number];

export function isRefusalReason(value: unknown): value is RefusalReason {
  return typeof value === "string" && (REFUSAL_REASONS as readonly string[]).includes(value);
}

/** What Settings says about a count of refusals for this wedding. */
export const REFUSAL_LABELS: Record<Exclude<RefusalReason, "unknown_address">, string> = {
  replaced_address: "sent to an address you replaced",
  sender_not_member: "not from the email address of someone who can add files",
  sender_not_authenticated: "the sender's email service couldn't confirm it was really them",
  over_limit: `over the limit of ${MAX_INBOUND_PER_DAY} messages a day`,
  unreadable: "couldn't be read as an email",
  nothing_kept: "had no text or files that could be added",
};
