"use server";

import { redirect } from "next/navigation";
import { DEMO_PASSWORD, devAccountByKey, isDevLoginEnabled } from "@/lib/dev-accounts";
import { createUserClient } from "@/server/supabase/server";
import type { AuthState } from "./actions";
import { safeNextPath } from "./redirects";

/**
 * One-click sign-in as a seeded demo account. Re-checks the gate on the server, so a forged
 * request can't use it outside `next dev` against a loopback Supabase, and only signs in as an
 * allowlisted demo email with its public local-only password: no privileged keys are involved.
 */
export async function devSignIn(_: AuthState, form: FormData): Promise<AuthState> {
  if (!isDevLoginEnabled()) {
    return { status: "error", message: "The developer shortcut isn't available here." };
  }
  const account = devAccountByKey(form.get("account"));
  if (!account) return { status: "error", message: "Choose one of the demo accounts." };
  const next = safeNextPath(String(form.get("next") ?? ""));
  const supabase = await createUserClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: account.email,
    password: DEMO_PASSWORD,
  });
  if (error) {
    return {
      status: "error",
      message: `Couldn't sign in as ${account.label}. Is the local stack running and seeded? Run pnpm db:start, then pnpm db:seed.`,
    };
  }
  redirect(next);
}
