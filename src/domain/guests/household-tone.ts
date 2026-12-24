/**
 * Household colours (RF-07A). A household's guests share one avatar colour, taken from a fixed
 * palette of six, so a family reads as one block in a long list. Colours go out in the order the
 * households are listed, so neighbours always differ, and two people in the same household always
 * match.
 *
 * Colour is never the only cue: the household's name heads its group and the guest's name sits
 * beside the avatar. The palette lives in `styles/tokens.css` (`--color-household-N-bg/fg`) and is
 * contrast-tested there.
 */
export const HOUSEHOLD_TONES = [1, 2, 3, 4, 5, 6] as const;
export type HouseholdTone = (typeof HOUSEHOLD_TONES)[number];

/**
 * Full class names, so Tailwind sees each one. Keep this table beside the palette; a test checks
 * that every tone has a pair in the tokens.
 */
export const HOUSEHOLD_TONE_CLASSES: Record<HouseholdTone, string> = {
  1: "bg-household-1-bg text-household-1-fg",
  2: "bg-household-2-bg text-household-2-fg",
  3: "bg-household-3-bg text-household-3-fg",
  4: "bg-household-4-bg text-household-4-fg",
  5: "bg-household-5-bg text-household-5-fg",
  6: "bg-household-6-bg text-household-6-fg",
};

/**
 * Tones for households, given in the order the list shows them (by name). Each takes the next
 * colour in the palette, so neighbouring households always differ and a family reads as one block;
 * past six they cycle. Pass every household, not only the visible ones, so a filter or a search
 * never changes anyone's colour. A household added or renamed can move the colours after it.
 */
export function householdTones(orderedIds: readonly string[]): Map<string, HouseholdTone> {
  return new Map(orderedIds.map((id, i) => [id, HOUSEHOLD_TONES[i % HOUSEHOLD_TONES.length]!]));
}
