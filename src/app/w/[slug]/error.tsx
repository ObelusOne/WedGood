"use client";

import { RouteError } from "@/components/shell/route-error";

// The public website and its invitation pages: guests only, so nothing about the wedding or the
// link appears here.
export default function WebsiteError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <RouteError error={error} retry={retry} homeHref="/" homeLabel="Return home" standalone guest />
  );
}
