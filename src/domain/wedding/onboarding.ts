/**
 * Starting a wedding, one question at a time (RF-05A). Pure and framework-free: which fields each
 * screen asks for, what a screen checks before moving on, how the time zone and currency are named
 * in the closing summary, and where the answer to "Where are you in planning?" leads (PATH-2). The
 * server still validates everything with `parseSettingsInput` and `checkEventBatch`; this only
 * decides where a person is sent back to when it refuses something.
 */
import {
  isValidTimeZone,
  parseSettingsInput,
  type SUPPORTED_CURRENCIES,
  type SettingsField,
} from "./settings";

export type OnboardingStep = "names" | "date" | "place" | "plans" | "events" | "stage" | "finish";

/** "What are you hosting?" (EVT-3) and "Where are you in planning?" (PATH-2) come before the end. */
export const ONBOARDING_STEPS: readonly OnboardingStep[] = [
  "names",
  "date",
  "place",
  "plans",
  "events",
  "stage",
  "finish",
];

/**
 * The wedding's own fields each screen collects. The wedding name is left to Settings; it follows
 * the names. The events screen sends its list apart from these, and the planning screen's answer is
 * never stored.
 */
export const STEP_FIELDS: Record<OnboardingStep, readonly SettingsField[]> = {
  names: ["partnerOneName", "partnerTwoName", "name"],
  date: ["date"],
  place: ["location"],
  plans: ["targetGuestCount", "targetBudget"],
  events: [],
  stage: [],
  finish: ["timezone", "baseCurrency"],
};

/** Said when neither name is given; the server's own wording mentions a wedding name we don't ask for. */
export const NAMES_REQUIRED = "Add your name, or your partner's, to continue.";

/** The server's message when there is no wedding name and no partner name (see `parseSettingsInput`). */
const BLANK_NAME_ERROR = "Add your names, or give your wedding a name.";

export type OnboardingValues = Partial<Record<SettingsField, string>>;
export type OnboardingErrors = Partial<Record<SettingsField, string>>;

/** What is wrong with one screen's answers, in the screen's own words. Empty when it can move on. */
export function stepErrors(step: OnboardingStep, values: OnboardingValues): OnboardingErrors {
  const parsed = parseSettingsInput({
    ...values,
    // The screens before the last don't ask for these; a missing one must not block them.
    timezone: step === "finish" ? (values.timezone ?? "") : "UTC",
    baseCurrency: step === "finish" ? (values.baseCurrency ?? "") : "USD",
  });
  if (parsed.ok) return {};
  return restrictToStep(step, parsed.errors);
}

/** Keeps only the errors a screen can show, and renames the wedding-name error for the names screen. */
export function restrictToStep(step: OnboardingStep, errors: OnboardingErrors): OnboardingErrors {
  const out: OnboardingErrors = {};
  for (const field of STEP_FIELDS[step]) {
    const message = errors[field];
    if (message === undefined) continue;
    if (field === "name") {
      // Both names blank is the server's "give your wedding a name"; we don't ask for one here.
      out.partnerOneName = message === BLANK_NAME_ERROR ? NAMES_REQUIRED : message;
    } else out[field] = message;
  }
  return out;
}

/** The first screen that holds one of these errors, so a refused create sends a person to it. */
export function firstStepWithError(errors: OnboardingErrors): OnboardingStep | null {
  for (const step of ONBOARDING_STEPS) {
    if (STEP_FIELDS[step].some((field) => errors[field] !== undefined)) return step;
  }
  return null;
}

/**
 * "Pacific Time" for America/Los_Angeles, in the reader's English. A zone with no common name falls
 * back to its city ("Kolkata"), never to the raw identifier.
 */
export function describeTimeZone(zone: string, at: Date = new Date()): string {
  if (!isValidTimeZone(zone)) return zone;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      timeZoneName: "longGeneric",
    }).formatToParts(at);
    const name = parts.find((p) => p.type === "timeZoneName")?.value;
    if (name && !/^GMT[+-]/.test(name)) return name;
  } catch {
    // Fall through to the city.
  }
  const city = zone.split("/").pop() ?? zone;
  return city.replaceAll("_", " ");
}

const CURRENCY_NAMES: Record<(typeof SUPPORTED_CURRENCIES)[number], string> = {
  USD: "US dollars",
  CAD: "Canadian dollars",
  EUR: "euros",
  GBP: "British pounds",
  AUD: "Australian dollars",
  NZD: "New Zealand dollars",
  MXN: "Mexican pesos",
  CHF: "Swiss francs",
  JPY: "Japanese yen",
  INR: "Indian rupees",
};

/** "US dollars" for USD; the code itself for one we do not name. */
export function describeCurrency(code: string): string {
  return (CURRENCY_NAMES as Record<string, string>)[code] ?? code;
}

/**
 * "Where are you in planning?" (PATH-2, ADR-074). The answer only chooses the first page after the
 * wedding is created; it is never stored, because from then on Home's journey reads real data.
 * "Not sure" is the same as just starting.
 */
export const PLANNING_STAGES = ["starting", "venue", "booked", "unsure"] as const;
export type PlanningStage = (typeof PLANNING_STAGES)[number];

export const PLANNING_STAGE_LABELS: Record<PlanningStage, { label: string; detail: string }> = {
  starting: { label: "Just starting", detail: "We'll begin with your guest list." },
  venue: { label: "We have a venue", detail: "Add it first, then the rest follows." },
  booked: { label: "Most things are booked", detail: "See your team and what's left to choose." },
  unsure: { label: "Not sure", detail: "Same as just starting." },
};

/** A missing or unknown answer is "not sure": it only picks a page, so it never refuses a create. */
export function readPlanningStage(raw: unknown): PlanningStage {
  return typeof raw === "string" && (PLANNING_STAGES as readonly string[]).includes(raw)
    ? (raw as PlanningStage)
    : "unsure";
}

/**
 * The first page for an answer, under `/app/<wedding>/`. A venue goes through the ordinary quick
 * add, so nothing is chosen or booked for the couple; My team is where booked vendors are recorded.
 */
export function planningStartPath(stage: PlanningStage): string {
  switch (stage) {
    case "venue":
      return "discover/venues?addVenue=1";
    case "booked":
      return "vendors";
    case "starting":
    case "unsure":
      return "guests";
  }
}

/** Said on the last screen, so the person knows where Create workspace takes them. */
export function planningStartLine(stage: PlanningStage): string {
  switch (stage) {
    case "venue":
      return "Next, you'll add your venue.";
    case "booked":
      return "Next, you'll see your team and record what's booked.";
    case "starting":
    case "unsure":
      return "Next, you'll start your guest list.";
  }
}
