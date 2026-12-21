/**
 * How an event is told to a guest on the RSVP pages and in their calendar file (RF-03A, RF-03C).
 * Pure. Everything here comes from the invitation's own event view: its name, date, start time and
 * place. Nothing private reaches it.
 */

export type GuestPlace = { name: string; address: string | null };

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "6:00 pm" for "18:00"; null when there is no valid time, so a bad value is never shown. */
export function clockLabel(startTime: string | null | undefined): string | null {
  const m = startTime ? CLOCK.exec(startTime) : null;
  if (!m) return null;
  const hour = Number(m[1]);
  const suffix = hour >= 12 ? "pm" : "am";
  return `${hour % 12 === 0 ? 12 : hour % 12}:${m[2]} ${suffix}`;
}

/** The place as one line: "Garden House, 12 Elm Street". */
export function placeLine(place: GuestPlace | null | undefined): string | null {
  if (!place) return null;
  return place.address ? `${place.name}, ${place.address}` : place.name;
}

/**
 * A plain Maps search link for the place. Only the place's own name and address are put in the
 * link, never a token or anything about the guest.
 */
export function mapsUrl(place: GuestPlace | null | undefined): string | null {
  const line = placeLine(place);
  if (!line) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(line)}`;
}

/**
 * The title of an RSVP page: the couple's names ("Ada & Bo") when both are set, otherwise the
 * wedding's own name. Never a guess: one name alone is not shown as if it were a couple.
 */
export function coupleTitle(
  weddingName: string,
  partnerOne: string | null | undefined,
  partnerTwo: string | null | undefined,
): string {
  const one = partnerOne?.trim() ?? "";
  const two = partnerTwo?.trim() ?? "";
  return one !== "" && two !== "" ? `${one} & ${two}` : weddingName;
}

/**
 * What the confirmation tells a guest, from their own answers: coming to at least one event, not
 * coming to any they answered, or (nothing answered yet) a plain thank-you.
 */
export type ConfirmationTone = "coming" | "declined" | "thanks";
export function confirmationTone(
  answers: readonly ("accepted" | "declined" | "pending" | null)[],
): ConfirmationTone {
  if (answers.includes("accepted")) return "coming";
  return answers.includes("declined") ? "declined" : "thanks";
}

export const GUEST_TITLE_MAX = 80;

/**
 * The title the couple types for their guest pages. Blank means "use the default" (the couple's
 * names, else the wedding's name), stored as nothing, so a wedding that clears the field goes back
 * to following its partner names.
 */
export function parseGuestTitle(
  raw: string | null | undefined,
): { ok: true; value: string | null } | { ok: false; message: string } {
  const value = (raw ?? "").replace(/\s+/g, " ").trim();
  if (value.length > GUEST_TITLE_MAX) {
    return { ok: false, message: `Use ${GUEST_TITLE_MAX} characters or fewer.` };
  }
  return { ok: true, value: value === "" ? null : value };
}
