/**
 * RD-07A: the guest website editor's sections and the publication review. Pure and framework-free.
 * The review describes the SAVED draft, because publishing copies the saved draft (never what is
 * still being typed). Audience (who sees each part) and content (what is written) are reviewed
 * separately so a decision about one does not hide the other.
 */
import type { SiteDraft } from "./site";

export const SITE_SECTIONS = [
  { id: "basics", label: "Basics" },
  { id: "photos", label: "Photos" },
  { id: "events", label: "Events" },
  { id: "travel", label: "Travel" },
  { id: "story", label: "Story" },
  { id: "faqs", label: "FAQs" },
  { id: "registry", label: "Registry" },
  { id: "appearance", label: "Appearance" },
] as const;
export type SiteSectionId = (typeof SITE_SECTIONS)[number]["id"];

export function isSectionId(value: unknown): value is SiteSectionId {
  return SITE_SECTIONS.some((s) => s.id === value);
}

export function sectionLabel(id: SiteSectionId): string {
  return SITE_SECTIONS.find((s) => s.id === id)?.label ?? id;
}

/** The section that holds a field the server named in `fieldErrors`; null for other forms' keys. */
export function sectionForField(name: string): SiteSectionId | null {
  if (name === "template" || name === "title" || name === "tagline") return "basics";
  if (name === "date" || name === "location") return "basics";
  if (name === "travel" || name === "hotels") return "travel";
  if (name === "story") return "story";
  if (name.startsWith("faq_")) return "faqs";
  if (name.startsWith("reg_")) return "registry";
  if (name.startsWith("event_")) return "events";
  return null;
}

/** How many problems each section has, counting only keys that belong to the editor. */
export function sectionErrorCounts(
  errors: Readonly<Record<string, string>>,
): Record<SiteSectionId, number> {
  const counts = Object.fromEntries(SITE_SECTIONS.map((s) => [s.id, 0])) as Record<
    SiteSectionId,
    number
  >;
  for (const key of Object.keys(errors)) {
    const section = sectionForField(key);
    if (section) counts[section] += 1;
  }
  return counts;
}

/** The first section, in editor order, with a problem. */
export function firstSectionWithErrors(
  errors: Readonly<Record<string, string>>,
): SiteSectionId | null {
  const counts = sectionErrorCounts(errors);
  return SITE_SECTIONS.find((s) => counts[s.id] > 0)?.id ?? null;
}

// ---------------------------------------------------------------- the publication review
export type ReviewEvent = { id: string; name: string };

export type AudienceReview = {
  /** Events anyone with the address can read. */
  everyone: { name: string; details: string }[];
  /** Events shown only to a guest whose invitation is for that event. */
  invitedOnly: { name: string; details: string }[];
  /** Events in the workspace that this website leaves out. */
  hidden: string[];
  /** Draft entries for events that no longer exist; they are skipped on publish. */
  removedEvents: number;
  /** Whether the date is on the page. */
  dateShown: boolean;
  /** External registry links anyone can follow. */
  registryLinks: number;
  hotels: "shown" | "off" | "none-marked";
};

export type ContentLine = {
  section: SiteSectionId;
  label: string;
  /** What will appear, or why nothing will. */
  value: string;
  filled: boolean;
};

