/**
 * Sender authentication for forwarded mail (INTAKE-8, ADR-082). The receiving provider checks SPF,
 * DKIM and DMARC and the relay passes its verdict in RFC 8601 result form, inside the signed
 * request. The message's own Authentication-Results headers are never trusted: anyone can write
 * them. Pure.
 *
 * Accepted: DMARC passes for the From domain, or (no DMARC failure and) a DKIM signature passes
 * for a domain aligned with the From domain. SPF alone is not enough, because it checks the
 * envelope sender, not the From a person sees.
 */

export type AuthResult = { method: string; result: string; props: Record<string, string> };

/** `spf=pass smtp.mailfrom=a.test; dkim=pass header.d=a.test; dmarc=pass header.from=a.test` */
export function parseAuthResults(raw: string): AuthResult[] {
  const results: AuthResult[] = [];
  for (const segment of raw.replace(/\([^()]*\)/g, " ").split(";")) {
    const tokens = segment.trim().split(/\s+/).filter(Boolean);
    const first = tokens.shift();
    const m = first ? /^([a-z0-9-]+)=([a-z]+)$/i.exec(first) : null;
    if (!m) continue; // an authserv-id, "none" or something unreadable
    const props: Record<string, string> = {};
    for (const token of tokens) {
      const p = /^([a-z0-9-]+\.[a-z0-9-]+)=(.+)$/i.exec(token);
      if (p)
        props[(p[1] as string).toLowerCase()] = (p[2] as string)
          .replace(/^"|"$/g, "")
          .toLowerCase();
    }
    results.push({
      method: (m[1] as string).toLowerCase(),
      result: (m[2] as string).toLowerCase(),
      props,
    });
  }
  return results;
}

/** Relaxed alignment without a public-suffix list: the same domain, or one inside the other. */
export function aligned(a: string, b: string): boolean {
  const x = a.toLowerCase().replace(/\.$/, "");
  const y = b.toLowerCase().replace(/\.$/, "");
  if (x === "" || y === "" || !x.includes(".") || !y.includes(".")) return false;
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

export type SenderCheck = { ok: true; by: "dmarc" | "dkim" } | { ok: false };

export function senderAuthenticated(
  results: readonly AuthResult[],
  fromDomain: string,
): SenderCheck {
  const dmarc = results.filter((r) => r.method === "dmarc");
  if (dmarc.some((r) => r.result !== "pass" && r.result !== "none")) return { ok: false };
  if (
    dmarc.some(
      (r) =>
        r.result === "pass" &&
        (!r.props["header.from"] || aligned(r.props["header.from"], fromDomain)),
    )
  ) {
    return { ok: true, by: "dmarc" };
  }
  if (
    results.some(
      (r) =>
        r.method === "dkim" &&
        r.result === "pass" &&
        typeof r.props["header.d"] === "string" &&
        aligned(r.props["header.d"], fromDomain),
    )
  ) {
    return { ok: true, by: "dkim" };
  }
  return { ok: false };
}
