import Link from "next/link";
import type { ReactNode } from "react";
import { Card } from "./card";

const link =
  "inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4";

/**
 * What a collection shows with nothing to list. Two different situations, so two different messages:
 *
 * - `none`: there are no records here yet (or none in this scope). Say so and offer the way to add.
 * - `no-matches`: records exist but the search and filters hide them all. Say what is applied and
 *   offer Clear filters, a real link that keeps the view, sort and scope.
 */
export function CollectionEmpty(
  props:
    | { kind: "none"; title: string; children?: ReactNode; testId?: string }
    | {
        kind: "no-matches";
        title: string;
        /** The criteria in force, such as "“kit”, Children". */
        criteria: readonly string[];
        clearHref: string;
        testId?: string;
      },
) {
  return (
    <Card data-testid={props.testId} data-empty={props.kind} className="space-y-2">
      <p className="text-body-lg font-semibold text-ink">{props.title}</p>
      {props.kind === "none" ? (
        props.children && <div className="text-body-md text-ink-muted">{props.children}</div>
      ) : (
        <>
          {props.criteria.length > 0 && (
            <p className="text-body-md text-ink-muted">Applied: {props.criteria.join(" · ")}</p>
          )}
          <p>
            <Link href={props.clearHref} replace scroll={false} className={link}>
              Clear filters
            </Link>
          </p>
        </>
      )}
    </Card>
  );
}
