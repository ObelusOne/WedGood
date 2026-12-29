/**
 * Bulk import of venues and vendors from a spreadsheet (ADR-053). Pure: column matching, lenient
 * reading of the words people type into spreadsheets ("per person", "DJ", "Napa, CA"), row
 * validation, possible duplicates, the payload the database accepts, and the sample template.
 *
 * Every row goes through `parseCandidateInput`, the same rules as the Add form, so an imported
 * record can never hold something a typed one could not. Unknown stays null: a blank price,
 * capacity or availability is never stored as zero or a guess. Nothing here fetches a website or
 * looks an address up; imported records keep what the file says and are flagged when a location
 * needs a check. Photos are not read here: the search runs after the import, one record at a
 * time, from the person's open page, on the saved website or listing (`importPhotoSources`).
 */
import {
  EMPTY_PLACE,
  fieldsFromLine,
  fieldsFromParts,
  formatAddressLine,
  hasAnyPlace,
  type PlaceFields,
  type ReviewReason,
} from "@/domain/places/address";
import {
  EXAMPLE_PREFIX,
  EXAMPLE_ROW_WARNING,
  isExampleValue,
  sampleSheetRows,
  type ImportFieldGuide,
  type ImportSampleSheet,
} from "@/domain/imports/guide";
import { FIX_LIST_HEADING } from "@/domain/imports/review";
import { parseLookupUrl } from "@/domain/links/url";
import { countryFromText } from "@/domain/places/countries";
import { placeKey } from "@/domain/places/keys";
import { subdivisionLabel, subdivisionScheme } from "@/domain/places/subdivisions";
import {
  categoryLabel,
  VENDOR_CATEGORIES,
  type CandidateCategory,
  type CandidateKind,
  type PriceBasis,
} from "./categories";
import {
  MAX_NAME,
  MAX_NOTES,
  parseCandidateInput,
  type Availability,
  type CandidateField,
  type CandidateInput,
} from "./input";

// ---------------------------------------------------------------- fields

export const CANDIDATE_IMPORT_FIELDS = [
  "type",
  "name",
  "notes",
  "website",
  "listingUrl",
  "generalEmail",
  "contactName",
  "contactEmail",
  "location",
  "street",
  "locality",
  "subdivision",
  "postalCode",
  "country",
  "price",
  "priceBasis",
  "pricingDisplay",
  "availability",
  "seatedCapacity",
  "ceremonyCapacity",
  "maxGuests",
  "venueCategory",
  "airportMinutes",
] as const;
export type CandidateImportField = (typeof CANDIDATE_IMPORT_FIELDS)[number];

export const CANDIDATE_IMPORT_FIELD_LABELS: Record<CandidateImportField, string> = {
  type: "Type",
  name: "Name",
  notes: "Notes",
  website: "Website",
  listingUrl: "Listing link",
  generalEmail: "Email",
  contactName: "Contact name",
  contactEmail: "Contact email",
  location: "Location on one line",
  street: "Street address",
  locality: "City or town",
  subdivision: "State or region",
  postalCode: "Postal code",
  country: "Country",
  price: "Price",
  priceBasis: "Price is for",
  pricingDisplay: "Pricing notes",
  availability: "Availability",
  seatedCapacity: "Seated capacity",
  ceremonyCapacity: "Ceremony capacity",
  maxGuests: "Most guests allowed",
  venueCategory: "Venue category",
  airportMinutes: "Minutes from the airport",
};

/** How the column picker groups the fields. */
export const CANDIDATE_IMPORT_GROUPS: readonly {
  label: string;
  fields: readonly CandidateImportField[];
}[] = [
  { label: "Basics", fields: ["type", "name", "notes"] },
  {
    label: "Contact",
    fields: ["website", "listingUrl", "generalEmail", "contactName", "contactEmail"],
  },
  {
    label: "Location",
    fields: ["location", "street", "locality", "subdivision", "postalCode", "country"],
  },
  {
    label: "Price and availability",
    fields: ["price", "priceBasis", "pricingDisplay", "availability"],
  },
  {
    label: "Venues only",
    fields: ["seatedCapacity", "ceremonyCapacity", "maxGuests", "venueCategory", "airportMinutes"],
  },
];

const VENUE_ONLY: readonly CandidateImportField[] = [
  "seatedCapacity",
  "ceremonyCapacity",
  "maxGuests",
  "venueCategory",
  "airportMinutes",
];

/** Column index per field; absent means the field is not imported. */
export type CandidateColumnMapping = Partial<Record<CandidateImportField, number>>;

export type CandidateImportOptions = {
  /** The type for rows that don't say (or for every row, when no column holds the type). */
  defaultType: CandidateCategory | null;
  /** Columns with no field of their own, added to each record's notes as "Column: value". */
  keepInNotes: number[];
};

export const MAX_IMPORT_COLUMNS = 40;

