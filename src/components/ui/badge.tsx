import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type BadgeTone = "confirmed" | "pending" | "ceremony" | "info" | "danger" | "neutral";

/** The dot's colour. It is decoration: the words carry the meaning, so contrast is not relied on. */
const dots: Record<BadgeTone, string> = {
  confirmed: "bg-action-secondary",
  pending: "bg-status-pending-dot",
  ceremony: "bg-accent-gold",
  info: "bg-status-info-fg",
  danger: "bg-danger",
  neutral: "bg-ink-muted",
};

/** A sentence warning's mark: its shape carries the weight, so colour is never the only signal. */
const sentenceIcons: Record<BadgeTone, LucideIcon> = {
  danger: TriangleAlert,
  pending: CircleAlert,
  confirmed: CircleCheck,
  info: Info,
  ceremony: Info,
  neutral: Info,
};

/**
 * A short status label: a coloured dot and one or two words in sentence case (RF-02D). The dot is
 * decorative (`aria-hidden`), so the words alone carry the meaning. Anything longer than a couple
 * of words belongs in a visible line of text beside it, not in the label.
 *
 * `sentence` is for a warning worded as a sentence ("Hold ends in 3 days, Apr 2"). It reads as a
 * line of text with an icon instead (ADR-052): in the danger colour and bold when urgent, in
 * ordinary ink otherwise (a pending one keeps the rose of its old pill in its icon), so a row of
 * warnings has a clear order and never looks like a row of buttons.
 */
export function Badge({
  tone = "neutral",
  children,
  className,
  sentence = false,
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
  /** A warning worded as a sentence: a line of text with an icon that wraps on a narrow screen. */
  sentence?: boolean;
}) {
  if (sentence) {
    const Icon = sentenceIcons[tone];
    return (
      <span
        className={cn(
          "inline-flex items-start gap-1.5 py-0.5 text-body-sm",
          tone === "danger" ? "font-semibold text-danger" : "text-ink",
          className,
        )}
      >
        <Icon
          aria-hidden="true"
          className={cn(
            "mt-0.5 size-4 shrink-0",
            tone === "danger"
              ? "text-danger"
              : tone === "confirmed"
                ? "text-status-confirmed-fg"
                : tone === "pending"
                  ? "text-status-pending-fg"
                  : "text-ink-muted",
          )}
        />
        <span className="min-w-0">{children}</span>
      </span>
    );
  }
  return (
    <span
      data-status-label=""
      className={cn(
        "inline-flex items-center gap-2 text-label-lg font-semibold whitespace-nowrap text-ink",
        className,
      )}
    >
      <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", dots[tone])} />
      {children}
    </span>
  );
}
