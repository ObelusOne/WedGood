"use client";

import { EllipsisVertical, X } from "lucide-react";
import Link from "next/link";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/cn";

export type ActionCommand = {
  key: string;
  label: string;
  tone?: "danger" | undefined;
} & (
  | { onSelect: () => void; href?: never }
  | {
      /** A page or file to open instead of a command, such as an import page or a CSV download. */
      href: string;
      /** A file download (a route handler): a plain link, never prefetched. */
      download?: boolean | undefined;
      /** Another site, opened in a new tab (such as a vendor's website). */
      external?: boolean | undefined;
      onSelect?: never;
    }
);

/** Below this width (the tray's `sm` breakpoint) the commands open as a bottom sheet. */
const SHEET_QUERY = "(max-width: 39.999rem)";
/** Space kept between the menu and the edge of the screen. */
const EDGE = 8;

const commandClass =
  "flex min-h-11 w-full items-center px-4 py-2 text-left text-body-md hover:bg-surface-sunken focus-visible:bg-surface-sunken";

/**
 * The three-dot "More actions for [name]" menu on a row or heading (ADR-051, docs/03-DESIGN.md
 * "Three-dot menus and trays").
 *
 * - Wide screens: a menu anchored to the button, in a layer above the page so a scrolling table or
 *   a card cannot clip it. It opens below the button, or above it near the bottom of the screen.
 *   Arrows, Home and End move; Escape closes; Tab closes and moves on from the button.
 * - Phones: a bottom sheet titled with the record, holding ordinary buttons, with a Close control.
 *   It is a modal dialog, so focus stays inside and the page behind is inert.
 *
 * Commands come in groups, separated by a rule; put a removal in its own last group. Choosing a
 * command closes the menu first, so the command can open a tray. Dismissing the menu by tapping
 * elsewhere never presses what lies underneath. Focus goes back to the button; if the record has
 * gone (a confirmed removal), it moves to the nearest surviving row. Renders nothing when there is
 * no command, so a member never meets an empty menu. Permissions are enforced on the server.
 */
export function ActionMenu({
  name,
  label,
  groups,
}: {
  /** The record's name: used in the button's accessible name and as the sheet's title. */
  name: string;
  /** The button's accessible name when it is not "More actions for [name]", e.g. "Guest list actions" for a page. */
  label?: string | undefined;
  groups: readonly (readonly ActionCommand[])[];
}) {
  const [mode, setMode] = useState<"menu" | "sheet" | null>(null);
  const phone = useSyncExternalStore(subscribeToWidth, isPhoneWidth, () => false);
  const button = useRef<HTMLButtonElement>(null);
  const fallback = useRef<HTMLElement[]>([]);
  const menuId = useId();
  const shown = groups.filter((g) => g.length > 0);

  const close = useCallback(() => {
    setMode(null);
    button.current?.focus();
  }, []);

  function choose(command: ActionCommand) {
    if (button.current) fallback.current = survivorsOf(button.current);
    close();
    command.onSelect?.();
  }

  // When the row disappears (a confirmed removal), focus would drop to the page: move it to the
  // nearest surviving row instead, as remembered when the command was chosen.
  useEffect(
    () => () => {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (!lost) return;
      const target = fallback.current.find((el) => el.isConnected);
      if (target?.tagName === "H1" && !target.hasAttribute("tabindex")) {
        target.setAttribute("tabindex", "-1");
      }
      target?.focus();
    },
    [],
  );

  if (shown.length === 0) return null;

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={label ?? `More actions for ${name}`}
        aria-haspopup={phone ? "dialog" : "menu"}
        aria-expanded={mode !== null}
        aria-controls={mode ? menuId : undefined}
        onClick={() => {
          if (mode) return close();
          setMode(isPhoneWidth() ? "sheet" : "menu");
        }}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-surface-sunken hover:text-ink"
      >
        <EllipsisVertical aria-hidden="true" className="size-5" />
      </button>
      {mode === "menu" && (
        <AnchoredMenu
          id={menuId}
          name={name}
          groups={shown}
          anchor={button}
          onClose={close}
          onChoose={choose}
        />
      )}
      {mode === "sheet" && (
        <ActionSheet id={menuId} name={name} groups={shown} onClose={close} onChoose={choose} />
      )}
    </>
  );
}

