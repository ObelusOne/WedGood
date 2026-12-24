"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import type { ReactNode } from "react";
import { PageTemplate } from "@/components/shell/page-template";

/**
 * The event workspace's frame (RF-06C). Most tools are a list page under the event's full header.
 * A canvas tool (seating, for someone who can seat guests) gets the full width and, from 768px, a
 * one-line header instead, so the floor plan starts on the first screen; the event's facts and
 * details are one tab away. Phones keep the full header and the queue-first page. The open tool is read from the route, so the server layout stays shared.
 */
export function EventFrame({
  canvasTools,
  header,
  slimHeader,
  glance,
  switcher,
  children,
}: {
  /** Child route segments drawn as a canvas, such as ["seating"]. */
  canvasTools: readonly string[];
  header: ReactNode;
  slimHeader: ReactNode;
  /** The facts, conflicts, attention and details under the full header. */
  glance: ReactNode;
  switcher: ReactNode;
  children: ReactNode;
}) {
  const segment = useSelectedLayoutSegment() ?? "";
  const canvas = canvasTools.includes(segment);
  return (
    <PageTemplate
      kind={canvas ? "canvas" : "list"}
      testId="event-page"
      header={
        canvas ? (
          // Phones keep the full header (RD-05E: every tool opens with the time and replies in
          // view); from 768px a canvas tool gets the one-line header.
          <>
            <div className="md:hidden">{header}</div>
            <div className="hidden md:block">{slimHeader}</div>
          </>
        ) : (
          header
        )
      }
    >
      {canvas ? <div className="md:hidden">{glance}</div> : glance}
      {switcher}
      <div data-testid="event-panel">{children}</div>
    </PageTemplate>
  );
}
