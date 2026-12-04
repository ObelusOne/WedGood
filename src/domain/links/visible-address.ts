import { subdivisionFromText } from "@/domain/places/subdivisions";
import { dedupeAddresses, type ExtractedAddress } from "./extract";

// Require a numbered street, a street suffix, a city, and a recognized state or
// province paired with the right postal format. Block breaks allow stacked address lines.
const SEPARATOR = String.raw` *(?:[,•] *)+`;
const STREET = String.raw`\d{1,6}[A-Z]? [\p{L}\d .’'#-]{1,80}? (?:avenue|ave|street|st|road|rd|boulevard|blvd|drive|dr|lane|ln|court|ct|circle|cir|way|place|pl|parkway|pkwy|highway|hwy|terrace|ter|trail|trl|crescent|cres)\.?(?: [NSEW]{1,2})?`;
const POSTAL = String.raw`\d{5}(?:-\d{4})?|[A-Z]\d[A-Z] ?\d[A-Z]\d`;
const ADDRESS = new RegExp(
  String.raw`\b(?<street>${STREET})${SEPARATOR}(?<city>\p{L}[\p{L}\p{M} .’'-]{0,55}?)${SEPARATOR}(?<region>[A-Z]{2})(?: +|${SEPARATOR})(?<postal>${POSTAL})(?![\p{L}\d-])`,
  "giu",
);
const MAILING =
  /(?:mail(?:ing)?|billing|postal|corporate|head[ -]?(?:office|quarters)|\bhq)\s*(?:address)?[\s:•,-]*$/i;

export function visibleAddresses(text: string): ExtractedAddress[] {
  const found: ExtractedAddress[] = [];
  for (const match of text.matchAll(ADDRESS)) {
    const { street, city, region, postal } = match.groups ?? {};
    if (!street || !city || !region || !postal || region !== region.toUpperCase()) continue;
    const country = /^\d/.test(postal) ? "US" : "CA";
    if (!subdivisionFromText(country, region)) continue;
    const prefix = text.slice(Math.max(0, match.index - 60), match.index);
    found.push({
      kind: "business",
      mailing: MAILING.test(prefix),
      text: match[0].replace(/ *•+ */g, ", ").replace(/(?:,\s*){2,}/g, ", "),
      parts: {
        streetAddress: street,
        addressLocality: city.trim(),
        addressRegion: region,
        postalCode: postal.toUpperCase().replace(/^([A-Z]\d[A-Z]) ?(?=\d)/, "$1 "),
        addressCountry: country,
      },
    });
  }
  // Preserve a physical occurrence when the same address also appears under a mailing label.
  return dedupeAddresses(found.sort((a, b) => Number(a.mailing) - Number(b.mailing))).slice(0, 8);
}