function AnchoredMenu({
  id,
  name,
  groups,
  anchor,
  onClose,
  onChoose,
}: {
  id: string;
  name: string;
  groups: readonly (readonly ActionCommand[])[];
  anchor: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onChoose: (command: ActionCommand) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number; maxHeight: number } | null>(null);

  useLayoutEffect(() => {
    // Below the button, right edges aligned; above it when there is not room below; on screen.
    function position() {
      const el = menu.current;
      const trigger = anchor.current;
      if (!el || !trigger) return;
      const a = trigger.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const w = el.offsetWidth;
      const h = el.scrollHeight;
      const below = vh - a.bottom - EDGE;
      const above = a.top - EDGE;
      const left = Math.min(Math.max(EDGE, a.right - w), vw - w - EDGE);
      if (h + 4 <= below || below >= above) {
        setPlace({ top: a.bottom + 4, left, maxHeight: below - 4 });
      } else {
        const maxHeight = above - 4;
        setPlace({ top: a.top - 4 - Math.min(h, maxHeight), left, maxHeight });
      }
    }
    position();
    // Follow the button when the page or a table scrolls; close if the window changes size.
    document.addEventListener("scroll", position, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);

  // Once placed (a hidden menu cannot take focus), focus the first command.
  const placed = place !== null;
  useEffect(() => {
    if (placed) {
      menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
    }
  }, [placed]);

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "Tab") {
      // Back on the button, so the browser moves on from there.
      onClose();
      return;
    }
    const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : event.key === "ArrowDown"
            ? at + 1
            : at - 1;
    items[(next + items.length) % items.length]?.focus();
  }

  return createPortal(
    <>
      {/* Catches a tap elsewhere, so closing the menu never also presses what is underneath. */}
      <div
        aria-hidden="true"
        data-testid="action-menu-dismiss"
        className="fixed inset-0 z-40"
        onClick={onClose}
      />
      <div
        ref={menu}
        id={id}
        role="menu"
        aria-label={`Actions for ${name}`}
        onKeyDown={onKeyDown}
        style={
          place
            ? { top: place.top, left: place.left, maxHeight: place.maxHeight }
            : { top: 0, left: 0, visibility: "hidden" }
        }
        data-pop=""
        className="fixed z-50 w-max max-w-[min(18rem,calc(100vw-1rem))] min-w-48 overflow-y-auto rounded-card border border-border-hairline bg-surface py-1 text-ink shadow-ambient-md"
      >
        {groups.map((group, i) => (
          <Fragment key={group[0]?.key ?? i}>
            {i > 0 && <div role="separator" className="my-1 border-t border-border-hairline" />}
            {group.map((command) => (
              <Command
                key={command.key}
                command={command}
                role="menuitem"
                tabIndex={-1}
                onChoose={onChoose}
                className={cn(
                  commandClass,
                  "wrap-anywhere",
                  command.tone === "danger" && "text-status-danger-fg",
                )}
              />
            ))}
          </Fragment>
        ))}
      </div>
    </>,
    document.body,
  );
}