// ---------------------------------------------------------------- reading spreadsheet words

const TYPE_WORDS: Record<string, CandidateCategory> = {
  venue: "venue",
  venues: "venue",
  "wedding venue": "venue",
  "reception venue": "venue",
  "ceremony venue": "venue",
  "event venue": "venue",
  photo: "photographer",
  photos: "photographer",
  photography: "photographer",
  photographers: "photographer",
  video: "videographer",
  videography: "videographer",
  videographers: "videographer",
  film: "videographer",
  filmmaker: "videographer",
  catering: "caterer",
  caterers: "caterer",
  food: "caterer",
  flowers: "florist",
  floral: "florist",
  florals: "florist",
  "floral design": "florist",
  florists: "florist",
  dj: "music",
  band: "music",
  "dj or band": "music",
  musician: "music",
  musicians: "music",
  entertainment: "music",
  "wedding planner": "planner",
  coordinator: "planner",
  "day of coordinator": "planner",
  planning: "planner",
  planners: "planner",
  cake: "bakery",
  cakes: "bakery",
  baker: "bakery",
  desserts: "bakery",
  dress: "attire",
  "wedding dress": "attire",
  bridal: "attire",
  suits: "attire",
  tuxedo: "attire",
  "hair and makeup": "beauty",
  "hair makeup": "beauty",
  makeup: "beauty",
  hair: "beauty",
  hmua: "beauty",
  rental: "rentals",
  "party rentals": "rentals",
  celebrant: "officiant",
  minister: "officiant",
  transport: "transportation",
  limo: "transportation",
  shuttle: "transportation",
  invitations: "stationery",
  stationer: "stationery",
  "something else": "other",
  misc: "other",
};
for (const c of VENDOR_CATEGORIES) {
  TYPE_WORDS[placeKey(c.value)] = c.value;
  TYPE_WORDS[placeKey(c.label)] = c.value;
}

/** A type from what someone typed: a category, its label or a common word ("DJ", "Flowers"). */
export function parseCandidateType(text: string): CandidateCategory | null | "invalid" {
  const key = placeKey(text);
  if (key === "") return null;
  return TYPE_WORDS[key] ?? "invalid";
}

const BASIS_WORDS: Record<string, PriceBasis> = {
  total: "total",
  "whole event": "total",
  "for the whole event": "total",
  event: "total",
  flat: "total",
  "flat fee": "total",
  package: "total",
  "per event": "total",
  "per guest": "per_guest",
  "per person": "per_guest",
  "per head": "per_guest",
  guest: "per_guest",
  person: "per_guest",
  pp: "per_guest",
};

/** "per person", "pp", "whole event"... as stored; "" stays blank; anything else is "invalid". */
export function parsePriceBasis(text: string): PriceBasis | "" | "invalid" {
  const key = placeKey(text);
  if (key === "") return "";
  return BASIS_WORDS[key] ?? "invalid";
}

const AVAILABILITY_WORDS: Record<string, Availability> = {
  available: "available",
  yes: "available",
  open: "available",
  limited: "limited",
  "limited availability": "limited",
  "some dates": "limited",
  unavailable: "unavailable",
  "not available": "unavailable",
  no: "unavailable",
};

/** "Available", "limited", "not available"; "" stays blank (not checked yet). */
export function parseImportAvailability(text: string): Availability | "" | "invalid" {
  const key = placeKey(text);
  if (key === "") return "";
  return AVAILABILITY_WORDS[key] ?? "invalid";
}

// ---------------------------------------------------------------- mapping

/** Header names we recognise, as place keys (lower case, punctuation as spaces). */
const HEADER_HINTS: Record<CandidateImportField, readonly string[]> = {
  type: ["type", "kind", "category", "vendor type", "service", "vendor category"],
  name: [
    "name",
    "business",
    "business name",
    "vendor",
    "vendor name",
    "venue",
    "venue name",
    "company",
  ],
  notes: ["notes", "note", "comments", "comment", "description"],
  website: ["website", "web", "site", "url", "web site", "homepage", "website url"],
  listingUrl: [
    "listing link",
    "listing",
    "listing url",
    "source",
    "source url",
    "link",
    "where found",
  ],
  generalEmail: ["email", "e mail", "email address", "general email"],
  contactName: ["contact name", "contact", "contact person", "point of contact"],
  contactEmail: ["contact email", "contact e mail"],
  location: ["location on one line", "location", "address", "full address", "place"],
  street: ["street address", "street", "address line 1", "address 1"],
  locality: ["city or town", "city", "town", "locality"],
  subdivision: ["state or region", "state", "province", "region", "state province"],
  postalCode: ["postal code", "zip", "zip code", "postcode", "postal"],
  country: ["country"],
  price: [
    "price",
    "cost",
    "estimate",
    "estimated cost",
    "starting price",
    "price estimate",
    "amount",
  ],
  priceBasis: ["price is for", "price basis", "basis", "pricing basis", "per"],
  pricingDisplay: ["pricing notes", "pricing", "price notes", "packages"],
  availability: ["availability", "available"],
  seatedCapacity: ["seated capacity", "capacity", "seated", "seats"],
  ceremonyCapacity: ["ceremony capacity", "ceremony"],
  maxGuests: ["most guests allowed", "max guests", "maximum guests", "guest limit", "max capacity"],
  venueCategory: ["venue category", "venue type"],
  airportMinutes: ["minutes from the airport", "airport minutes", "minutes to airport", "airport"],
};

