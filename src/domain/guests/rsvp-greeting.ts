/**
 * How the RSVP pages greet the people on an invitation (RF-03A). Pure. It uses only names the
 * guest projection already returns for this invitation, so it adds nothing to what a link reveals.
 */

type Person = { name: string; isPlusOne?: boolean; personKey?: string };

const TITLES = new Set(["mr", "mrs", "ms", "mx", "miss", "dr", "prof", "sir", "dame", "rev"]);

/** "Ada" from "Ada Lovelace", and from "Dr. Ada Lovelace". A single word is kept whole. */
export function firstNameOf(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  const first = parts.find(
    (p, i) => i === parts.length - 1 || !TITLES.has(p.replace(/\.$/, "").toLowerCase()),
  );
  return first ?? "";
}

const MAX_NAMED = 4;

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * "Ada and Bo", "Ada, Bo and Cy". Guests a household added themselves are left out (the invitation
 * is for the people the couple invited). Two people who share a first name are told apart by their
 * full names. More than four are named as "Ada, Bo, Cy, Di and 2 others". Null when no usable name
 * is left, so the caller falls back to the household's own name.
 */
export function greetingNames(people: readonly Person[]): string | null {
  const seen = new Set<string>();
  const invited: string[] = [];
  for (const p of people) {
    if (p.isPlusOne) continue;
    const key = p.personKey ?? p.name;
    if (seen.has(key)) continue;
    seen.add(key);
    if (p.name.trim() !== "") invited.push(p.name.trim().replace(/\s+/g, " "));
  }
  if (invited.length === 0) return null;
  const firsts = invited.map(firstNameOf);
  const counts = new Map<string, number>();
  for (const f of firsts) counts.set(f.toLowerCase(), (counts.get(f.toLowerCase()) ?? 0) + 1);
  const shown = invited.map((full, i) =>
    (counts.get(firsts[i]!.toLowerCase()) ?? 0) > 1 ? full : firsts[i]!,
  );
  if (shown.some((n) => n === "")) return null;
  if (shown.length <= MAX_NAMED) return joinNames(shown);
  const rest = shown.length - MAX_NAMED;
  return `${shown.slice(0, MAX_NAMED).join(", ")} and ${rest} ${rest === 1 ? "other" : "others"}`;
}

/** "Welcome, Ada and Bo", or "Welcome, The Examples" when no first names can be used. */
export function welcomeLine(people: readonly Person[], householdLabel: string): string {
  return `Welcome, ${greetingNames(people) ?? householdLabel}`;
}
