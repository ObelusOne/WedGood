import type { Metadata } from "next";
import { AuthFrame } from "@/components/auth/auth-frame";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Sign in to share",
  robots: { index: false, follow: false },
};

/** A share from a signed-out phone (INTAKE-9): nothing is kept without knowing whose it is. */
export default function ShareSignedOutPage() {
  return (
    <AuthFrame
      title="Sign in, then share again"
      intro="You're signed out on this phone, so nothing you shared was kept."
    >
      <ButtonLink href="/sign-in?next=/app" variant="primary">
        Sign in
      </ButtonLink>
    </AuthFrame>
  );
}