/**
 * Suggests a mapping from header names. Each column is used once. Columns left over that have a
 * header and hold something are suggested for notes, so a "Phone" or "Instagram" column is kept
 * rather than silently dropped.
 */
export function guessCandidateMapping(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): { mapping: CandidateColumnMapping; keepInNotes: number[] } {
  const mapping: CandidateColumnMapping = {};
  const used = new Set<number>();
  const normalized = headers.map((h) => placeKey(h));
  for (const field of CANDIDATE_IMPORT_FIELDS) {
    const idx = normalized.findIndex((h, i) => !used.has(i) && HEADER_HINTS[field].includes(h));
    if (idx >= 0) {
      mapping[field] = idx;
      used.add(idx);
    }
  }
  // A fix list's "What to fix" column describes the old problems; it is never kept in notes.
  const keepInNotes = headers.flatMap((h, i) =>
    !used.has(i) &&
    h.trim() !== "" &&
    h.trim() !== FIX_LIST_HEADING &&
    rows.some((r) => (r[i] ?? "").trim() !== "")
      ? [i]
      : [],
  );
  return { mapping, keepInNotes };
}

/** A mapping is usable when each column has one job, a name column is chosen and a type is known. */
export function validateCandidateMapping(
  mapping: CandidateColumnMapping,
  options: CandidateImportOptions,
  columnCount: number,
): { ok: true } | { ok: false; error: string } {
  const seen = new Set<number>();
  const inRange = (idx: number) => Number.isInteger(idx) && idx >= 0 && idx < columnCount;
  for (const field of CANDIDATE_IMPORT_FIELDS) {
    const idx = mapping[field];
    if (idx === undefined) continue;
    if (!inRange(idx)) return { ok: false, error: "A chosen column doesn't exist in this file." };
    if (seen.has(idx)) return { ok: false, error: "Each column can go to one field only." };
    seen.add(idx);
  }
  for (const idx of options.keepInNotes) {
    if (!inRange(idx)) return { ok: false, error: "A chosen column doesn't exist in this file." };
    if (seen.has(idx)) return { ok: false, error: "Each column can go to one field only." };
    seen.add(idx);
  }
  if (mapping.name === undefined)
    return { ok: false, error: "Choose which column holds the name." };
  if (mapping.type === undefined && options.defaultType === null) {
    return {
      ok: false,
      error:
        "Say what's in this file: choose a column for the type, or pick one type for every row.",
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------- rows

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const oneLine = (v: string) => v.replace(CONTROL, "").replace(/\s+/g, " ").trim();

/** The location to store, worked out without any lookup (ADR-053). */
export type ImportPlace = {
  fields: PlaceFields;
  /** The one-line text other screens show (`candidates.location`). */
  location: string | null;
  source: "manual" | "location_text" | null;
  original: string | null;
  reviewReason: ReviewReason | null;
};

const NO_PLACE: ImportPlace = {
  fields: EMPTY_PLACE,
  location: null,
  source: null,
  original: null,
  reviewReason: null,
};

export type CandidateImportErrors = Partial<Record<CandidateImportField, string>>;

/** Which import field shows a `parseCandidateInput` error. */
const ERROR_FIELD: Partial<Record<CandidateField, CandidateImportField>> = {
  name: "name",
  category: "type",
  venueCategory: "venueCategory",
  sourceUrl: "listingUrl",
  street: "street",
  locality: "locality",
  subdivision: "subdivision",
  postalCode: "postalCode",
  country: "country",
  pricingDisplay: "pricingDisplay",
  price: "price",
  priceBasis: "priceBasis",
  notes: "notes",
  seatedCapacity: "seatedCapacity",
  ceremonyCapacity: "ceremonyCapacity",
  generalEmail: "generalEmail",
  contactName: "contactName",
  contactEmail: "contactEmail",
  contactWebsite: "website",
  maxGuests: "maxGuests",
  airportMinutes: "airportMinutes",
  availability: "availability",
};

/** People type "example.com" in spreadsheets; links get https:// so they can be checked. */
function withScheme(text: string): string {
  return text === "" || /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
}

type ReadPlace =
  | { ok: true; place: ImportPlace; warning: string | null }
  | { ok: false; errors: CandidateImportErrors };

/**
 * Separate address columns are read like a website's structured address (`fieldsFromParts`):
 * a country by name or code, a state or region of that country, and a U.S. state alone makes it
 * the U.S. A one-line location ("Napa, CA") is read by `fieldsFromLine`; text it cannot place is
 * kept as written and flagged for a check, never guessed.
 */
function readPlace(pick: (f: CandidateImportField) => string): ReadPlace {
  const street = oneLine(pick("street"));
  const locality = oneLine(pick("locality"));
  const subText = oneLine(pick("subdivision"));
  const postal = oneLine(pick("postalCode"));
  const countryText = oneLine(pick("country"));
  const line = oneLine(pick("location"));

  if (street || locality || subText || postal || countryText) {
    const errors: CandidateImportErrors = {};
    const country = countryText ? countryFromText(countryText) : null;
    if (countryText && !country) {
      errors.country = "We don't recognise that country. Use a name like Italy or a code like IT.";
    }
    const fields = fieldsFromParts({
      streetAddress: street,
      addressLocality: locality,
      addressRegion: subText,
      postalCode: postal,
      addressCountry: country?.code ?? "",
    });
    let warning: string | null = null;
    if (subText && !fields.subdivisionCode && !errors.country) {
      if (!fields.countryCode) {
        errors.subdivision = `Add a country so we know where “${subText}” is.`;
      } else if (subdivisionScheme(fields.countryCode)) {
        const label = subdivisionLabel(fields.countryCode).toLowerCase();
        errors.subdivision = `We don't recognise that ${label}. Use its name or its code.`;
      } else {
        warning = `We keep no list of regions for ${country?.name ?? "that country"}, so “${subText}” was left out.`;
      }
    }
    if (Object.keys(errors).length > 0) return { ok: false, errors };
    // Street, city and postal code keep exactly what was typed; length and format are checked
    // by parseCandidateInput with the rest of the row.
    const typed: PlaceFields = {
      street: street || null,
      locality: locality || null,
      postalCode: postal || null,
      countryCode: fields.countryCode,
      subdivisionCode: fields.subdivisionCode,
    };
    return {
      ok: true,
      warning,
      place: {
        fields: typed,
        location: formatAddressLine(typed),
        source: "manual",
        original: null,
        reviewReason: null,
      },
    };
  }

  if (line) {
    const fields = fieldsFromLine(line);
    const original = line.slice(0, 300);
    if (!hasAnyPlace(fields)) {
      return {
        ok: true,
        warning: "We couldn't read this location, so it's saved as written and marked to check.",
        place: {
          fields: EMPTY_PLACE,
          location: line.slice(0, 200),
          source: "location_text",
          original,
          reviewReason: "not_found",
        },
      };
    }
    const incomplete = !fields.locality || !fields.countryCode;
    return {
      ok: true,
      warning: incomplete
        ? "Part of this location couldn't be read, so it's marked to check."
        : null,
      place: {
        fields,
        location: formatAddressLine(fields),
        source: "location_text",
        original,
        reviewReason: incomplete ? "incomplete" : null,
      },
    };
  }
  return { ok: true, warning: null, place: NO_PLACE };
}

export type ExistingCandidate = {
  kind: CandidateKind;
  name: string;
  website: string | null;
};

/** Same name for duplicate checks: case, accents, punctuation and spacing ignored. */
export function candidateNameKey(name: string): string {
  return placeKey(name);
}

/** A website's host without "www.", for duplicate checks; null when it is not a link. */
export function websiteKey(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(withScheme(url.trim())).hostname.toLowerCase().replace(/^www\./, "");
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

export type CandidateRowStatus = "ready" | "duplicate" | "invalid";

export type CandidateImportRow = {
  /** 1-based line in the spreadsheet, counting the header as line 1. */
  line: number;
  status: CandidateRowStatus;
  /** The name as written, so a row that needs fixing can be found in the spreadsheet. */
  label: string;
  category: CandidateCategory | null;
  input: CandidateInput | null;
  place: ImportPlace;
  errors: CandidateImportErrors;
  /** Things the row imports without, said plainly ("Venue-only details were left out"). */
  warnings: string[];
  /** Why a row looks like a record already saved or an earlier row. */
  duplicateOf: string | null;
};

export type CandidateImportPreview = {
  rows: CandidateImportRow[];
  counts: { ready: number; duplicate: number; invalid: number };
};

/**
 * Validates every row. Rows that read cleanly are ready; a row with the same kind and name as a
 * saved record or an earlier row, or the same website, is a possible duplicate (left out unless
 * the person includes them); anything else needs fixing and is never stored.
 */
export function buildCandidatePreview(
  rows: readonly (readonly string[])[],
  headers: readonly string[],
  mapping: CandidateColumnMapping,
  options: CandidateImportOptions,
  existing: readonly ExistingCandidate[],
  currency: string,
): CandidateImportPreview {
  const seenName = new Map<string, string>();
  const seenSite = new Map<string, string>();
  const kindNoun = (k: CandidateKind) => (k === "venue" ? "venues" : "vendors");
  for (const c of existing) {
    const where = `“${c.name}”, already in your ${kindNoun(c.kind)}`;
    seenName.set(`${c.kind}:${candidateNameKey(c.name)}`, where);
    const site = websiteKey(c.website);
    if (site) seenSite.set(`${c.kind}:${site}`, where);
  }

  const out: CandidateImportRow[] = [];
  const counts = { ready: 0, duplicate: 0, invalid: 0 };
  rows.forEach((cells, i) => {
    const line = i + 2;
    const pick = (f: CandidateImportField): string => {
      const idx = mapping[f];
      return idx === undefined ? "" : (cells[idx] ?? "");
    };
    const label = oneLine(pick("name")).slice(0, MAX_NAME);
    const errors: CandidateImportErrors = {};
    const warnings: string[] = [];

    const typeText = oneLine(pick("type"));
    const parsedType = parseCandidateType(typeText);
    let category: CandidateCategory | null = null;
    if (parsedType === "invalid") {
      errors.type = `We don't know “${typeText.slice(0, 40)}”. Use Venue, or a vendor type like Photographer, Florist or Caterer.`;
    } else {
      category = parsedType ?? options.defaultType;
      if (category === null) errors.type = "Say what this is, like Venue or Photographer.";
    }
    const kind: CandidateKind = category === "venue" ? "venue" : "vendor";

    const basis = parsePriceBasis(pick("priceBasis"));
    if (basis === "invalid") errors.priceBasis = "Use “whole event” or “per guest”.";
    const availability = parseImportAvailability(pick("availability"));
    if (availability === "invalid") {
      errors.availability = "Use Available, Limited or Not available, or leave it blank.";
    }

    const placeRead = readPlace(pick);
    if (!placeRead.ok) Object.assign(errors, placeRead.errors);
    else if (placeRead.warning) warnings.push(placeRead.warning);

    // Notes, then any extra columns as "Column: value" lines.
    const noteParts = [pick("notes").trim()];
    for (const idx of options.keepInNotes) {
      const value = oneLine(cells[idx] ?? "");
      if (value) noteParts.push(`${oneLine(headers[idx] ?? "") || `Column ${idx + 1}`}: ${value}`);
    }
    const notes = noteParts.filter(Boolean).join("\n");

    if (category !== null && kind === "vendor") {
      const dropped = VENUE_ONLY.filter((f) => pick(f).trim() !== "");
      if (dropped.length > 0) {
        warnings.push(
          `${dropped.map((f) => CANDIDATE_IMPORT_FIELD_LABELS[f]).join(", ")} ${dropped.length === 1 ? "is" : "are"} for venues only, so ${dropped.length === 1 ? "it was" : "they were"} left out.`,
        );
      }
    }

    const place = placeRead.ok ? placeRead.place : NO_PLACE;
    const parsed = parseCandidateInput(kind, currency, {
      name: pick("name"),
      category: category ?? "",
      venueCategory: pick("venueCategory"),
      sourceUrl: withScheme(pick("listingUrl").trim()),
      street: place.fields.street ?? "",
      locality: place.fields.locality ?? "",
      subdivision: place.fields.subdivisionCode ?? "",
      postalCode: place.fields.postalCode ?? "",
      country: place.fields.countryCode ?? "",
      pricingDisplay: pick("pricingDisplay"),
      price: pick("price"),
      priceBasis: basis === "invalid" ? "" : basis,
      notes,
      seatedCapacity: pick("seatedCapacity"),
      ceremonyCapacity: pick("ceremonyCapacity"),
      generalEmail: pick("generalEmail"),
      contactName: pick("contactName"),
      contactEmail: pick("contactEmail"),
      contactWebsite: pick("website"),
      maxGuests: pick("maxGuests"),
      airportMinutes: pick("airportMinutes"),
      availability: availability === "invalid" ? "" : availability,
    });
    if (!parsed.ok) {
      for (const [field, message] of Object.entries(parsed.errors) as [CandidateField, string][]) {
        const target = ERROR_FIELD[field];
        if (!target) continue;
        // The type error from the form ("Choose what kind of vendor") is already said better.
        if (target === "type" && errors.type) continue;
        // A price without a basis: name the column people fill in.
        errors[target] ??=
          target === "priceBasis"
            ? "Add whether the price is for the whole event or per guest."
            : message;
      }
      if (parsed.errors.notes && pick("notes").trim().length <= MAX_NOTES) {
        errors.notes = `Notes and the extra columns kept in them come to more than ${MAX_NOTES.toLocaleString("en-US")} characters.`;
      }
    }

    if (Object.keys(errors).length > 0 || !parsed.ok || category === null) {
      counts.invalid++;
      out.push({
        line,
        status: "invalid",
        label,
        category,
        input: null,
        place,
        errors,
        warnings,
        duplicateOf: null,
      });
      return;
    }

    const input = parsed.value;
    if (isExampleValue(input.name)) warnings.push(EXAMPLE_ROW_WARNING);
    const nameKeyed = `${kind}:${candidateNameKey(input.name)}`;
    const site = websiteKey(input.contactWebsite);
    const siteKeyed = site ? `${kind}:${site}` : null;
    const dup =
      seenName.get(nameKeyed) ?? (siteKeyed ? seenSite.get(siteKeyed) : undefined) ?? null;
    if (!seenName.has(nameKeyed)) seenName.set(nameKeyed, `row ${line} in this file`);
    if (siteKeyed && !seenSite.has(siteKeyed)) seenSite.set(siteKeyed, `row ${line} in this file`);
    if (dup) counts.duplicate++;
    else counts.ready++;
    out.push({
      line,
      status: dup ? "duplicate" : "ready",
      label,
      category,
      input,
      place,
      errors: {},
      warnings,
      duplicateOf: dup,
    });
  });
  return { rows: out, counts };
}

/**
 * Where the photo search after an import looks, in order: the business's own website, then the
 * listing it was found on. Only links the link lookup would accept are kept, each once. The
 * server re-checks each address as it connects (ADR-029).
 */
export function importPhotoSources(links: {
  contactWebsite: string | null;
  sourceUrl: string | null;
}): URL[] {
  const out: URL[] = [];
  for (const link of [links.contactWebsite, links.sourceUrl]) {
    if (!link) continue;
    const checked = parseLookupUrl(link);
    if (checked.ok && !out.some((u) => u.href === checked.url.href)) out.push(checked.url);
  }
  return out;
}

/** Whether an importable row has a website or listing the photo search could read. */
export function hasPhotoSource(row: CandidateImportRow): boolean {
  return row.input !== null && importPhotoSources(row.input).length > 0;
}

/** Rows to store: ready always; possible duplicates only when the person chose to include them. */
export function candidateRowsToCommit(
  preview: CandidateImportPreview,
  includeDuplicates: boolean,
): CandidateImportRow[] {
  return preview.rows.filter(
    (r) => r.input && (r.status === "ready" || (includeDuplicates && r.status === "duplicate")),
  );
}

/** How many venues and vendors a set of rows adds. */
export function countByKind(rows: readonly { category: CandidateCategory | null }[]) {
  let venues = 0;
  let vendors = 0;
  for (const r of rows) {
    if (r.category === "venue") venues++;
    else if (r.category) vendors++;
  }
  return { venues, vendors };
}

/** "12 venues and 3 vendors", "1 vendor". */
export function kindCountText(counts: { venues: number; vendors: number }): string {
  const parts = [
    counts.venues > 0 && `${counts.venues} ${counts.venues === 1 ? "venue" : "venues"}`,
    counts.vendors > 0 && `${counts.vendors} ${counts.vendors === 1 ? "vendor" : "vendors"}`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" and ") : "nothing";
}

/**
 * The JSON object per row that `import_candidates` accepts. Keys match the database's argument
 * names; only known values are sent, so unknown stays null. The database re-checks everything.
 */
export function toCandidateImportPayload(row: CandidateImportRow): Record<string, string | number> {
  const v = row.input;
  if (!v) throw new Error("Only valid rows have a payload.");
  const p = row.place;
  const kind: CandidateKind = v.category === "venue" ? "venue" : "vendor";
  const out: Record<string, string | number | null> = {
    kind,
    category: v.category,
    name: v.name,
    source_url: v.sourceUrl,
    location: p.location,
    pricing_display: v.pricingDisplay,
    price_minor: v.priceMinor,
    price_basis: v.priceBasis,
    notes: v.notes,
    seated_capacity: v.seatedCapacity,
    ceremony_capacity: v.ceremonyCapacity,
    general_email: v.generalEmail,
    contact_name: v.contactName,
    contact_email: v.contactEmail,
    contact_website: v.contactWebsite,
    max_guests: v.maxGuests,
    airport_minutes: v.airportMinutes,
    availability: v.availability,
    venue_category: v.venueCategory,
    country_code: p.fields.countryCode,
    subdivision_code: p.fields.subdivisionCode,
    locality_name: p.fields.locality,
    street_address: p.fields.street,
    postal_code: p.fields.postalCode,
    address_source: p.source,
    address_original: p.original,
    address_review_reason: p.reviewReason,
  };
  return Object.fromEntries(
    Object.entries(out).filter((e): e is [string, string | number] => e[1] !== null),
  );
}

/** A short line for the review list: type, place and price as the file gave them. */
export function rowSummary(
  row: CandidateImportRow,
  currencyLabel: (minor: number) => string,
): string {
  const v = row.input;
  const bits = [
    row.category ? categoryLabel(row.category) : null,
    row.place.location,
    v?.priceMinor != null
      ? `${currencyLabel(v.priceMinor)}${v.priceBasis === "per_guest" ? " per guest" : ""}`
      : null,
  ];
  return bits.filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------- template

/** The template's columns, in order. Each header is one `guessCandidateMapping` recognises. */
export const TEMPLATE_COLUMNS: readonly CandidateImportField[] = [
  "type",
  "name",
  "website",
  "generalEmail",
  "contactName",
  "contactEmail",
  "street",
  "locality",
  "subdivision",
  "postalCode",
  "country",
  "price",
  "priceBasis",
  "pricingDisplay",
  "seatedCapacity",
  "ceremonyCapacity",
  "maxGuests",
  "availability",
  "notes",
];

type TemplateRow = Partial<Record<CandidateImportField, string>>;

/** Fictional examples, labelled as such, that show each kind of value the import reads. */
const TEMPLATE_EXAMPLES: readonly TemplateRow[] = [
  {
    type: "Venue",
    name: `${EXAMPLE_PREFIX} Willow Creek Barn`,
    website: "willowcreekbarn.example",
    generalEmail: "events@willowcreekbarn.example",
    contactName: "Jordan Lee",
    contactEmail: "jordan@willowcreekbarn.example",
    street: "1200 Orchard Road",
    locality: "Healdsburg",
    subdivision: "CA",
    postalCode: "95448",
    country: "United States",
    price: "18500",
    priceBasis: "Whole event",
    pricingDisplay: "Saturday rate; Fridays from 14,000",
    seatedCapacity: "180",
    ceremonyCapacity: "220",
    maxGuests: "200",
    availability: "Available",
    notes: "Toured in spring. Loved the orchard ceremony spot.",
  },
  {
    type: "Venue",
    name: `${EXAMPLE_PREFIX} The Glasshouse Loft`,
    website: "https://glasshouseloft.example",
    locality: "Chicago",
    subdivision: "Illinois",
    country: "US",
    price: "145",
    priceBasis: "Per guest",
    seatedCapacity: "120",
    availability: "Limited",
  },
  {
    type: "Photographer",
    name: `${EXAMPLE_PREFIX} Golden Hour Studio`,
    website: "goldenhourstudio.example",
    generalEmail: "hello@goldenhourstudio.example",
    locality: "Austin",
    subdivision: "TX",
    country: "US",
    price: "4200",
    priceBasis: "Whole event",
    pricingDisplay: "8 hours, second shooter included",
    availability: "Available",
  },
  {
    type: "Florist",
    name: `${EXAMPLE_PREFIX} Petal & Stem`,
    generalEmail: "studio@petalandstem.example",
    contactName: "Sam Rivera",
    locality: "Portland",
    subdivision: "Oregon",
    country: "United States",
    notes: "Asked for a quote on centerpieces.",
  },
  {
    type: "Music (DJ or band)",
    name: `${EXAMPLE_PREFIX} Midnight Avenue Band`,
    website: "midnightavenue.example",
    price: "6500",
    priceBasis: "Whole event",
    availability: "Not available",
  },
  {
    type: "Caterer",
    name: `${EXAMPLE_PREFIX} Harvest Table Catering`,
    locality: "Florence",
    subdivision: "Tuscany",
    country: "Italy",
    price: "95",
    priceBasis: "Per guest",
  },
];

/** Header row then example rows, ready for `toCsv`. */
export function candidateImportTemplate(): string[][] {
  return sampleSheetRows(CANDIDATE_SAMPLE_SHEET, CANDIDATE_IMPORT_FIELD_LABELS);
}

/** The sample sheet the import page offers to download or preview (ADR-053, ADR-079). */
export const CANDIDATE_SAMPLE_SHEET: ImportSampleSheet<CandidateImportField> = {
  fileName: "venues-and-vendors-template.csv",
  columns: TEMPLATE_COLUMNS,
  rows: TEMPLATE_EXAMPLES,
};

const VENDOR_TYPE_LIST = VENDOR_CATEGORIES.filter((c) => c.value !== "other")
  .map((c) => c.label)
  .join(", ");

const GROUP_OF = Object.fromEntries(
  CANDIDATE_IMPORT_GROUPS.flatMap((g) => g.fields.map((f) => [f, g.label])),
) as Record<CandidateImportField, string>;

type GuideEntry = Omit<ImportFieldGuide<CandidateImportField>, "label" | "group">;

/**
 * What each column is and what it accepts (ADR-079), in the column picker's groups. `currency` is
 * the wedding's, which prices are read in.
 */
export function candidateImportGuide(currency: string): ImportFieldGuide<CandidateImportField>[] {
  const entries: GuideEntry[] = [
    {
      field: "type",
      required: "Required, unless you choose one type for every row",
      description: "Whether this is a venue, or what the vendor does.",
      accepts: `Venue, or a vendor type: ${VENDOR_TYPE_LIST}, or Something else. Everyday words like DJ, Flowers or Cake also work.`,
      examples: ["Venue", "Photographer", "DJ"],
    },
    {
      field: "name",
      required: "Required",
      description: "The business name, as you'd look it up.",
      accepts: `Up to ${MAX_NAME} characters.`,
      examples: ["Willow Creek Barn"],
    },
    {
      field: "notes",
      description: "Anything else you want to remember about them.",
      accepts: `Any text up to ${MAX_NOTES.toLocaleString("en-US")} characters. Line breaks are kept.`,
      examples: ["Toured in spring. Loved the orchard."],
    },
    {
      field: "website",
      description:
        "Their own website. Saved as a link; it isn't visited unless you look for photos.",
      accepts: "A web address. “example.com” is fine without https://.",
      examples: ["willowcreekbarn.com", "https://goldenhour.studio"],
    },
    {
      field: "listingUrl",
      description: "Where you found them, such as a directory or review page.",
      accepts: "A web address.",
      examples: ["https://directory.example/willow-creek"],
    },
    {
      field: "generalEmail",
      description: "Their main inbox. Nothing is sent by importing.",
      accepts: "One email address.",
      examples: ["events@willowcreekbarn.com"],
    },
    {
      field: "contactName",
      description: "The person you're talking to there.",
      accepts: "Any name.",
      examples: ["Jordan Lee"],
    },
    {
      field: "contactEmail",
      description: "That person's own email address.",
      accepts: "One email address.",
      examples: ["jordan@willowcreekbarn.com"],
    },
    {
      field: "location",
      description:
        "The whole address on one line, if your sheet doesn't split it into columns. Separate address columns are used instead when you have them.",
      accepts:
        "A place as you'd write it. What can't be read is saved as written and marked to check, never guessed.",
      examples: ["Napa, CA", "Florence, Italy"],
    },
    {
      field: "street",
      description: "The street address.",
      accepts: "Any text. Optional, like the rest of the address.",
      examples: ["1200 Orchard Road"],
    },
    {
      field: "locality",
      description: "The city or town.",
      accepts: "Any text.",
      examples: ["Healdsburg"],
    },
    {
      field: "subdivision",
      description: "The state, province or region.",
      accepts: "A name or a code. Add a country so it can be read.",
      examples: ["California", "CA", "Tuscany"],
    },
    {
      field: "postalCode",
      description: "The ZIP or postal code.",
      accepts: "Any code.",
      examples: ["95448", "SW1A 1AA"],
    },
    {
      field: "country",
      description: "The country.",
      accepts: "A name or a two-letter code.",
      examples: ["United States", "US", "Italy", "IT"],
    },
    {
      field: "price",
      description: `Their price or your estimate, in ${currency}. Blank means unknown, never zero.`,
      accepts: "A number. Commas and a decimal point are fine; no currency symbol needed.",
      examples: ["8500", "8,500.50"],
    },
    {
      field: "priceBasis",
      description: "Whether the price is for the whole event or for each guest.",
      accepts:
        "Whole event or Per guest. “Per person” and “flat fee” also work. Needed with a price.",
      examples: ["Whole event", "Per guest"],
    },
    {
      field: "pricingDisplay",
      description: "Anything about the price worth keeping, such as packages or minimums.",
      accepts: "Any text.",
      examples: ["Saturday rate; Fridays from 14,000"],
    },
    {
      field: "availability",
      description: "Whether they're free on your date, if you've asked.",
      accepts: "Available, Limited or Not available. Blank means not checked yet.",
      examples: ["Available", "Limited", "Not available"],
    },
    {
      field: "seatedCapacity",
      description: "Venues only. How many guests can sit down to eat.",
      accepts: "A whole number.",
      examples: ["180"],
    },
    {
      field: "ceremonyCapacity",
      description: "Venues only. How many guests fit for the ceremony.",
      accepts: "A whole number.",
      examples: ["220"],
    },
    {
      field: "maxGuests",
      description: "Venues only. The most guests they allow at all.",
      accepts: "A whole number.",
      examples: ["200"],
    },
    {
      field: "venueCategory",
      description: "Venues only. Your own word for the kind of place.",
      accepts: "Up to 60 characters on one line.",
      examples: ["Barn", "Rooftop", "Vineyard"],
    },
    {
      field: "airportMinutes",
      description: "Venues only. Roughly how long guests drive from the nearest major airport.",
      accepts: "A whole number of minutes, from 0 to 1,440.",
      examples: ["45"],
    },
  ];
  return entries.map((e) => ({
    ...e,
    label: CANDIDATE_IMPORT_FIELD_LABELS[e.field],
    group: GROUP_OF[e.field],
  }));
}
