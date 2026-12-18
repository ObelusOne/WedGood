import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { NextUp, NextUpItem } from "@/domain/home/next-up";
import { QuickSetForm } from "@/features/workspace/quick-set-form";

const linkClass =
  "inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4";

type QuickSet = { workspaceId: string; version: number; currency: string };

/**
 * Home's Next up (RD-03A): one lead action and up to two follow-ups, already ranked and combined
 * by `chooseNextUp`. The full lists (checklist, Needs attention) stay one link away. Nothing here
 * completes anything: each action opens the place where the couple does it.
 */
export function NextUpCard({
  nextUp,
  base,
  quickSet,
  checklistHref,
}: {
  nextUp: NextUp;
  base: string;
  quickSet: QuickSet;
  /** Null when there is no checklist to open. */
  checklistHref: string | null;
}) {
  const { lead, followUps } = nextUp;
  if (!lead) return null;
  return (
    <Card as="section" aria-labelledby="next-up" data-testid="next-up" className="px-4 py-3 sm:p-6">
      <h2 id="next-up" className="text-label-md font-semibold text-ink-muted uppercase">
        Next up
      </h2>
      <div className="mt-1 space-y-2" data-testid="next-up-lead">
        <p className="font-serif text-headline-sm wrap-anywhere">{lead.title}</p>
        <p className="text-body-sm text-ink-muted sm:text-body-md">{lead.reason}</p>
        <LeadAction item={lead} base={base} quickSet={quickSet} />
      </div>
      {followUps.length > 0 && (
        <ul
          aria-label="Also coming up"
          className="mt-3 divide-y divide-border-hairline border-t border-border-hairline"
        >
          {followUps.map((item) => (
            <li key={item.target} data-testid="next-up-follow-up">
              <FollowUp item={item} base={base} quickSet={quickSet} />
            </li>
          ))}
        </ul>
      )}
      {checklistHref && (
        <p className="mt-1 border-t border-border-hairline pt-1">
          <Link href={checklistHref} className={linkClass}>
            Open checklist
          </Link>
        </p>
      )}
    </Card>
  );
}

function LeadAction({
  item,
  base,
  quickSet,
}: {
  item: NextUpItem;
  base: string;
  quickSet: QuickSet;
}) {
  if (item.inline === "budget") {
    return (
      <QuickSetForm
        which="targetBudget"
        workspaceId={quickSet.workspaceId}
        version={quickSet.version}
        label={`Budget target (${quickSet.currency})`}
        hint="A rough number is fine. You can change it any time."
        inputMode="decimal"
        currency={quickSet.currency}
      />
    );
  }
  if (item.inline === "guests") {
    return (
      <QuickSetForm
        which="targetGuestCount"
        workspaceId={quickSet.workspaceId}
        version={quickSet.version}
        label="Guest count target"
        hint="A rough number is fine."
        inputMode="numeric"
      />
    );
  }
  return (
    <ButtonLink href={`${base}/${item.path}`} variant="primary" size="sm">
      {item.cta}
      {item.cta === "Open in checklist" && <span className="sr-only">: {item.title}</span>}
    </ButtonLink>
  );
}

/** A follow-up is one row: what and why, opening where it's done. Inline prompts keep their form. */
function FollowUp({
  item,
  base,
  quickSet,
}: {
  item: NextUpItem;
  base: string;
  quickSet: QuickSet;
}) {
  if (item.inline) {
    return (
      <div className="space-y-1 py-2">
        <p className="font-semibold wrap-anywhere">{item.title}</p>
        <LeadAction item={item} base={base} quickSet={quickSet} />
      </div>
    );
  }
  return (
    <Link
      href={`${base}/${item.path}`}
      className="flex min-h-11 items-center gap-3 rounded-hairline py-2 hover:text-action-emphasis"
    >
      <span className="min-w-0 grow">
        <span className="block font-semibold wrap-anywhere">{item.title}</span>
        <span className="block text-body-sm text-ink-muted">
          {item.reason}
          <span className="sr-only"> {item.cta}.</span>
        </span>
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-action-emphasis" />
    </Link>
  );
}
