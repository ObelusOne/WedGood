"use client";

import { CircleCheck } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { MoreDetails } from "@/components/ui/more-details";
import { CopyQuestionsButton } from "@/features/discover/still-to-ask-controls";

/** "See where": marks the words in the file (and opens it on a phone). */
export function SeeWhere({
  where,
  about,
  onShow,
}: {
  where: string | undefined;
  /** What it is about, for the accessible name ("See where the file says Date"). */
  about: string;
  onShow: (where: string) => void;
}) {
  if (!where) return null;
  return (
    <button
      type="button"
      aria-label={`See where the file says ${about}`}
      onClick={() => onShow(where)}
      className="-my-2.5 inline-flex min-h-11 items-center text-body-sm font-semibold text-action-emphasis underline underline-offset-4"
    >
      See where
    </button>
  );
}

/** A titled part of the card. */
export function CardSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-2 border-t border-border-hairline pt-5">
      <h3 id={id} className="text-label-lg font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Still to ask, as one line until opened: the questions and Copy. Nothing is sent. */
export function StillToAskFold({ name, questions }: { name: string; questions: string[] }) {
  if (questions.length === 0) return null;
  return (
    <MoreDetails
      label={`${questions.length} ${questions.length === 1 ? "thing" : "things"} to ask ${name || "them"}`}
      summary="Copy them into your reply. Nothing is sent from here."
    >
      <ol className="list-decimal space-y-1 pl-5 text-body-md">
        {questions.map((q) => (
          <li key={q}>{q}</li>
        ))}
      </ol>
      <CopyQuestionsButton text={questions.join("\n")} count={questions.length} />
    </MoreDetails>
  );
}

/** What a save would do, said as would: the prototype saves nothing. */
export function SavedPanel({
  title,
  children,
  nextHref,
  nextName,
  listHref,
  onBack,
}: {
  title: string;
  children: ReactNode;
  nextHref: string;
  nextName: string;
  listHref: string;
  onBack: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section
      aria-labelledby="new-look-saved"
      className="space-y-4 rounded-card border border-border-hairline bg-surface p-5 shadow-ambient-md"
      data-testid="new-look-saved"
    >
      <div className="flex items-start gap-3">
        <CircleCheck aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-action-secondary" />
        <h2
          id="new-look-saved"
          ref={heading}
          tabIndex={-1}
          className="text-title font-semibold outline-none"
        >
          {title}
        </h2>
      </div>
      <div className="space-y-2 text-body-md">{children}</div>
      <Badge sentence tone="info">
        Prototype: nothing was saved.
      </Badge>
      <div className="flex flex-wrap gap-3">
        <ButtonLink href={nextHref}>Next: {nextName}</ButtonLink>
        <Button type="button" variant="outline" onClick={onBack}>
          Go back to it
        </Button>
        <ButtonLink href={listHref} variant="quiet">
          All sample files
        </ButtonLink>
      </div>
    </section>
  );
}
