/**
 * The reference code an error page shows so support can find the matching server log. Next gives a
 * server error only a hashed `digest`; its message is never shown (it could carry private details).
 * Returns null for anything that is not a short plain digest, so nothing else can reach the page.
 */
export function errorReference(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("digest" in error)) return null;
  const { digest } = error;
  return typeof digest === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(digest) ? digest : null;
}
