"use client";

import { RouteError } from "@/components/shell/route-error";

// The last boundary above every route that has none of its own (sign-in, invitations, preview).
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} homeHref="/" homeLabel="Return home" standalone />;
}
