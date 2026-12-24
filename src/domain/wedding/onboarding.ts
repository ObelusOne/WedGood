/**
 * Starting a wedding, one question at a time (RF-05A). Pure and framework-free: which fields each
 * screen asks for, what a screen checks before moving on, and how the time zone and currency are
 * named in the closing summary. The server still validates everything with `parseSettingsInput`;
 * this only decides where a person is sent back to when it refuses something.
 */
import {
  isValidTimeZone,
  parseSettingsInput,
  type SUPPORTED_CURRENCIES,
  type SettingsField,
} from "./settings";

export type OnboardingStep = "names" | "date" | "place" | "plans" | "finish";

export const ONBOARDING_STEPS: readonly OnboardingStep[] = [
  "names",
  "date",
  "place",
  "plans",
  "finish",
];

/** The fields each screen collects. The wedding name is left to Settings; it follows the names. */
export const STEP_FIELDS: Record<OnboardingStep, readonly SettingsField[]> = {
  names: ["partnerOneName", "partnerTwoName", "name"],
  date: ["date"],
  place: ["location"],
  plans: ["targetGuestCount", "targetBudget"],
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
