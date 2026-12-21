"use client";

import { RouteError } from "@/components/shell/route-error";

// Invitation links carry a credential. The page says the same thing for every failure, so it never
// reveals whether a token exists.
export default function RsvpError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <RouteError error={error} retry={retry} homeHref="/" homeLabel="Return home" standalone guest />
  );
}
