import "server-only";
import { z } from "zod";

/**
 * Reading configuration (INTAKE-5, ADR-082), validated once. Changing the model or effort is
 * configuration, not code. `fixture` is the default outside production so development, tests and
 * CI never send a file anywhere; production defaults to `off` until it is set on purpose.
 */

export const PROVIDERS = ["off", "fixture", "anthropic"] as const;
export type ProviderId = (typeof PROVIDERS)[number];
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export type AiConfig = {
  provider: ProviderId;
  model: string;
  effort: Effort;
  debug: boolean;
  dailyLimitUsd: number;
  filesPerWeddingDay: number;
};

const schema = z.object({
  AI_PROVIDER: z.enum(PROVIDERS).optional(),
  AI_MODEL: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]{2,80}$/, "AI_MODEL must be a model id such as claude-opus-5-5")
    .optional(),
  AI_EFFORT: z.enum(EFFORTS).optional(),
  AI_DEBUG: z.enum(["on", "off"]).optional(),
  AI_DAILY_LIMIT_USD: z.coerce.number().min(0).max(10_000).optional(),
  AI_FILES_PER_WEDDING_DAY: z.coerce.number().int().min(0).max(10_000).optional(),
});

export class AiConfigError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid reading configuration:\n- ${issues.join("\n- ")}`);
    this.name = "AiConfigError";
    this.issues = issues;
  }
}

type EnvSource = Record<string, string | undefined>;

/** Reads the AI_* settings. Empty strings count as unset. Throws `AiConfigError` with every problem. */
export function parseAiConfig(env: EnvSource = process.env): AiConfig {
  const clean = Object.fromEntries(
    Object.entries(env).filter(([k, v]) => k.startsWith("AI_") && v !== undefined && v !== ""),
  );
  const parsed = schema.safeParse(clean);
  if (!parsed.success)
    throw new AiConfigError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  const production = env.NODE_ENV === "production";
  const v = parsed.data;
  const debug = v.AI_DEBUG === "on";
  if (debug && production) throw new AiConfigError(["AI_DEBUG: can't be on in production"]);
  return {
    provider: v.AI_PROVIDER ?? (production ? "off" : "fixture"),
    model: v.AI_MODEL ?? "claude-opus-5-5",
    effort: v.AI_EFFORT ?? "medium",
    debug,
    dailyLimitUsd: v.AI_DAILY_LIMIT_USD ?? 5,
    filesPerWeddingDay: v.AI_FILES_PER_WEDDING_DAY ?? 30,
  };
}
