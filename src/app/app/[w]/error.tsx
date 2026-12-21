"use client";

import { useParams } from "next/navigation";
import { RouteError } from "@/components/shell/route-error";

// Sits inside the workspace layout, so the masthead and navigation stay usable around it.
export default function WorkspaceError({ error, retry }: { error: unknown; retry: () => void }) {
  const { w } = useParams<{ w?: string }>();
  return (
    <RouteError
      error={error}
      retry={retry}
      homeHref={typeof w === "string" ? `/app/${encodeURIComponent(w)}` : "/"}
      homeLabel="Go to Home"
      standalone={false}
    />
  );
}
