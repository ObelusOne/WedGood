"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { sectionLabel, type SiteSectionId } from "@/domain/website/review";

/** A request from elsewhere on the page to open a section; `n` makes a repeat request new. */
export type SectionRequest = { section: SiteSectionId; n: number };

type SiteWorkspaceState = {
  request: SectionRequest | null;
  /** Open a section from elsewhere on the page and put focus on its heading. */
  goTo: (id: SiteSectionId) => void;
  /** The editor has changes that are not saved to the draft yet. */
  dirty: boolean;
  setDirty: (dirty: boolean) => void;
};

const Context = createContext<SiteWorkspaceState | null>(null);

/**
 * Shares the unsaved state and "open this section" requests between the editor and the publication
 * review beside it, so "Change" links never reload the page and unsaved work is never silently
 * left behind or published by mistake.
 */
export function SiteWorkspace({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<SectionRequest | null>(null);
  const [dirty, setDirty] = useState(false);
  const goTo = useCallback((id: SiteSectionId) => {
    // The editor owns which section is open and reacts to the request in its own render.
    setRequest((prev) => ({ section: id, n: (prev?.n ?? 0) + 1 }));
    // The panel is shown on the next paint; then bring its heading into view and focus it.
    window.requestAnimationFrame(() => {
      const heading = document.getElementById(`site-panel-${id}-title`);
      heading?.scrollIntoView({ block: "start" });
      heading?.focus({ preventScroll: true });
    });
  }, []);
  const value = useMemo(() => ({ request, goTo, dirty, setDirty }), [request, goTo, dirty]);
  return <Context value={value}>{children}</Context>;
}

export function useSiteWorkspace(): SiteWorkspaceState {
  const value = useContext(Context);
  if (!value) throw new Error("useSiteWorkspace needs a SiteWorkspace");
  return value;
}

/** A link-styled button that opens one editor section. */
export function EditSectionButton({
  section,
  children,
  className,
}: {
  section: SiteSectionId;
  children?: ReactNode;
  className?: string;
}) {
  const { goTo } = useSiteWorkspace();
  return (
    <button
      type="button"
      onClick={() => goTo(section)}
      className={cn(
        "inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4",
        className,
      )}
    >
      {children ?? "Change"}
      <span className="sr-only"> in {sectionLabel(section)}</span>
    </button>
  );
}

/** Shown while the editor has unsaved changes: the review below describes the saved draft only. */
export function UnsavedNotice({ id }: { id?: string }) {
  const { dirty } = useSiteWorkspace();
  if (!dirty) return null;
  return (
    <p
      id={id}
      role="status"
      className="rounded-card border border-border-control bg-surface-sunken p-3 text-body-md"
    >
      You have unsaved changes. This review and Publish use the saved draft, so choose Save draft
      first.
    </p>
  );
}