function ActionSheet({
  id,
  name,
  groups,
  onClose,
  onChoose,
}: {
  id: string;
  name: string;
  groups: readonly (readonly ActionCommand[])[];
  onClose: () => void;
  onChoose: (command: ActionCommand) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-command]")?.focus();
    const frame = window.requestAnimationFrame(() => setVisible(true));
    return () => {
      window.cancelAnimationFrame(frame);
      if (dialog.open) dialog.close();
    };
  }, []);

  // Leave the modal state first: while it lasts the page is inert and the button cannot take focus.
  function dismiss() {
    ref.current?.close();
    onClose();
  }
  function pick(command: ActionCommand) {
    ref.current?.close();
    onChoose(command);
  }

  return (
    <dialog
      ref={ref}
      id={id}
      aria-labelledby={titleId}
      data-state={visible ? "open" : "closed"}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onClick={(event) => {
        // The backdrop: a tap there closes the sheet; nothing underneath receives it.
        if (event.target === event.currentTarget) dismiss();
      }}
      className={cn(
        "fixed inset-x-0 top-auto bottom-0 m-0 max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-sheet border border-border-hairline bg-surface p-0 pb-[env(safe-area-inset-bottom)] text-ink shadow-ambient-lg backdrop:bg-scrim",
        "translate-y-full transition-transform duration-200 ease-standard motion-reduce:transition-none data-[state=open]:translate-y-0",
      )}
    >
      <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-2">
        <h2 id={titleId} className="min-w-0 text-title wrap-anywhere">
          {name}
        </h2>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Close"
          className="-mt-1 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>
      <div className="pb-3">
        {groups.map((group, i) => (
          <Fragment key={group[0]?.key ?? i}>
            {i > 0 && <hr className="mx-5 my-1 border-border-hairline" />}
            <ul>
              {group.map((command) => (
                <li key={command.key}>
                  <Command
                    command={command}
                    data-command
                    onChoose={pick}
                    className={cn(
                      commandClass,
                      "min-h-12 px-5 font-semibold",
                      command.tone === "danger" && "text-status-danger-fg",
                    )}
                  />
                </li>
              ))}
            </ul>
          </Fragment>
        ))}
      </div>
    </dialog>
  );
}

/** One command: a button, or a link when it opens a page or a download. Choosing closes the menu. */
function Command({
  command,
  onChoose,
  className,
  ...rest
}: {
  command: ActionCommand;
  onChoose: (command: ActionCommand) => void;
  className: string;
  role?: "menuitem";
  tabIndex?: number;
  "data-command"?: boolean;
}) {
  if (command.href === undefined) {
    return (
      <button type="button" onClick={() => onChoose(command)} className={className} {...rest}>
        {command.label}
      </button>
    );
  }
  // The link navigates itself; choosing it only closes the menu.
  if (command.external) {
    return (
      <a
        href={command.href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        onClick={() => onChoose(command)}
        className={className}
        {...rest}
      >
        {command.label}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }
  return command.download ? (
    <a
      href={command.href}
      download
      onClick={() => onChoose(command)}
      className={className}
      {...rest}
    >
      {command.label}
    </a>
  ) : (
    <Link href={command.href} onClick={() => onChoose(command)} className={className} {...rest}>
      {command.label}
    </Link>
  );
}

/**
 * Where focus should go if this row disappears: the next row's link, else the previous row's, else
 * the page heading. Rows are the collection's `data-collection-row` elements.
 */
function survivorsOf(trigger: HTMLElement): HTMLElement[] {
  const row = trigger.closest<HTMLElement>("[data-collection-row]");
  const out: HTMLElement[] = [];
  if (row) {
    const rows = [...document.querySelectorAll<HTMLElement>("[data-collection-row]")];
    const at = rows.indexOf(row);
    const near = [...rows.slice(at + 1), ...rows.slice(0, at).reverse()];
    for (const r of near) {
      const target = r.querySelector<HTMLElement>("a[href]") ?? r.querySelector("button");
      if (target) out.push(target);
    }
  }
  const heading = document.querySelector<HTMLElement>("main h1");
  if (heading) out.push(heading);
  return out;
}

function isPhoneWidth(): boolean {
  return window.matchMedia(SHEET_QUERY).matches;
}

function subscribeToWidth(onChange: () => void): () => void {
  const query = window.matchMedia(SHEET_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
