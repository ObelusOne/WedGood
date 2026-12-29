/**
 * Pure guest input normalization, CSV column mapping, validation and duplicate detection
 * (docs/07-DOMAIN-RULES.md "Invitations and guests"). The same validation backs manual entry and
 * import so the rules live in one place; the database re-checks every limit.
 *
 * Guests are identified by id, never by name. Matching on name or email only ever produces a
 * "possible duplicate" the user decides on; it never silently merges or drops a person.
 */

import {
  EXAMPLE_ROW_WARNING,
  isExampleValue,
  type ImportFieldGuide,
  type ImportSampleSheet,
} from "@/domain/imports/guide";
import { PRIORITY_LABELS, type Priority } from "./priority";

/** In the order the import's "Match your columns" step shows them. */
export const IMPORT_FIELDS = [
  "fullName",
  "firstName",
  "lastName",
  "household",
  "ageGroup",
  "priority",
  "side",
  "email",
  "phone",
  "tags",
  "dietary",
  "accessibility",
  "notes",
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
  fullName: "Full name",
  firstName: "First name",
  lastName: "Last name",
  email: "Email",
  phone: "Phone",
  household: "Household",
  ageGroup: "Age or adult/child",
  priority: "Priority",
  side: "Side",
  tags: "Tags",
  dietary: "Dietary needs or allergies (private)",
  accessibility: "Accessibility needs (private)",
  notes: "Private notes",
};

/** The fields only people who can see guests' private details may import (ADR-030). */
export const PRIVATE_IMPORT_FIELDS = ["dietary", "accessibility", "notes"] as const;
export const mapsPrivateFields = (mapping: ColumnMapping): boolean =>
  PRIVATE_IMPORT_FIELDS.some((f) => mapping[f] !== undefined);

/** Column index per field; absent means "don't import". */
export type ColumnMapping = Partial<Record<ImportField, number>>;

export const GUEST_LIMITS = {
  name: 120,
  email: 254,
  household: 120,
  tag: 30,
  tags: 10,
  privateText: 500,
  maxActiveGuests: 2000,
} as const;

export type AgeGroup = "adult" | "child";

export type GuestInput = {
  fullName: string;
  email: string | null;
  phone: string | null;
  household: string | null;
  tags: string[];
  ageGroup: AgeGroup | null;
  /** A priority tier from an import (ADR-073); manual entry sets it from the guest's page. */
  priority: Priority | null;
  dietary: string | null;
  accessibility: string | null;
  /** Private notes, kept with dietary and access needs. */
  notes: string | null;
  /**
   * An imported side (ADR-077): the wedding's side it matched, by id, or undefined when the row had
   * none or it did not match (it is then kept as a tag). Manual entry leaves it undefined.
   */
  sideId?: string | undefined;
};

