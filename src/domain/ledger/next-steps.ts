/**
 * "What's next" after a booking (FLOW-2, ADR-050): the few things that usually follow signing,
 * derived from real data, so each disappears once done. Pure; the page renders the actions.
 */

export type NextStep =
  | { key: "deposit"; title: string; detail: string }
  | { key: "contract"; title: string; detail: string }
  | { key: "place"; title: string; detail: string; eventId: string }
  | { key: "add-events"; title: string; detail: string }
  | { key: "works-at"; title: string; detail: string }
  | {
      key: "next-kind";
      title: string;
      detail: string;
      kind: "venue" | "vendor";
      category: string | null;
    };

export type NextStepInput = {
  vendorName: string;
  kind: "venue" | "vendor" | null;
  /** Any payment that still counts (not entered by mistake). */
  hasLivePayment: boolean;
  /** A contract is kept with this booking or its vendor. */
  hasContract: boolean;
  /** Documents can be uploaded on this server and by this member. */
  canKeepFiles: boolean;
  /** Events (venues only): every event, and the venue each is held at, if any. */
  events: readonly { id: string; name: string; venueId: string | null }[];
  venueId: string | null;
  /** Vendors only: events the vendor is linked to. */
  vendorEventCount: number;
  /** The first kind still to choose on My team, if any. */
  nextOpen: { label: string; kind: "venue" | "vendor"; category: string | null } | null;
};

/** At most this many "make it the place for" steps; the event page handles the rest. */
const MAX_PLACES = 3;

export function nextSteps(input: NextStepInput): NextStep[] {
  const steps: NextStep[] = [];
  if (!input.hasLivePayment) {
    steps.push({
      key: "deposit",
      title: "Record your deposit",
      detail: `If you've paid ${input.vendorName} anything, record it so your budget shows it as paid.`,
    });
  }
  if (!input.hasContract && input.canKeepFiles) {
    steps.push({
      key: "contract",
      title: "Keep the contract here",
      detail: "Upload the signed contract so it's with the booking when you need it.",
    });
  }
  if (input.kind === "venue") {
    if (input.events.length === 0) {
      steps.push({
        key: "add-events",
        title: "Add your events",
        detail: "Add the ceremony, reception and any others, then hold them here.",
      });
    } else {
      input.events
        .filter((e) => e.venueId === null)
        .slice(0, MAX_PLACES)
        .forEach((e) =>
          steps.push({
            key: "place",
            title: `Make it the place for ${e.name}`,
            detail: `${e.name} doesn't have a place yet.`,
            eventId: e.id,
          }),
        );
    }
  }
  if (input.kind === "vendor" && input.vendorEventCount === 0 && input.events.length > 0) {
    steps.push({
      key: "works-at",
      title: "Say which events they work at",
      detail: "So they appear on those events and in the day-of plans.",
    });
  }
  if (input.nextOpen) {
    steps.push({
      key: "next-kind",
      title: `Next to choose: ${input.nextOpen.label}`,
      detail: "Compare your options when you're ready.",
      kind: input.nextOpen.kind,
      category: input.nextOpen.category,
    });
  }
  return steps;
}
