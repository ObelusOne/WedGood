"use client";

import { RecordActions, type RecordAction } from "@/components/ui/record-actions";

/** A command on a booking: opens a tray holding a form the page rendered, or goes to a page. */
export type BookingAction = RecordAction;

/**
 * The next action and "More actions for [booking]" beside a booking's name (RD-06A,
 * docs/04-UX-FLOWS.md "Action placement"). The page decides which commands this member may use
 * (`domain/ledger/booking-header.ts`); with none, nothing renders.
 */
export function BookingActions({
  name,
  primary,
  groups,
}: {
  name: string;
  primary: BookingAction | null;
  groups: readonly (readonly BookingAction[])[];
}) {
  return <RecordActions name={name} primary={primary} groups={groups} testId="booking-actions" />;
}
