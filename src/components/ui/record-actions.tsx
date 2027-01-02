"use client";

import { useState, type ReactNode } from "react";
import { ActionMenu, type ActionCommand } from "@/components/ui/action-menu";
import { ButtonLink, type ButtonVariant } from "@/components/ui/button";
import { TrayButton } from "@/components/ui/tray";

/** A command on a record or page: opens a tray holding a form the page rendered, or goes to a page. */
export type RecordAction = {
  key: string;
  label: string;
  tone?: "danger" | undefined;
} & (
  | {
      tray: {
        title: string;
        description?: string | undefined;
        content: ReactNode;
        /** Opens on arrival when the URL has `?<name>=1`, such as a receipt's Record a payment. */
        openOnParam?: string | undefined;
      };
    }
  | { href: string }
);

/**
 * One visible action and "More actions for [name]" (or "[page] actions") beside a record or page
 * heading (ADR-051, docs/03-DESIGN.md "Action hierarchy", docs/04-UX-FLOWS.md "Action placement").
 * The page decides which commands this member may use; with none, nothing renders. Choosing a menu
 * command closes the menu, then opens its tray, so focus returns to the menu button afterwards.
 * Every form's server action re-checks permission and version.
 */
export function RecordActions({
  name,
  label,
  primary,
  primaryVariant = "primary",
  groups,
  testId,
}: {
  name: string;
  /** The menu button's accessible name when not "More actions for [name]". */
  label?: string | undefined;
  primary: RecordAction | null;
  primaryVariant?: ButtonVariant;
  groups: readonly (readonly RecordAction[])[];
  testId?: string;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const menu: ActionCommand[][] = groups.map((group) =>
    group.map((a) =>
      "href" in a
        ? { key: a.key, label: a.label, href: a.href, tone: a.tone }
        : { key: a.key, label: a.label, tone: a.tone, onSelect: () => setOpenKey(a.key) },
    ),
  );
  const trays = groups.flat().filter((a) => "tray" in a);
  if (!primary && menu.every((g) => g.length === 0)) return null;

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={testId}>
      {primary &&
        ("href" in primary ? (
          <ButtonLink href={primary.href} variant={primaryVariant} size="sm">
            {primary.label}
          </ButtonLink>
        ) : (
          <TrayButton
            label={primary.label}
            title={primary.tray.title}
            description={primary.tray.description}
            openOnParam={primary.tray.openOnParam}
            variant={primaryVariant}
            size="sm"
          >
            {primary.tray.content}
          </TrayButton>
        ))}
      <ActionMenu name={name} label={label} groups={menu} />
      {trays.map(
        (a) =>
          "tray" in a && (
            <TrayButton
              key={a.key}
              trigger={() => null}
              title={a.tray.title}
              description={a.tray.description}
              openOnParam={a.tray.openOnParam}
              isOpen={openKey === a.key}
              onClosed={() => setOpenKey(null)}
            >
              {a.tray.content}
            </TrayButton>
          ),
      )}
    </div>
  );
}