export type PublicationReview = {
  audience: AudienceReview;
  content: ContentLine[];
  /** Things worth a second look. Advisory: the server accepts the draft either way. */
  checks: { section: SiteSectionId; message: string }[];
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function eventDetails(e: { when?: string; where?: string }): string {
  const parts = [e.when, e.where].filter((p): p is string => p !== undefined && p !== "");
  return parts.length > 0 ? parts.join(" · ") : "No time or place written";
}

/**
 * `hotelsMarked` is the number of hotels marked for guests, or null when lodging is off. The wedding
 * date lets the review notice a website date that differs from the planning date.
 */
export function reviewPublication(
  draft: SiteDraft,
  events: readonly ReviewEvent[],
  options: { hotelsMarked: number | null; weddingDate: string | null },
): PublicationReview {
  const byId = new Map(events.map((e) => [e.id, e]));
  const everyone: AudienceReview["everyone"] = [];
  const invitedOnly: AudienceReview["invitedOnly"] = [];
  let removedEvents = 0;
  const shown = new Set<string>();
  for (const entry of draft.events) {
    const event = byId.get(entry.eventId);
    if (!event) {
      removedEvents += 1;
      continue;
    }
    shown.add(event.id);
    const row = { name: event.name, details: eventDetails(entry) };
    (entry.visibility === "public" ? everyone : invitedOnly).push(row);
  }
  const hidden = events.filter((e) => !shown.has(e.id)).map((e) => e.name);

  const hotels: AudienceReview["hotels"] =
    options.hotelsMarked === null || draft.hotels !== true
      ? "off"
      : options.hotelsMarked === 0
        ? "none-marked"
        : "shown";

  const audience: AudienceReview = {
    everyone,
    invitedOnly,
    hidden,
    removedEvents,
    dateShown: draft.date !== undefined,
    registryLinks: draft.registry.length,
    hotels,
  };

  const hotelsValue =
    hotels === "shown"
      ? `${plural(options.hotelsMarked ?? 0, "hotel", "hotels")} marked for guests`
      : hotels === "none-marked"
        ? "Turned on, but no hotels are marked for guests"
        : "Not shown";
  const count = (n: number, noun: [string, string]) =>
    n === 0 ? "None. This section won't appear." : plural(n, noun[0], noun[1]);
  const text = (value: string | undefined, name: string) =>
    value === undefined
      ? `None. ${name} won't appear.`
      : `${value.length.toLocaleString("en-US")} characters`;

  const content: ContentLine[] = [
    {
      section: "basics",
      label: "Title",
      value: draft.title || "Missing",
      filled: draft.title !== "",
    },
    {
      section: "basics",
      label: "Tagline",
      value: draft.tagline ?? "None",
      filled: draft.tagline !== undefined,
    },
    {
      section: "basics",
      label: "Date",
      value: draft.date ?? "Hidden on purpose",
      filled: draft.date !== undefined,
    },
    {
      section: "basics",
      label: "Place",
      value: draft.location ?? "None",
      filled: draft.location !== undefined,
    },
    {
      section: "events",
      label: "Events",
      value: count(everyone.length + invitedOnly.length, ["event", "events"]),
      filled: everyone.length + invitedOnly.length > 0,
    },
    {
      section: "travel",
      label: "Travel and stay",
      value: text(draft.travel, "Travel"),
      filled: draft.travel !== undefined,
    },
    ...(options.hotelsMarked === null
      ? []
      : [
          {
            section: "travel" as const,
            label: "Hotels",
            value: hotelsValue,
            filled: hotels === "shown",
          },
        ]),
    {
      section: "story",
      label: "Our story",
      value: text(draft.story, "Our story"),
      filled: draft.story !== undefined,
    },
    {
      section: "faqs",
      label: "Questions and answers",
      value: count(draft.faq.length, ["question", "questions"]),
      filled: draft.faq.length > 0,
    },
    {
      section: "registry",
      label: "Registry links",
      value: count(draft.registry.length, ["link", "links"]),
      filled: draft.registry.length > 0,
    },
  ];

  const checks: PublicationReview["checks"] = [];
  if (draft.title === "") checks.push({ section: "basics", message: "Add a title." });
  if (everyone.length + invitedOnly.length === 0) {
    checks.push({
      section: "events",
      message:
        events.length === 0
          ? "No events exist yet, so the page shows none."
          : "No event is on the website. Guests won't see a time or place.",
    });
  }
  for (const e of [...everyone, ...invitedOnly]) {
    if (e.details === "No time or place written") {
      checks.push({
        section: "events",
        message: `${e.name} has no time or place written.`,
      });
    }
  }
  if (removedEvents > 0) {
    checks.push({
      section: "events",
      message: `${plural(removedEvents, "event in this draft no longer exists and is", "events in this draft no longer exist and are")} left off.`,
    });
  }
  if (
    draft.date !== undefined &&
    options.weddingDate !== null &&
    draft.date !== options.weddingDate
  ) {
    checks.push({
      section: "basics",
      message: "The date on this page differs from your wedding date.",
    });
  }
  if (hotels === "none-marked") {
    checks.push({
      section: "travel",
      message: "Hotels are turned on, but none are marked for guests yet.",
    });
  }
  return { audience, content, checks };
}
