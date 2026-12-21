/**
 * How many guests a venue can take (ADR-036 amendment, 2026-12-18). A venue may record a seated
 * capacity and the most guests it allows; the lower of the two is the real limit, because a larger
 * seat count never lifts a guest limit. Unknown figures are left out, never guessed. When the venue
 * seats more than it allows, the two figures disagree and one of them needs checking.
 */
export type GuestLimit = {
  /** The binding number, or null when neither figure is known. */
  limit: number | null;
  /** Which figure sets the limit: the seated capacity or the most guests allowed. */
  source: "seated" | "max" | null;
  /** Seats more than it allows. */
  conflict: boolean;
};

export function guestLimit(input: {
  seatedCapacity: number | null;
  maxGuests?: number | null | undefined;
}): GuestLimit {
  const seated = input.seatedCapacity;
  const max = input.maxGuests ?? null;
  if (seated !== null && max !== null) {
    return seated <= max
      ? { limit: seated, source: "seated", conflict: false }
      : { limit: max, source: "max", conflict: true };
  }
  if (seated !== null) return { limit: seated, source: "seated", conflict: false };
  if (max !== null) return { limit: max, source: "max", conflict: false };
  return { limit: null, source: null, conflict: false };
}
