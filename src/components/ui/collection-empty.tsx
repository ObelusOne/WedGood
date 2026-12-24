import Link from "next/link";
import type { ReactNode } from "react";
import { Card } from "./card";

const link =
  "inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4";

/**
 * What a collection shows with nothing to list. Two different situations, so two different messages
 * (RF-05C):
 *
 * - `none`: there are no records here yet (or none in this scope). It says what is missing, adds
 *   one line of help, and offers one way forward. `action` is that one action, passed only to a
 *   person who may take it; anyone else gets a `help` line that says what will appear here, never
 *   a disabled button.
 * - `no-matches`: records exist but the search and filters hide them all. Say what is applied and
 *   offer Clear filters, a real link that keeps the view, sort and scope.
 */
export function CollectionEmpty(
  props:
    | {
        kind: "none";
        title: string;
        /** One line: what goes here, or, for a viewer, what will appear here. */
        help?: ReactNode;
        /** The single way forward (a button or link). Leave it out for someone who cannot act. */
        action?: ReactNode;
        /** Render the title as a heading of this level instead of a paragraph. */
        headingLevel?: 2 | 3;
        /** "plain" drops the box, for an empty section that already sits inside a card. */
        variant?: "card" | "plain";
        /** Anything beyond the help line. Prefer `help` and `action`. */
        children?: ReactNode;
        testId?: string;
      }
    | {
        kind: "no-matches";
        title: string;
        /** The criteria in force, such as "“kit”, Children". */
        criteria: readonly string[];
        clearHref: string;
        testId?: string;
      },
) {
  const titleClass = "text-body-md font-semibold text-ink";
  const Heading = props.kind === "none" && props.headingLevel === 3 ? "h3" : "h2";
  const plain = props.kind === "none" && props.variant === "plain";
  const Frame = plain ? "div" : Card;
  return (
    <Frame data-testid={props.testId} data-empty={props.kind} className="space-y-2">
      {props.kind === "none" && props.headingLevel ? (
        <Heading className={titleClass}>{props.title}</Heading>
      ) : (
        <p className={titleClass}>{props.title}</p>
      )}
      {props.kind === "none" ? (
        <>
          {props.help && <p className="text-body-md text-ink-muted">{props.help}</p>}
          {props.children && <div className="text-body-md text-ink-muted">{props.children}</div>}
          {props.action && (
            <div className="flex flex-wrap items-center gap-2 pt-1">{props.action}</div>
          )}
        </>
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
    </Frame>
  );
}
