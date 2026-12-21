"use client";

import { Sparkles } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  CELEBRATED_STORAGE_KEY,
  CELEBRATION_MESSAGES,
  claimCelebration,
  parseCelebrated,
  type CelebrationKind,
} from "@/domain/celebrations/celebrations";
import { useCelebrationsEnabled } from "./use-celebrations";

type Celebrate = (kind: CelebrationKind, key: string, options?: { remember?: boolean }) => void;

const CelebrationContext = createContext<Celebrate>(() => undefined);

/** Outside a provider (public pages, tests) a celebration is silently skipped. */
export function useCelebrate(): Celebrate {
  return useContext(CelebrationContext);
}

/** How long the line stays up. The gold flourish itself lasts under a second (globals.css). */
const SHOWN_MS = 3500;

/**
 * Celebrations (RF-05D, D7): a small gold flourish and a warm line, once per moment. It never
 * takes focus or covers anything that takes input (`pointer-events-none`), and the line is also
 * announced politely to screen readers. With reduced motion the flourish stays still. The off
 * switch lives in Display settings and is read from this browser.
 */
export function CelebrationProvider({ children }: { children: ReactNode }) {
  const { enabled } = useCelebrationsEnabled();
  const [active, setActive] = useState<{ id: number; message: string } | null>(null);
  const session = useRef<string[]>([]);
  const nextId = useRef(1);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const celebrate = useCallback<Celebrate>(
    (kind, key, options) => {
      const remember = options?.remember === true;
      let seen = session.current;
      if (remember) {
        try {
          seen = [
            ...new Set([
              ...seen,
              ...parseCelebrated(window.localStorage.getItem(CELEBRATED_STORAGE_KEY)),
            ]),
          ];
        } catch {
          // Storage blocked: remembered for this page only.
        }
      }
      const claim = claimCelebration(seen, key);
      session.current = claim.seen;
      if (remember) {
        try {
          window.localStorage.setItem(CELEBRATED_STORAGE_KEY, JSON.stringify(claim.seen));
        } catch {
          // Not saved; it can show again in another visit.
        }
      }
      // A moment is used up even when celebrations are off, so turning them on later doesn't
      // replay old news.
      if (!claim.fire || !enabled) return;
      window.clearTimeout(timer.current);
      setActive({ id: nextId.current++, message: CELEBRATION_MESSAGES[kind] });
      timer.current = window.setTimeout(() => setActive(null), SHOWN_MS);
    },
    [enabled],
  );

  return (
    <CelebrationContext.Provider value={celebrate}>
      {children}
      {/* The announcement: always mounted so a screen reader hears the change. */}
      <div role="status" aria-live="polite" className="sr-only" data-testid="celebration-status">
        {active?.message ?? ""}
      </div>
      {active && (
        <div
          key={active.id}
          aria-hidden="true"
          data-testid="celebration"
          className="pointer-events-none fixed inset-x-0 top-20 z-50 flex justify-center px-4"
        >
          <p className="celebrate-in relative flex items-center gap-2 rounded-full border border-border-hairline bg-surface px-4 py-2 text-body-md font-semibold text-ink shadow-ambient-sm">
            <Sparkles className="celebrate-spark size-5 text-accent-gold" strokeWidth={1.8} />
            {active.message}
            <span className="celebrate-ring absolute inset-0 rounded-full border border-accent-gold" />
          </p>
        </div>
      )}
    </CelebrationContext.Provider>
  );
}
