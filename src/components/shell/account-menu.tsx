"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRef, type ReactNode } from "react";
import { useThemePreference } from "@/components/theme/use-theme";
import { TrayButton, useTrayClose } from "@/components/ui/tray";
import {
  THEME_PREFERENCES,
  THEME_PREFERENCE_LABELS,
  type ThemePreference,
} from "@/domain/display/theme";

export type AccountLink = { label: string; href: string; description?: string };
export type AccountWorkspace = { id: string; name: string; href: string };

export type AccountMenuProps = {
  /** The first letter shows on the button. */
  initial: string;
  /** Who this is: the signed-in email, or "Sample workspace" in the preview. */
  title: string;
  /** The member's role, shown inside the sheet and beside the avatar in the sidebar. */
  role?: string | undefined;
  /** Share, Shared with you and Settings, only for what this member may open. */
  links: readonly AccountLink[];
  /** The member's other workspaces; empty when there is only one. */
  workspaces?: readonly AccountWorkspace[];
  /** Where "All workspaces" goes, when there is a list to go to. */
  allWorkspacesHref?: string | undefined;
  /** The sign-out form, rendered on the server so it can carry the action. Absent in the preview. */
  signOut?: ReactNode;
  /** `masthead`: a round button under 1024px. `sidebar`: a full-width row at the foot of the sidebar. */
  placement: "masthead" | "sidebar";
};

const row =
  "flex min-h-12 w-full items-center justify-between gap-3 rounded-control px-3 py-2 text-left text-body-md font-semibold text-ink hover:bg-surface-sunken";

/** Closes the sheet before the page behind it changes. */
function SheetLink({
  href,
  children,
  onNavigate,
  first,
}: {
  href: string;
  children: ReactNode;
  onNavigate: () => void;
  first?: boolean;
}) {
  const close = useTrayClose();
  return (
    <Link
      href={href}
      className={row}
      {...(first ? { "data-account-first": "" } : {})}
      onClick={() => {
        onNavigate();
        close();
      }}
    >
      {children}
    </Link>
  );
}

function Appearance() {
  const { preference, setPreference } = useThemePreference();
  return (
    <fieldset className="space-y-2">
      <legend className="text-label-lg font-semibold text-ink-muted">Appearance</legend>
      <div className="grid grid-cols-3 gap-2">
        {THEME_PREFERENCES.map((choice: ThemePreference) => (
          <label
            key={choice}
            className="flex min-h-12 cursor-pointer items-center justify-center rounded-control border border-border-control bg-surface px-2 text-center text-body-sm font-semibold text-ink has-[:checked]:border-selected has-[:checked]:bg-selected has-[:checked]:text-on-selected has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2"
          >
            <input
              type="radio"
              name="account-appearance"
              value={choice}
              checked={choice === preference}
              onChange={() => setPreference(choice)}
              className="sr-only"
            />
            {THEME_PREFERENCE_LABELS[choice]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Sheet({
  links,
  workspaces = [],
  allWorkspacesHref,
  role,
  signOut,
  onNavigate,
}: Pick<AccountMenuProps, "links" | "workspaces" | "allWorkspacesHref" | "role" | "signOut"> & {
  onNavigate: () => void;
}) {
  return (
    <div className="space-y-5">
      {role && (
        <p className="text-body-md text-ink-muted">
          Your role: <span className="font-semibold text-ink">{role}</span>
        </p>
      )}
      {links.length > 0 && (
        <nav aria-label="Account">
          <ul className="-mx-3 space-y-0.5">
            {links.map((link, index) => (
              <li key={link.href}>
                <SheetLink href={link.href} onNavigate={onNavigate} first={index === 0}>
                  <span className="min-w-0">
                    <span className="block">{link.label}</span>
                    {link.description && (
                      <span className="block text-body-sm font-normal text-ink-muted">
                        {link.description}
                      </span>
                    )}
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />
                </SheetLink>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <Appearance />
      {workspaces.length > 0 && (
        <nav aria-label="Your other workspaces" className="space-y-1">
          <h3 className="text-label-lg font-semibold text-ink-muted">Your other workspaces</h3>
          <ul className="-mx-3 space-y-0.5">
            {workspaces.map((workspace) => (
              <li key={workspace.id}>
                <SheetLink href={workspace.href} onNavigate={onNavigate}>
                  <span className="min-w-0 truncate">{workspace.name}</span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />
                </SheetLink>
              </li>
            ))}
            {allWorkspacesHref && (
              <li>
                <SheetLink href={allWorkspacesHref} onNavigate={onNavigate}>
                  All workspaces
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />
                </SheetLink>
              </li>
            )}
          </ul>
        </nav>
      )}
      {signOut}
    </div>
  );
}

/**
 * The account menu (RF-06A, D2): an avatar button that opens a sheet holding what is not a section of
 * the wedding: Share, Shared with you, Settings, Appearance, other workspaces and Sign out. A bottom
 * sheet on phones and a side tray on larger screens. Built on the tray, so focus is trapped, Escape
 * closes and focus returns to the avatar button. Every link goes to a page that checks access itself;
 * the lists here only leave out what the member cannot open.
 */
export function AccountMenu({ placement, initial, title, role, ...sheet }: AccountMenuProps) {
  const button = useRef<HTMLButtonElement>(null);
  // Choosing a link moves on to its page; only a plain close puts focus back on the button.
  const navigated = useRef(false);
  const avatar = (
    <span
      aria-hidden="true"
      className="grid size-11 shrink-0 place-items-center rounded-full border border-border-control bg-selected-subtle font-serif text-headline-sm text-ink"
    >
      {initial.toLocaleUpperCase()}
    </span>
  );
  return (
    <TrayButton
      title="Account"
      description={title}
      initialFocus="[data-account-first], [name=account-appearance]:checked"
      onClosed={() => {
        if (!navigated.current) button.current?.focus();
        navigated.current = false;
      }}
      trigger={(open) =>
        placement === "masthead" ? (
          <button
            ref={button}
            type="button"
            aria-label="Account menu"
            aria-haspopup="dialog"
            title="Account"
            onClick={open}
            className="rounded-full focus-visible:outline-offset-2"
          >
            {avatar}
          </button>
        ) : (
          <button
            ref={button}
            type="button"
            aria-haspopup="dialog"
            onClick={open}
            className="flex min-h-14 w-full items-center gap-3 rounded-control border border-border-hairline px-2 py-1.5 text-left hover:bg-surface-sunken"
          >
            {avatar}
            <span className="min-w-0">
              <span className="sr-only">Account menu: </span>
              <span className="block truncate text-body-sm font-semibold text-ink">{title}</span>
              {role && <span className="block truncate text-body-sm text-ink-muted">{role}</span>}
            </span>
          </button>
        )
      }
    >
      <Sheet
        {...sheet}
        role={role}
        onNavigate={() => {
          navigated.current = true;
        }}
      />
    </TrayButton>
  );
}
