"use client";

import {
  CalendarPlus,
  Landmark,
  ListTodo,
  Plus,
  Receipt,
  Store,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { TrayButton } from "@/components/ui/tray";
import { QuickTaskForm } from "@/features/plan/quick-task-form";
import { iconButtonClasses } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/** What quick add can do; the layout passes only the ones the member may use. */
export type QuickAddKey = "todo" | "venue" | "vendor" | "guest" | "event" | "cost";

const ORDER: readonly QuickAddKey[] = ["todo", "venue", "vendor", "guest", "event", "cost"];

const ITEMS: Record<
  QuickAddKey,
  { label: string; icon: LucideIcon; href?: (base: string) => string }
> = {
  todo: { label: "Add to-do", icon: ListTodo },
  // The others open their page with its Add tray already open (`openOnParam`).
  venue: { label: "Add venue", icon: Landmark, href: (b) => `${b}/discover/venues?addVenue=1` },
  vendor: { label: "Add vendor", icon: Store, href: (b) => `${b}/discover/vendors?addVendor=1` },
  guest: { label: "Add guest", icon: UserPlus, href: (b) => `${b}/guests?add=1` },
  event: { label: "Add event", icon: CalendarPlus, href: (b) => `${b}/plan/events?add=1` },
  cost: { label: "Add cost", icon: Receipt, href: (b) => `${b}/plan/budget?addCost=1` },
};

/**
 * Quick add in the masthead of every workspace page (ADR-040, ADR-051, RD-01B). The "+" has reserved
 * space in the header, so it never covers page content. It opens a small menu anchored beneath it,
 * and the "+" turns into an "×". The × itself, a tap anywhere outside, Escape or choosing an option
 * closes it. The dim layer sits below the header, so the menu stays above it. "Add to-do" opens the to-do form right
 * here; the others go to their page with its form open. Permissions are re-checked by every page
 * and action; this only hides what the member can't do.
 */
export function QuickAddMenu({
  workspaceId,
  items,
}: {
  workspaceId: string;
  items: readonly QuickAddKey[];
}) {
  const base = `/app/${workspaceId}`;
  const pathname = usePathname();
  // Open on the page it was opened on: navigating anywhere else closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const [todoOpen, setTodoOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const shown = ORDER.filter((k) => items.includes(k));
  // The header's blurred backdrop would trap a fixed layer, so the dim layer goes to the body.
  const canPortal = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenOn(null);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  if (shown.length === 0) return null;

  return (
    <>
      {/* Tapping away closes the menu, without also pressing whatever is underneath. */}
      {canPortal &&
        createPortal(
          <div
            aria-hidden="true"
            data-testid="quick-add-scrim"
            onClick={() => setOpenOn(null)}
            className={cn(
              "fixed inset-0 z-10 bg-ink/15 transition-opacity duration-200 motion-reduce:transition-none",
              open ? "opacity-100" : "pointer-events-none opacity-0",
            )}
          />,
          document.body,
        )}
      <section aria-label="Quick add" data-testid="quick-add" className="relative">
        <button
          ref={buttonRef}
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={open ? "Close quick add" : "Quick add"}
          title={open ? "Close" : "Quick add"}
          onClick={() => setOpenOn(open ? null : pathname)}
          className={cn(
            iconButtonClasses,
            "focus-visible:outline-offset-4",
            open && "bg-surface-sunken",
          )}
        >
          <Plus
            aria-hidden="true"
            className={cn(
              "size-6 transition-transform duration-200 motion-reduce:transition-none",
              open && "rotate-45",
            )}
            strokeWidth={1.75}
          />
        </button>

        {/* After the button in the DOM so Tab reaches the options next; shown beneath it. */}
        <div
          id={panelId}
          className={cn(
            "absolute top-full right-0 z-30 mt-2 w-56 max-w-[calc(100vw-2rem)] origin-top-right rounded-card border border-border-hairline bg-surface p-1.5 shadow-ambient-md",
            "duration-200 ease-standard motion-reduce:transition-none",
            open
              ? // Visible at once on open, so Tab reaches the options right away.
                "visible translate-y-0 scale-100 opacity-100 transition-[opacity,transform]"
              : // Hidden only after sliding away on close.
                "invisible -translate-y-2 scale-95 opacity-0 transition-[opacity,transform,visibility]",
          )}
        >
          <ul aria-label="Quick add options">
            {shown.map((key) => {
              const { label, icon: Icon, href } = ITEMS[key];
              const inner = (
                <>
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-action-secondary-subtle text-action-secondary">
                    <Icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
                  </span>
                  {label}
                </>
              );
              const row =
                "flex min-h-12 w-full items-center gap-3 rounded-control px-2 text-left text-body-md font-semibold text-ink hover:bg-surface-sunken";
              return (
                <li key={key}>
                  {href ? (
                    <Link href={href(base)} className={row} onClick={() => setOpenOn(null)}>
                      {inner}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className={row}
                      onClick={() => {
                        setOpenOn(null);
                        setTodoOpen(true);
                      }}
                    >
                      {inner}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {items.includes("todo") && (
        <TrayButton
          trigger={() => null}
          isOpen={todoOpen}
          onClosed={() => {
            setTodoOpen(false);
            buttonRef.current?.focus();
          }}
          title="Add a to-do"
          description="Saved to your checklist. You stay on this page."
        >
          <QuickTaskForm workspaceId={workspaceId} pathname={pathname} />
        </TrayButton>
      )}
    </>
  );
}
