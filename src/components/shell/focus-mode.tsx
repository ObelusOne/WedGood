"use client";

import { Maximize2, Minimize2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/** The attribute on <html> that hides the shell's navigation (see globals.css, `data-shell-chrome`). */
export const FOCUS_ATTRIBUTE = "data-focus-mode";

/**
 * Whether an Escape press is still free for focus mode: no tray (a native dialog) is open, and no
 * menu, card or note has already used it. Pure, so the rule is tested without a browser.
 */
export function escapeLeavesFocus(event: {
  key: string;
  defaultPrevented: boolean;
  dialogOpen: boolean;
}): boolean {
  return event.key === "Escape" && !event.defaultPrevented && !event.dialogOpen;
}

/**
 * Focus mode for a working canvas (RF-06C): hides the app's masthead, sidebar, trail and bottom bar
 * so the floor plan has the screen. The button's label says what it will do ("Focus", then "Exit
 * focus"); pressing it again, or Escape, brings the navigation back.
 *
 * Escape is read on `window`, after every document-level handler, so a seat card, menu or tray that
 * closes on Escape keeps that press and focus mode stays on. Leaving the page always restores the
 * navigation. Nothing is stored: the next visit starts with the navigation shown.
 */
export function FocusModeButton({ className }: { className?: string }) {
  const [on, setOn] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (on) root.setAttribute(FOCUS_ATTRIBUTE, "");
    else root.removeAttribute(FOCUS_ATTRIBUTE);
    return () => root.removeAttribute(FOCUS_ATTRIBUTE);
  }, [on]);

  useEffect(() => {
    if (!on) return;
    const onKey = (event: KeyboardEvent) => {
      const dialogOpen = document.querySelector("dialog[open]") !== null;
      if (
        escapeLeavesFocus({ key: event.key, defaultPrevented: event.defaultPrevented, dialogOpen })
      )
        setOn(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on]);

  const Icon = on ? Minimize2 : Maximize2;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-keyshortcuts={on ? "Escape" : undefined}
      onClick={() => setOn((v) => !v)}
      className={cn("gap-2", className)}
      data-testid="focus-mode"
    >
      <Icon aria-hidden="true" className="size-4" />
      {on ? "Exit focus" : "Focus"}
    </Button>
  );
}
