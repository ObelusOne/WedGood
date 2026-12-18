/**
 * Local-only demo accounts, shared by `scripts/seed-local.ts` (which creates them) and the
 * development sign-in shortcut. The password is a public, local-only value: it works only
 * against a loopback Supabase stack the seed has populated, and must never be used elsewhere.
 *
 * No path aliases here: the seed runs under plain Node and imports this file relatively.
 */
export const DEMO_PASSWORD = "local-demo-password-not-secret";

export const DEV_ACCOUNTS = [
  {
    key: "alex",
    email: "alex.example@example.test",
    label: "Alex",
    description: "Owner of the seeded sample wedding",
  },
  {
    key: "morgan",
    email: "morgan.example@example.test",
    label: "Morgan",
    description: "Second account, for onboarding and collaborator tests",
  },
] as const;

export type DevAccountKey = (typeof DEV_ACCOUNTS)[number]["key"];

export function devAccountByKey(key: unknown) {
  return DEV_ACCOUNTS.find((a) => a.key === key);
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/**
 * The development sign-in shortcut is offered only when all hold: the app runs under
 * `next dev` (NODE_ENV=development), Supabase is on a loopback host (so the demo password
 * can only ever reach a local stack), and DEV_LOGIN isn't "off".
 */
export function isDevLoginEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV !== "development") return false;
  if (env.DEV_LOGIN?.trim().toLowerCase() === "off") return false;
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!url) return false;
  try {
    return LOOPBACK.has(new URL(url).hostname);
  } catch {
    return false;
  }
}
