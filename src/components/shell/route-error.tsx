"use client";

import { useEffect, useRef } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { errorReference } from "@/lib/error-reference";
import { Hallmark } from "./hallmark";

/**
 * The warm page an `error.tsx` shows when a route throws (RF-01A). It never shows the error's
 * message, which could carry private details; only the hashed `digest`, as a reference code. The
 * wording is the same wherever the error happened, so on a guest route it cannot tell a visitor
 * whether a link's token exists.
 *
 * `retry` re-fetches and re-renders the segment (Next 16). Focus moves to the heading so a keyboard
 * or screen-reader user lands on the message.
 */
export function RouteError({
  error,
  retry,
  homeHref,
  homeLabel,
  standalone,
  guest = false,
}: {
  error: unknown;
  retry: () => void;
  homeHref: string;
  homeLabel: string;
  /** No shell above it: draw the page's own main landmark and wordmark. */
  standalone: boolean;
  /** A guest route: say nothing that depends on who the visitor is or what the link holds. */
  guest?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const reference = errorReference(error);
  const body = (
    <div className="max-w-xl space-y-5" data-testid="route-error">
      {standalone && <Hallmark />}
      <h1
        ref={heading}
        tabIndex={-1}
        className="font-serif text-headline-mobile outline-none md:text-headline-lg"
      >
        {guest ? "We couldn’t open this page" : "Something went wrong on our side"}
      </h1>
      <p className="text-body-lg text-ink-muted">
        {guest
          ? "Please try again in a moment. If it keeps happening, open the link from your invitation again."
          : "This page didn’t load. Try again, or go back to Home."}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => retry()}>Try again</Button>
        <ButtonLink href={homeHref} variant="outline">
          {homeLabel}
        </ButtonLink>
      </div>
      {reference && (
        <p className="text-body-sm text-ink-muted">
          Reference code: <span className="font-semibold tabular-nums">{reference}</span>
        </p>
      )}
    </div>
  );
  if (!standalone) return <div className="py-6 md:py-10">{body}</div>;
  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center px-margin-mobile py-16"
    >
      {body}
    </main>
  );
}
