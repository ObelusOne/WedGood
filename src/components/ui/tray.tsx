"use client";

import { X } from "lucide-react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  useActionState,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";

type TrayContextValue = {
  /** Asks to close: with `confirmDiscard` and unsaved input, asks to keep editing or discard first. */
  close: () => void;
  /** Closes the tray and confirms with a toast; used when a save succeeds. */
  complete: (message?: string) => void;
};
const TrayContext = createContext<TrayContextValue | null>(null);

/**
 * Closes the surrounding tray (no-op outside one), as Cancel does: a tray with `confirmDiscard` asks
 * before throwing away unsaved input. Use `useTrayComplete` after a successful save instead.
 */
export function useTrayClose(): () => void {
  const ctx = useContext(TrayContext);
  return ctx ? ctx.close : () => undefined;
}

/**
 * Closes the surrounding tray with a confirmation toast; null outside a tray. For forms that track
 * their own action state (a form that clears after each save) but should close when in a tray.
 */
export function useTrayComplete(): ((message?: string) => void) | null {
  const ctx = useContext(TrayContext);
  return ctx ? ctx.complete : null;
}

type ActionState = { status: string; message?: string };

/**
 * `useActionState` for forms that may live in a tray. Outside a tray it behaves exactly like
 * `useActionState`. Inside one, a successful result (`status: "ok"`) closes the tray and shows
 * the result's message as a toast, unless `keepOpen` is set (forms that repeat) or the result carries
 * a one-time `links` / `inviteUrl` that the person still needs to see.
 */
export function useTrayActionState<S extends ActionState>(
  action: (state: S, form: FormData) => Promise<S>,
  initial: S,
  options: { keepOpen?: boolean } = {},
) {
  const ctx = useContext(TrayContext);
  // Action states are plain objects, so `Awaited<S>` is `S`; React's generic signature just can't see that.
  return useActionState(async (prev: Awaited<S>, form: FormData) => {
    const next = await action(prev as S, form);
    // A result that carries something the person still needs (a one-time link) must stay on screen.
    const carriesData = "links" in next || "inviteUrl" in next;
    if (ctx && next.status === "ok" && !options.keepOpen && !carriesData)
      ctx.complete(next.message);
    return next as Awaited<S>;
  }, initial as Awaited<S>);
}

const TRANSITION_MS = 220;

/**
 * The bottom of a tray form: the main action and Cancel stay in view while the fields scroll, above
 * the safe area and the on-screen keyboard (the tray lifts itself clear of it; see
 * `--keyboard-inset`). `TrayButton` adds Cancel when the footer has none. A form that does not use
 * this still gets the same footer: the row that holds its submit button is pinned (`pinFooters`).
 */
export function TrayFooter({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div data-tray-footer="" className={className}>
      {children}
    </div>
  );
}

const SUBMITS = "button[type=submit], input[type=submit]";

/**
 * Marks, in each form of the tray, the row that holds its last submit button as the pinned footer,
 * and returns every footer (marked here or by `TrayFooter`). Only a row that is a direct child of a
 * form and is not the button itself counts, so a small one-button form (Remove, Clear) keeps its
 * own place in the page.
 */
function pinFooters(root: HTMLElement): HTMLElement[] {
  const footers: HTMLElement[] = [];
  for (const form of root.querySelectorAll("form")) {
    const marked = form.querySelector<HTMLElement>(":scope > [data-tray-footer]");
    if (marked) {
      footers.push(marked);
      continue;
    }
    if (form.closest("[data-testid=discard-prompt]")) continue;
    const rows = Array.from(form.children).filter(
      (row): row is HTMLElement =>
        row instanceof HTMLElement && !row.matches(SUBMITS) && row.querySelector(SUBMITS) !== null,
    );
    const row = rows.at(-1);
    if (!row || row.closest("details") || row.closest("[hidden]")) continue;
    row.setAttribute("data-tray-footer", "auto");
    footers.push(row);
  }
  return footers;
}

/**
 * How far the on-screen keyboard covers the bottom of the layout viewport, from the visual
 * viewport. Zero while pinch-zoomed, so zooming never lifts the tray.
 */
function keyboardInset(): number {
  const vv = window.visualViewport;
  if (!vv || Math.abs(vv.scale - 1) > 0.01) return 0;
  return Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
}

/**
 * A button (or text link) that opens a slide-out tray: from the right on larger screens, up from
 * the bottom on phones. Built on the native <dialog>, so focus is trapped, Escape closes, the page
 * behind is inert and focus returns to the trigger. The form inside is only mounted while the tray
 * is open, so a list can carry one tray per row without carrying every form.
 */
