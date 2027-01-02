"use client";

import { TrayButton } from "@/components/ui/tray";
import { AddFromFileForm } from "@/features/intake/add-from-file-form";
import type { IntakeRecordOption } from "@/server/intake/queries";

/**
 * The "Add from a file or message" tray with no button of its own: a menu entry opens it by
 * linking to `?<param>=1`. A client component, since its (empty) trigger is a function.
 */
export function IntakeTrayClient({
  workspaceId,
  records,
  uploadsAvailable,
  title,
  description,
  param,
}: {
  workspaceId: string;
  records: readonly IntakeRecordOption[];
  uploadsAvailable: boolean;
  title: string;
  description: string;
  param: string;
}) {
  return (
    <TrayButton
      trigger={() => null}
      title={title}
      description={description}
      openOnParam={param}
      confirmDiscard
    >
      <AddFromFileForm
        workspaceId={workspaceId}
        records={records}
        uploadsAvailable={uploadsAvailable}
      />
    </TrayButton>
  );
}