// Strips control characters except tab/newline and collapses runs of spaces on one line.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
export function cleanLine(value: string): string {
  return value.replace(CONTROL, "").replace(/\s+/g, " ").trim();
}
export function cleanBlock(value: string): string {
  return value
    .replace(CONTROL, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .trim();
}

const EMAIL = /^[^\s@<>()\\,;:"]+@[^\s@<>()\\,;:"]+\.[^\s@<>()\\,;:"]{2,}$/;
const PHONE = /^\+?[\d\s().-]{7,30}$/;

/** Under this age a guest counts as a child; only adult or child is stored, never the age. */
export const CHILD_UNDER = 18;

export function normalizeAgeGroup(value: string): AgeGroup | null | "invalid" {
  const v = cleanLine(value).toLowerCase();
  if (v === "") return null;
  if (["adult", "adults", "a", "grown-up", "grownup", "over 18", "18+"].includes(v)) return "adult";
  if (
    [
      "child",
      "children",
      "kid",
      "kids",
      "c",
      "minor",
      "under 18",
      "baby",
      "infant",
      "toddler",
    ].includes(v)
  )
    return "child";
  // A spreadsheet of ages: whole years, 0 to 120.
  if (/^\d{1,3}$/.test(v)) {
    const age = Number(v);
    if (age <= 120) return age < CHILD_UNDER ? "child" : "adult";
  }
  return "invalid";
}

const PRIORITY_WORDS: Record<Priority, readonly string[]> = {
  must: ["must invite", "must", "must have", "a", "1", "high", "top", "essential"],
  want: ["would like", "would like to invite", "want", "like", "b", "2", "medium", "nice to have"],
  maybe: ["if there's room", "if there is room", "if room", "maybe", "c", "3", "low", "optional"],
};

/** A priority cell: one of the tiers' names or a common synonym; blank is not set. */
export function normalizePriority(value: string): Priority | null | "invalid" {
  const v = cleanLine(value)
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'");
  if (v === "") return null;
  for (const [tier, words] of Object.entries(PRIORITY_WORDS) as [Priority, readonly string[]][]) {
    if (words.includes(v) || PRIORITY_LABELS[tier].toLowerCase() === v) return tier;
  }
  return "invalid";
}

export function splitTags(value: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of value.split(/[;,|]/)) {
    const t = cleanLine(part);
    if (t !== "" && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
}

export type RawGuest = {
  fullName?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  household?: string;
  side?: string;
  tags?: string;
  ageGroup?: string;
  priority?: string;
  dietary?: string;
  accessibility?: string;
  notes?: string;
};
export type GuestErrors = Partial<Record<ImportField, string>>;

export function validateGuest(
  raw: RawGuest,
): { ok: true; guest: GuestInput } | { ok: false; errors: GuestErrors } {
  const errors: GuestErrors = {};
  const fullName =
    cleanLine(raw.fullName ?? "") || cleanLine(`${raw.firstName ?? ""} ${raw.lastName ?? ""}`);
  if (fullName === "") errors.fullName = "Add a name.";
  else if (fullName.length > GUEST_LIMITS.name) {
    errors.fullName = `Use ${GUEST_LIMITS.name} characters or fewer.`;
  }

  const emailRaw = cleanLine(raw.email ?? "");
  let email: string | null = null;
  if (emailRaw !== "") {
    if (emailRaw.length > GUEST_LIMITS.email || !EMAIL.test(emailRaw)) {
      errors.email = "That email address doesn't look right.";
    } else email = emailRaw.toLowerCase();
  }

  const phoneRaw = cleanLine(raw.phone ?? "");
  let phone: string | null = null;
  if (phoneRaw !== "") {
    const digits = phoneRaw.replace(/\D/g, "").length;
    if (!PHONE.test(phoneRaw) || digits < 7 || digits > 15) {
      errors.phone = "That phone number doesn't look right.";
    } else phone = phoneRaw;
  }

  const householdRaw = cleanLine(raw.household ?? "");
  if (householdRaw.length > GUEST_LIMITS.household) {
    errors.household = `Use ${GUEST_LIMITS.household} characters or fewer.`;
  }

  const tags = splitTags(raw.tags ?? "");
  if (tags.length > GUEST_LIMITS.tags || tags.some((t) => t.length > GUEST_LIMITS.tag)) {
    errors.tags = `Use up to ${GUEST_LIMITS.tags} tags of ${GUEST_LIMITS.tag} characters or fewer.`;
  }

  const age = normalizeAgeGroup(raw.ageGroup ?? "");
  if (age === "invalid") errors.ageGroup = "Use adult, child or an age in years, or leave blank.";

  const priority = normalizePriority(raw.priority ?? "");
  if (priority === "invalid") {
    errors.priority = "Use Must invite, Would like or If there's room, or leave blank.";
  }

  const dietary = cleanBlock(raw.dietary ?? "");
  if (dietary.length > GUEST_LIMITS.privateText) {
    errors.dietary = `Use ${GUEST_LIMITS.privateText} characters or fewer.`;
  }
  const accessibility = cleanBlock(raw.accessibility ?? "");
  if (accessibility.length > GUEST_LIMITS.privateText) {
    errors.accessibility = `Use ${GUEST_LIMITS.privateText} characters or fewer.`;
  }
  const notes = cleanBlock(raw.notes ?? "");
  if (notes.length > GUEST_LIMITS.privateText) {
    errors.notes = `Use ${GUEST_LIMITS.privateText} characters or fewer.`;
  }

  if (Object.keys(errors).length > 0 || age === "invalid" || priority === "invalid") {
    return { ok: false, errors };
  }
  return {
    ok: true,
    guest: {
      fullName,
      email,
      phone,
      household: householdRaw === "" ? null : householdRaw,
      tags,
      ageGroup: age,
      priority,
      dietary: dietary === "" ? null : dietary,
      accessibility: accessibility === "" ? null : accessibility,
      notes: notes === "" ? null : notes,
    },
  };
}

// ---------------------------------------------------------------- mapping

const HEADER_HINTS: Record<ImportField, readonly string[]> = {
  fullName: ["name", "full name", "guest", "guest name"],
  firstName: ["first name", "first", "given name", "forename"],
  lastName: ["last name", "last", "surname", "family name"],
  email: ["email", "e-mail", "email address"],
  phone: ["phone", "mobile", "cell", "telephone", "phone number"],
  household: ["household", "family", "party", "group", "invitation"],
  ageGroup: ["age group", "age", "adult or child", "adult/child", "age or adult/child"],
  priority: ["priority", "priority tier", "tier", "importance", "invite priority"],
  side: ["side", "related to", "relation", "relationship"],
  tags: ["tags", "tag", "category", "labels"],
  dietary: [
    "dietary",
    "diet",
    "allergies",
    "dietary needs",
    "dietary restrictions",
    "dietary needs or allergies",
    "dietary needs or allergies (private)",
    "dietary/allergies",
  ],
  accessibility: [
    "accessibility",
    "access needs",
    "accessibility needs",
    "accessibility needs (private)",
  ],
  notes: ["notes", "note", "private notes", "comments"],
};

const normHeader = (h: string) =>
  cleanLine(h).toLowerCase().replace(/[_*]/g, " ").replace(/\s+/g, " ").trim();

/** Suggests a mapping from header names. Each column is used at most once. */
export function guessMapping(headers: readonly string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<number>();
  const normalized = headers.map(normHeader);
  for (const field of IMPORT_FIELDS) {
    const idx = normalized.findIndex((h, i) => !used.has(i) && HEADER_HINTS[field].includes(h));
    if (idx >= 0) {
      mapping[field] = idx;
      used.add(idx);
    }
  }
  // "Name" plus separate first/last columns: prefer first+last.
  if (mapping.firstName !== undefined && mapping.lastName !== undefined) delete mapping.fullName;
  return mapping;
}

/** A mapping is usable if each column is chosen once and a name can be built. */
export function validateMapping(
  mapping: ColumnMapping,
  columnCount: number,
): { ok: true } | { ok: false; error: string } {
  const seen = new Set<number>();
  for (const field of IMPORT_FIELDS) {
    const idx = mapping[field];
    if (idx === undefined) continue;
    if (!Number.isInteger(idx) || idx < 0 || idx >= columnCount) {
      return { ok: false, error: "A chosen column doesn't exist in this file." };
    }
    if (seen.has(idx)) return { ok: false, error: "Each column can be used for one field only." };
    seen.add(idx);
  }
  if (
    mapping.fullName === undefined &&
    mapping.firstName === undefined &&
    mapping.lastName === undefined
  ) {
    return { ok: false, error: "Choose which column holds each guest's name." };
  }
  return { ok: true };
}

// ---------------------------------------------------------------- preview and duplicates

export type ExistingGuest = { fullName: string; email: string | null };

export function nameKey(name: string): string {
  return cleanLine(name)
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

export type RowStatus = "ready" | "duplicate" | "invalid";
export type PreviewRow = {
  /** 1-based line in the spreadsheet, counting the header as line 1. */
  line: number;
  status: RowStatus;
  guest: GuestInput | null;
  errors: GuestErrors;
  /** Why a row is a possible duplicate. */
  duplicateOf: string | null;
  /** The name as written, so a row that needs fixing can still be found in the spreadsheet. */
  label: string;
  /** Things worth knowing that do not stop the import, such as an example row left in. */
  warnings: string[];
};
export type ImportPreview = {
  rows: PreviewRow[];
  counts: { ready: number; duplicate: number; invalid: number };
};

/**
 * An imported side value against the wedding's sides: a side whose name matches, ignoring case, or
 * else the value kept as a tag, as before sides existed. Sides are never invented by an import.
 */
function placeSide(
  guest: GuestInput,
  raw: string,
  sides: readonly { id: string; name: string }[],
): { ok: true; guest: GuestInput } | { ok: false; error: string } {
  const value = cleanLine(raw);
  if (value === "") return { ok: true, guest };
  const match = sides.find((s) => s.name.toLowerCase() === value.toLowerCase());
  if (match) return { ok: true, guest: { ...guest, sideId: match.id } };
  if (guest.tags.some((t) => t.toLowerCase() === value.toLowerCase())) return { ok: true, guest };
  if (value.length > GUEST_LIMITS.tag || /[;,|]/.test(value))
    return {
      ok: false,
      error: `No side is called that, and it is too long to keep as a tag. Use a side's name or up to ${GUEST_LIMITS.tag} characters.`,
    };
  if (guest.tags.length >= GUEST_LIMITS.tags)
    return {
      ok: false,
      error: `No side is called that, and this row already has ${GUEST_LIMITS.tags} tags to keep it with.`,
    };
  return { ok: true, guest: { ...guest, tags: [...guest.tags, value] } };
}

export function buildPreview(
  rows: readonly (readonly string[])[],
  mapping: ColumnMapping,
  existing: readonly ExistingGuest[],
  sides: readonly { id: string; name: string }[] = [],
): ImportPreview {
  const byEmail = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const g of existing) {
    if (g.email) byEmail.set(g.email.toLowerCase(), "a guest already on your list");
    byName.set(nameKey(g.fullName), "a guest already on your list");
  }
  const out: PreviewRow[] = [];
  const counts = { ready: 0, duplicate: 0, invalid: 0 };
  rows.forEach((cells, i) => {
    const line = i + 2;
    const pick = (f: ImportField): string => {
      const idx = mapping[f];
      return idx === undefined ? "" : (cells[idx] ?? "");
    };
    const checked = validateGuest({
      fullName: pick("fullName"),
      firstName: pick("firstName"),
      lastName: pick("lastName"),
      email: pick("email"),
      phone: pick("phone"),
      household: pick("household"),
      tags: pick("tags"),
      ageGroup: pick("ageGroup"),
      priority: pick("priority"),
      dietary: pick("dietary"),
      accessibility: pick("accessibility"),
      notes: pick("notes"),
    });
    const placed = checked.ok ? placeSide(checked.guest, pick("side"), sides) : null;
    const result: ReturnType<typeof validateGuest> = !checked.ok
      ? checked
      : placed?.ok
        ? { ok: true, guest: placed.guest }
        : { ok: false, errors: { side: placed?.error ?? "Check this side." } };
    const label = cleanLine(pick("fullName") || `${pick("firstName")} ${pick("lastName")}`).slice(
      0,
      GUEST_LIMITS.name,
    );
    if (!result.ok) {
      counts.invalid++;
      out.push({
        line,
        status: "invalid",
        guest: null,
        errors: result.errors,
        duplicateOf: null,
        label,
        warnings: [],
      });
      return;
    }
    const g = result.guest;
    const warnings = isExampleValue(g.fullName) ? [EXAMPLE_ROW_WARNING] : [];
    const dup =
      (g.email ? byEmail.get(g.email) : undefined) ?? byName.get(nameKey(g.fullName)) ?? null;
    if (g.email && !byEmail.has(g.email)) byEmail.set(g.email, `row ${line}`);
    if (!byName.has(nameKey(g.fullName))) byName.set(nameKey(g.fullName), `row ${line}`);
    if (dup) {
      counts.duplicate++;
      out.push({
        line,
        status: "duplicate",
        guest: g,
        errors: {},
        duplicateOf: dup,
        label,
        warnings,
      });
    } else {
      counts.ready++;
      out.push({ line, status: "ready", guest: g, errors: {}, duplicateOf: null, label, warnings });
    }
  });
  return { rows: out, counts };
}

/** Rows to store: ready always; possible duplicates only when the user chose to include them. */
export function rowsToCommit(preview: ImportPreview, includeDuplicates: boolean): GuestInput[] {
  return preview.rows.flatMap((r) =>
    r.guest && (r.status === "ready" || (includeDuplicates && r.status === "duplicate"))
      ? [r.guest]
      : [],
  );
}

/**
 * The JSON the database RPCs accept (they re-validate every field). Priority goes only when set:
 * a new guest without it has none, and an update never changes it (it is set from the guest's
 * page or in bulk).
 */
export function toGuestPayload(guest: GuestInput) {
  return {
    name: guest.fullName,
    email: guest.email,
    phone: guest.phone,
    household: guest.household,
    tags: guest.tags,
    age_group: guest.ageGroup,
    dietary: guest.dietary,
    accessibility: guest.accessibility,
    notes: guest.notes,
    ...(guest.priority !== null && { priority: guest.priority }),
    ...(guest.sideId !== undefined && { side_id: guest.sideId }),
  };
}

// ---------------------------------------------------------------- what an import changes

export type ImportHouseholdPlan = {
  /** Existing households people will join, with the stored spelling. */
  joining: { name: string; people: number }[];
  /** Households the import will create, spelled as their first row. */
  creating: { name: string; people: number }[];
  withoutHousehold: number;
};

/**
 * Which households the rows to import join or create (RD-05B). Mirrors `resolve_household`:
 * an active household with the same name, ignoring case, is joined; otherwise the first row's
 * spelling creates one and later rows join it.
 */
export function planImportHouseholds(
  households: readonly (string | null)[],
  existing: readonly string[],
): ImportHouseholdPlan {
  const stored = new Map(existing.map((name) => [name.toLowerCase(), name]));
  const joining = new Map<string, { name: string; people: number }>();
  const creating = new Map<string, { name: string; people: number }>();
  let withoutHousehold = 0;
  for (const household of households) {
    if (!household) {
      withoutHousehold++;
      continue;
    }
    const key = household.toLowerCase();
    const known = stored.get(key);
    const bucket = known ? joining : creating;
    const entry = bucket.get(key) ?? { name: known ?? household, people: 0 };
    entry.people++;
    bucket.set(key, entry);
  }
  return { joining: [...joining.values()], creating: [...creating.values()], withoutHousehold };
}

// ---------------------------------------------------------------- field guide and sample sheet

/**
 * What each column is and what it accepts (ADR-079). `sides` are the wedding's side names, so the
 * Side entry can name them; without them it explains what happens to any value.
 */
export function guestImportGuide(sides: readonly string[] = []): ImportFieldGuide<ImportField>[] {
  const sideList = sides.length > 0 ? sides.join(", ") : null;
  return [
    {
      field: "fullName",
      label: IMPORT_FIELD_LABELS.fullName,
      group: "Who they are",
      required: "Required, unless you use First name and Last name",
      description: "The guest's name as you'd write it on an invitation. One person per row.",
      accepts: `Any name up to ${GUEST_LIMITS.name} characters.`,
      examples: ["Rowan Hale", "Dr. Priya Shah"],
    },
    {
      field: "firstName",
      label: IMPORT_FIELD_LABELS.firstName,
      group: "Who they are",
      description: "Use with Last name when your spreadsheet splits names into two columns.",
      accepts: "Any text. It's joined with Last name to make the full name.",
      examples: ["Rowan"],
    },
    {
      field: "lastName",
      label: IMPORT_FIELD_LABELS.lastName,
      group: "Who they are",
      description: "Use with First name when your spreadsheet splits names into two columns.",
      accepts: "Any text.",
      examples: ["Hale"],
    },
    {
      field: "household",
      label: IMPORT_FIELD_LABELS.household,
      group: "Who they are",
      description:
        "People who share one invitation, such as a couple or a family. Rows with the same household are grouped together.",
      accepts: `A name up to ${GUEST_LIMITS.household} characters. Capitals don't matter, and a household already on your list with that name is joined, not repeated.`,
      examples: ["The Hale family", "Priya & Sam"],
    },
    {
      field: "ageGroup",
      label: IMPORT_FIELD_LABELS.ageGroup,
      group: "Who they are",
      description: "Whether the guest is an adult or a child, for headcounts and meals.",
      accepts: `Adult, Child or an age in whole years from 0 to 120. Only adult or child is saved: under ${CHILD_UNDER} is a child.`,
      examples: ["Adult", "Child", "34", "6"],
    },
    {
      field: "priority",
      label: IMPORT_FIELD_LABELS.priority,
      group: "Planning",
      description: "How sure you are about inviting them, so you can trim the list if you need to.",
      accepts: `${PRIORITY_LABELS.must}, ${PRIORITY_LABELS.want} or ${PRIORITY_LABELS.maybe}. A, B, C or 1, 2, 3 also work. Leave blank if you haven't decided.`,
      examples: [PRIORITY_LABELS.must, PRIORITY_LABELS.want, PRIORITY_LABELS.maybe],
    },
    {
      field: "side",
      label: IMPORT_FIELD_LABELS.side,
      group: "Planning",
      description: "Whose side of the wedding the guest is on.",
      accepts: sideList
        ? `One of your sides: ${sideList}. Anything else is kept as a tag instead.`
        : "One of the sides set up for your wedding. Anything else is kept as a tag instead.",
      examples: sides.length > 0 ? sides.slice(0, 3) : ["Both"],
    },
    {
      field: "tags",
      label: IMPORT_FIELD_LABELS.tags,
      group: "Planning",
      description: "Your own labels for filtering the list, such as how you know them.",
      accepts: `Up to ${GUEST_LIMITS.tags} tags, separated by commas or semicolons, each up to ${GUEST_LIMITS.tag} characters.`,
      examples: ["College", "Family; Hosts"],
    },
    {
      field: "email",
      label: IMPORT_FIELD_LABELS.email,
      group: "Contact",
      description: "Where their invitation link can be sent later. Nothing is sent by importing.",
      accepts: "One email address.",
      examples: ["rowan@example.com"],
    },
    {
      field: "phone",
      label: IMPORT_FIELD_LABELS.phone,
      group: "Contact",
      description: "A number to reach them on.",
      accepts: "7 to 15 digits. Spaces, dashes, brackets and a leading + are fine.",
      examples: ["(555) 010-2000", "020 7946 0000"],
    },
    {
      field: "dietary",
      label: IMPORT_FIELD_LABELS.dietary,
      group: "Private details",
      description: "Meal needs and allergies the caterer should know about.",
      accepts: `Any text up to ${GUEST_LIMITS.privateText} characters.`,
      examples: ["Vegetarian", "Severe nut allergy"],
      private: true,
    },
    {
      field: "accessibility",
      label: IMPORT_FIELD_LABELS.accessibility,
      group: "Private details",
      description: "Anything that helps them get around comfortably on the day.",
      accepts: `Any text up to ${GUEST_LIMITS.privateText} characters.`,
      examples: ["Step-free seating", "Uses a wheelchair"],
      private: true,
    },
    {
      field: "notes",
      label: IMPORT_FIELD_LABELS.notes,
      group: "Private details",
      description: "Anything else worth remembering about this guest.",
      accepts: `Any text up to ${GUEST_LIMITS.privateText} characters. Line breaks are kept.`,
      examples: ["Seat near the garden doors"],
      private: true,
    },
  ];
}

/**
 * The sample sheet (ADR-079). Its headers are ones `guessMapping` recognises, and every example
 * reads back ready, with a note that it is an example. Phone numbers start with a digit or a
 * bracket, never "+", which the CSV writer would mark as text with an apostrophe.
 */
export const GUEST_SAMPLE_SHEET: ImportSampleSheet<ImportField> = {
  fileName: "guest-list-sample.csv",
  columns: [
    "fullName",
    "household",
    "ageGroup",
    "priority",
    "side",
    "email",
    "phone",
    "tags",
    "dietary",
    "accessibility",
    "notes",
  ],
  rows: [
    {
      fullName: "Example: Rowan Hale",
      household: "Example: The Hale family",
      ageGroup: "Adult",
      priority: "Must invite",
      email: "rowan@example.com",
      phone: "(555) 010-2000",
      tags: "Family; Hosts",
      dietary: "Vegetarian",
      notes: "Seat near the garden doors",
    },
    {
      fullName: "Example: Mira Hale",
      household: "Example: The Hale family",
      ageGroup: "34",
      priority: "Must invite",
      email: "mira@example.com",
      tags: "Family",
    },
    {
      fullName: "Example: Theo Hale",
      household: "Example: The Hale family",
      ageGroup: "6",
      priority: "Must invite",
      tags: "Family",
      dietary: "Severe nut allergy",
    },
    {
      fullName: "Example: Sam Okafor",
      ageGroup: "Adult",
      priority: "Would like",
      email: "sam@example.com",
      phone: "020 7946 0000",
      tags: "College",
      accessibility: "Step-free seating",
    },
    {
      fullName: "Example: Jo Park",
      priority: "If there's room",
      tags: "Work",
    },
  ],
};