export function TrayButton({
  label,
  trigger,
  title,
  description,
  variant = "primary",
  size,
  triggerStyle = "button",
  ariaLabel,
  className,
  openOnParam,
  successMessage,
  isOpen,
  onClosed,
  initialFocus,
  confirmDiscard = false,
  children,
}: {
  label?: ReactNode;
  /** Replaces the built-in trigger, for things that are not a plain button (a table on a floor plan). */
  trigger?: ((open: () => void) => ReactNode) | undefined;
  title: string;
  description?: string | undefined;
  variant?: ButtonVariant | undefined;
  size?: ButtonSize | undefined;
  /** "link" is an underlined text trigger; "plain" reads as ordinary text (a row title) and underlines on hover. */
  triggerStyle?: "button" | "link" | "plain";
  /** Needed when several triggers share the same visible label (for example per-row "Edit"). */
  ariaLabel?: string | undefined;
  className?: string | undefined;
  /** Opens on arrival when the URL has `?<name>=1` (used by the header Add menu), then tidies the URL. */
  openOnParam?: string | undefined;
  /** Toast shown after a save closes the tray, when the action gave no message of its own. */
  successMessage?: string | undefined;
  /**
   * Lets something other than the trigger open the tray (the Edit button on a floor-plan card): the tray
   * opens when this turns true. The owner clears it in `onClosed`.
   */
  isOpen?: boolean | undefined;
  /** Called once the tray has closed, however it was closed, so the opener can restore focus. */
  onClosed?: (() => void) | undefined;
  /** CSS selector for the control that gets focus on open, instead of the first field. */
  initialFocus?: string | undefined;
  /**
   * Short edits: once the person has typed or chosen something, Close, Escape, a tap outside and
   * Cancel ask "Keep editing" or "Discard changes" in place. A successful save closes without asking.
   */
  confirmDiscard?: boolean | undefined;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { toast } = useToast();
  // Unsaved input since the tray opened (only tracked with `confirmDiscard`).
  const dirty = useRef(false);
  const [asking, setAsking] = useState(false);
  const askedFrom = useRef<HTMLElement | null>(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  // The pinned footers inside the open tray, which each get a Cancel if they have none.
  const [footers, setFooters] = useState<HTMLElement[]>([]);

  const open = useCallback(() => {
    window.clearTimeout(closeTimer.current);
    dirty.current = false;
    setAsking(false);
    setMounted(true);
  }, []);

  const finishClose = useCallback(() => {
    const dialog = ref.current;
    if (dialog?.open) dialog.close();
    setMounted(false);
  }, []);

  const close = useCallback(() => {
    setVisible(false);
    setAsking(false);
    dirty.current = false;
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(finishClose, TRANSITION_MS);
  }, [finishClose]);

  /** Close, unless there is unsaved input to ask about first. */
  const requestClose = useCallback(() => {
    if (!confirmDiscard || !dirty.current) {
      close();
      return;
    }
    const active = document.activeElement;
    askedFrom.current = active instanceof HTMLElement && active !== document.body ? active : null;
    setAsking(true);
  }, [close, confirmDiscard]);

  const keepEditing = useCallback(() => {
    setAsking(false);
    const back = askedFrom.current;
    askedFrom.current = null;
    window.requestAnimationFrame(() => {
      if (back?.isConnected) back.focus();
      else
        ref.current
          ?.querySelector<HTMLElement>("input:not([type=hidden]), textarea, select")
          ?.focus();
    });
  }, []);

  useEffect(() => {
    if (asking) keepEditingRef.current?.focus();
  }, [asking]);

  const complete = useCallback(
    (message?: string) => {
      close();
      toast({ message: message ?? successMessage ?? "Saved." });
    },
    [close, toast, successMessage],
  );

  // Keep the tray, and the Save button at its foot, above the on-screen keyboard.
  useEffect(() => {
    const dialog = ref.current;
    const vv = window.visualViewport;
    if (!mounted || !dialog || !vv) return;
    const update = () => dialog.style.setProperty("--keyboard-inset", `${keyboardInset()}px`);
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      dialog.style.removeProperty("--keyboard-inset");
    };
  }, [mounted]);

  // Pin the foot of every form (see `pinFooters`) and keep doing so as the form changes shape.
  useEffect(() => {
    const dialog = ref.current;
    if (!mounted || !dialog) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const next = pinFooters(dialog).filter(
        (footer) =>
          !Array.from(footer.querySelectorAll("button")).some(
            (b) => b.textContent?.trim() === "Cancel" && !b.hasAttribute("data-tray-cancel"),
          ),
      );
      setFooters((current) =>
        current.length === next.length && current.every((el, i) => el === next[i]) ? current : next,
      );
    };
    update();
    const observer = new MutationObserver(() => {
      if (!frame) frame = window.requestAnimationFrame(update);
    });
    observer.observe(dialog, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
      setFooters([]);
    };
  }, [mounted]);

  // Once the children are in the DOM: open modally, slide in, put focus in the first field.
  useEffect(() => {
    const dialog = ref.current;
    if (!mounted || !dialog || dialog.open) return;
    dialog.showModal();
    const frame = window.requestAnimationFrame(() => setVisible(true));
    const target =
      (initialFocus ? dialog.querySelector<HTMLElement>(initialFocus) : null) ??
      dialog.querySelector<HTMLElement>(
        "input:not([type=hidden]), textarea, select, [contenteditable=true]",
      );
    target?.focus({ preventScroll: true });
    return () => window.cancelAnimationFrame(frame);
    // Only when the tray opens; a later change of `initialFocus` must not move focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted]);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  // Opened from outside: open once when `isOpen` turns true.
  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(open, 0);
    return () => window.clearTimeout(timer);
  }, [isOpen, open]);

  const onClosedRef = useRef(onClosed);
  useEffect(() => {
    onClosedRef.current = onClosed;
  });

  const wanted = openOnParam ? params.get(openOnParam) === "1" : false;
  useEffect(() => {
    if (!wanted || !openOnParam) return;
    const timer = window.setTimeout(open, 0);
    const next = new URLSearchParams(params.toString());
    next.delete(openOnParam);
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  return (
    <>
      {trigger ? (
        // eslint-disable-next-line react-hooks/refs -- `open` is only ever called from an event handler
        trigger(open)
      ) : triggerStyle !== "button" ? (
        <button
          type="button"
          onClick={open}
          aria-label={ariaLabel}
          className={cn(
            triggerStyle === "link"
              ? "inline-flex min-h-11 items-center text-label-lg font-semibold text-action-emphasis underline underline-offset-4"
              : "inline-flex min-h-11 items-center text-left text-body-lg underline-offset-4 hover:underline",
            className,
          )}
        >
          {label}
        </button>
      ) : (
        <Button
          type="button"
          variant={variant}
          {...(size ? { size } : {})}
          aria-label={ariaLabel}
          className={className}
          onClick={open}
        >
          {label}
        </Button>
      )}
      <dialog
        ref={ref}
        aria-labelledby={titleId}
        data-state={visible ? "open" : "closed"}
        onCancel={(event) => {
          // Escape: slide out instead of vanishing. While asking about unsaved input, Escape keeps editing.
          event.preventDefault();
          if (asking) keepEditing();
          else requestClose();
        }}
        onClose={() => {
          setVisible(false);
          setMounted(false);
          onClosedRef.current?.();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) requestClose();
        }}
        className={cn(
          "fixed m-0 max-h-[calc(90dvh-var(--keyboard-inset,0px))] w-full max-w-none scroll-pb-36 overflow-y-auto border border-border-hairline bg-surface p-0 text-ink shadow-ambient-sm backdrop:bg-scrim",
          // scroll-pb: a field scrolled into view (focus, error focus) stops clear of a sticky TrayFooter.
          // Phones: a bottom sheet.
          "inset-x-0 top-auto bottom-[var(--keyboard-inset,0px)] translate-y-full rounded-t-card",
          "transition-transform duration-200 ease-out data-[state=open]:translate-y-0",
          // Larger screens: a tray sliding in from the right.
          "sm:top-0 sm:bottom-auto sm:right-0 sm:left-auto sm:max-h-none sm:h-[calc(100dvh-var(--keyboard-inset,0px))] sm:w-[30rem] sm:translate-y-0 sm:translate-x-full sm:rounded-t-none sm:rounded-l-card sm:data-[state=open]:translate-x-0",
        )}
      >
        {mounted && (
          <TrayContext.Provider value={{ close: requestClose, complete }}>
            <div
              className="flex min-h-full flex-col gap-4 p-5 sm:p-6"
              onInput={confirmDiscard ? () => (dirty.current = true) : undefined}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 id={titleId} className="font-serif text-headline-sm">
                    {title}
                  </h2>
                  {description && <p className="text-body-md text-ink-muted">{description}</p>}
                </div>
                <button
                  type="button"
                  onClick={requestClose}
                  aria-label="Close"
                  className="-mt-1 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full"
                >
                  <X aria-hidden="true" className="size-5" />
                </button>
              </div>
              {children}
              {footers.map((footer) =>
                createPortal(
                  <Button
                    type="button"
                    variant="outline"
                    data-tray-cancel=""
                    onClick={requestClose}
                  >
                    Cancel
                  </Button>,
                  footer,
                ),
              )}
              {asking && (
                <section
                  role="group"
                  aria-labelledby={`${titleId}-discard`}
                  aria-describedby={`${titleId}-discard-text`}
                  data-testid="discard-prompt"
                  className="sticky bottom-0 z-20 -mx-5 -mb-5 space-y-3 border-t border-border-hairline bg-surface-muted px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:-mb-6 sm:px-6"
                >
                  <h3 id={`${titleId}-discard`} className="text-label-lg font-semibold">
                    Discard your changes?
                  </h3>
                  <p id={`${titleId}-discard-text`} className="text-body-md text-ink-muted">
                    What you changed here hasn&apos;t been saved.
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <Button ref={keepEditingRef} type="button" onClick={keepEditing}>
                      Keep editing
                    </Button>
                    <Button type="button" variant="outline" onClick={close}>
                      Discard changes
                    </Button>
                  </div>
                </section>
              )}
            </div>
          </TrayContext.Provider>
        )}
      </dialog>
    </>
  );
}
