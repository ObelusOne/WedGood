"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MenuButton } from "@/components/ui/menu-button";
import { TrayButton } from "@/components/ui/tray";
import { AddGuestsForm } from "./add-guests-form";
import { AddHouseholdForm } from "./add-household-form";

/**
 * The guest list's "Add new" menu (ADR-071): Add a guest, Add a household, Import a spreadsheet.
 * `?add=1` still opens Add a guest (the masthead's Quick add uses it) and `?household=1` opens Add
 * a household. Each tray returns focus to the menu button when it closes.
 */
export function GuestAddMenu({
  workspaceId,
  householdNames,
  showPrivate,
  importHref,
}: {
  workspaceId: string;
  householdNames: readonly string[];
  showPrivate: boolean;
  importHref: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<"guest" | "household" | null>(null);

  return (
    <>
      <MenuButton
        variant="primary"
        align="end"
        // Phones: a plus and "Add", so the title, this and the page menu share one row at 320px.
        label={
          <>
            <Plus aria-hidden="true" className="size-4" />
            <span>
              Add<span className="hidden sm:inline">&nbsp;new</span>
            </span>
          </>
        }
        ariaLabel="Add new"
        menuLabel="Add new"
        className="gap-2 px-4 sm:px-5"
        entries={[
          { key: "guest", label: "Add a guest", onSelect: () => setOpen("guest") },
          { key: "household", label: "Add a household", onSelect: () => setOpen("household") },
          { key: "sep", separator: true },
          { key: "import", label: "Import a spreadsheet", onSelect: () => router.push(importHref) },
        ]}
      />
      <TrayButton
        trigger={() => null}
        title="Add a guest"
        openOnParam="add"
        description="Add one or more people at a time. Only a name is required."
        isOpen={open === "guest"}
        onClosed={() => setOpen(null)}
      >
        <AddGuestsForm
          workspaceId={workspaceId}
          householdNames={householdNames}
          showPrivate={showPrivate}
        />
      </TrayButton>
      <TrayButton
        trigger={() => null}
        title="Add a household"
        openOnParam="household"
        description="A household and the people in it, saved together. Add contact details per guest afterwards."
        isOpen={open === "household"}
        onClosed={() => setOpen(null)}
        confirmDiscard
      >
        <AddHouseholdForm workspaceId={workspaceId} />
      </TrayButton>
    </>
  );
}
