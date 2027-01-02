/**
 * The replaceable model adapter (INTAKE-5, ADR-082). Providers return typed outcomes and never
 * throw for an expected failure; only `succeeded` carries an answer, which the caller still
 * validates. No partial answers: a refusal, a cut-off answer or output that isn't JSON is a failure.
 */
import type { TokenUsage } from "./prices";

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "pdf"; data: string }
  | {
      type: "image";
      mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
      data: string;
    };

export type StructuredRequest = {
  /** Stable, versioned instructions; sent first so they can be cached. */
  system: string;
  content: ContentPart[];
  /** JSON Schema for the answer. */
  schema: Record<string, unknown>;
  maxTokens: number;
  /** What a recorded answer is keyed by. */
  key: { checksum: string; promptVersion: string; schemaVersion: string };
  /**
   * The saved records' names in reference order (r1, r2, …), as the content lists them. A model
   * provider reads the list from the content and ignores this; the fixture provider uses it to
   * point a recorded reference at the record of the same name in this wedding.
   */
  recordNames: readonly string[];
};

export type ProviderOutcome =
  | {
      status: "succeeded";
      output: unknown;
      /** The model that answered (a fallback model when the first one declined). */
      model: string;
      usage: TokenUsage;
      fallbackUsed: boolean;
    }
  | { status: "unconfigured"; message: string }
  | { status: "rate_limited"; message: string; retryAfterSeconds: number | null }
  | { status: "refused"; message: string; category: string | null }
  | {
      status: "failed";
      reason: "timeout" | "max_tokens" | "invalid_output" | "api_error" | "network";
      message: string;
    };

export type ProviderOutcomeStatus = ProviderOutcome["status"];

export interface ModelProvider {
  readonly id: "off" | "fixture" | "anthropic";
  generateStructured(
    request: StructuredRequest,
    options?: { signal?: AbortSignal },
  ): Promise<ProviderOutcome>;
}

/** The provider that reads nothing: reading isn't set up. */
export const offProvider: ModelProvider = {
  id: "off",
  generateStructured: () =>
    Promise.resolve({
      status: "unconfigured",
      message: "Reading files isn't set up. Set AI_PROVIDER to fixture or anthropic.",
    }),
};
