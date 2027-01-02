import Link from "next/link";
import { IntakeTrayClient } from "@/features/intake/intake-tray";
import { loadIntakeRecordOptions } from "@/server/intake/queries";
import { createAdminClient } from "@/server/supabase/admin";

export const ADD_FROM_FILE_TITLE = "Add from a file or message";
export const ADD_FROM_FILE_DESCRIPTION =
  "Brochures, quotes, menus, contracts and receipts, or an email you paste in. They wait under To check.";
/** The query parameter that opens the tray, so a menu entry can be a plain link. */
export const ADD_FROM_FILE_PARAM = "addFromFile";

/**
 * "Add from a file or message" on Venues & Vendors (ADR-082, INTAKE-1), opened from the page's
 * actions menu (`?addFromFile=1`) so it takes no room above the list's first rows. Render only
 * for members with budget.manage (the same access as documents); the server checks again.
 */
export async function IntakeTray({ workspaceId }: { workspaceId: string }) {
  const records = await loadIntakeRecordOptions(workspaceId);
  return (
    <IntakeTrayClient
      workspaceId={workspaceId}
      records={records}
      uploadsAvailable={createAdminClient() !== null}
      title={ADD_FROM_FILE_TITLE}
      description={ADD_FROM_FILE_DESCRIPTION}
      param={ADD_FROM_FILE_PARAM}
    />
  );
}

/** "2 to check" in a page's header line, linking to To check; nothing while none are waiting. */
export function ToCheckCount({ workspaceId, waiting }: { workspaceId: string; waiting: number }) {
  if (waiting === 0) return null;
  return (
    <Link
      href={`/app/${workspaceId}/discover/to-check`}
      className="font-semibold text-action-emphasis underline underline-offset-4"
      data-testid="to-check-count"
    >
      {waiting} to check
    </Link>
  );
}
