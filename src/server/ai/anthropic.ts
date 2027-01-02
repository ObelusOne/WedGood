/**
 * The Anthropic provider (INTAKE-5, ADR-082): real requests through the official SDK, server-only.
 *
 * - Credentials come from the environment the SDK reads (ANTHROPIC_API_KEY on servers; on a
 *   developer's machine a profile from `ant auth login` also works). None is `unconfigured`.
 * - Streamed, with the final message collected; adaptive thinking with the configured effort;
 *   structured output through `output_config.format`.
 * - The stop reason is checked before the content: a refusal (after the server-side fallback) or a
 *   cut-off answer is a failure, never a partial answer.
 * - 120 seconds per attempt with one retry, and 3 minutes in all.
 */
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { Effort } from "./config";
import type { ContentPart, ModelProvider, ProviderOutcome, StructuredRequest } from "./provider";

export const ATTEMPT_TIMEOUT_MS = 120_000;
export const TOTAL_TIMEOUT_MS = 180_000;

type BetaContent = Anthropic.Beta.BetaContentBlockParam;

function toBlock(part: ContentPart): BetaContent {
  switch (part.type) {
    case "text":
      return { type: "text", text: part.text };
    case "pdf":
      return {
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: part.data },
      };
    case "image":
      return {
        type: "image",
        source: { type: "base64", media_type: part.mediaType, data: part.data },
      };
  }
}

function retryAfter(headers: Headers | undefined): number | null {
  const v = headers?.get("retry-after");
  const n = v ? Number.parseInt(v, 10) : Number.NaN;
  return Number.isFinite(n) ? n : null;
}

/** The part of the SDK client the provider uses; tests pass a stand-in. */
export type AnthropicClient = Pick<Anthropic, "beta">;

export function createAnthropicProvider(
  config: { model: string; effort: Effort },
  options: { client?: AnthropicClient } = {},
): ModelProvider {
  let client: AnthropicClient | null = options.client ?? null;
  return {
    id: "anthropic",
    async generateStructured(request: StructuredRequest, opts): Promise<ProviderOutcome> {
      try {
        client ??= new Anthropic({ timeout: ATTEMPT_TIMEOUT_MS, maxRetries: 1 });
      } catch (e) {
        if (e instanceof Anthropic.AnthropicError)
          return {
            status: "unconfigured",
            message:
              "No Anthropic credentials found. Run `ant auth login` or set ANTHROPIC_API_KEY.",
          };
        throw e;
      }
      const signal = opts?.signal
        ? AbortSignal.any([opts.signal, AbortSignal.timeout(TOTAL_TIMEOUT_MS)])
        : AbortSignal.timeout(TOTAL_TIMEOUT_MS);
      try {
        const stream = client.beta.messages.stream(
          {
            model: config.model,
            max_tokens: request.maxTokens,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            thinking: { type: "adaptive" },
            output_config: {
              effort: config.effort,
              format: { type: "json_schema", schema: request.schema },
            },
            // The fixed instructions first, behind a cache breakpoint; the context and file after.
            system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
            messages: [{ role: "user", content: request.content.map(toBlock) }],
          },
          { signal },
        );
        const message = await stream.finalMessage();
        const usage = {
          inputTokens: message.usage.input_tokens,
          outputTokens: message.usage.output_tokens,
          cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
        };
        const fallbackUsed = (message.usage.iterations ?? []).some(
          (i) => i.type === "fallback_message",
        );
        if (message.stop_reason === "refusal")
          return {
            status: "refused",
            message: "The reader declined this file.",
            category:
              message.stop_details?.type === "refusal"
                ? (message.stop_details.category ?? null)
                : null,
          };
        if (message.stop_reason === "max_tokens")
          return {
            status: "failed",
            reason: "max_tokens",
            message: "The answer was cut off before it finished.",
          };
        const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
        let output: unknown;
        try {
          output = JSON.parse(text);
        } catch {
          return {
            status: "failed",
            reason: "invalid_output",
            message: "The answer wasn't valid JSON.",
          };
        }
        return { status: "succeeded", output, model: message.model, usage, fallbackUsed };
      } catch (e) {
        if (
          e instanceof Anthropic.APIUserAbortError ||
          (e instanceof Error && e.name === "TimeoutError")
        )
          return {
            status: "failed",
            reason: "timeout",
            message: "Reading took longer than 3 minutes.",
          };
        if (e instanceof Anthropic.APIConnectionTimeoutError)
          return { status: "failed", reason: "timeout", message: "Reading timed out twice." };
        if (e instanceof Anthropic.APIConnectionError)
          return {
            status: "failed",
            reason: "network",
            message: "Couldn't reach the reading service.",
          };
        if (e instanceof Anthropic.RateLimitError)
          return {
            status: "rate_limited",
            message: "The reading service is busy. Try again shortly.",
            retryAfterSeconds: retryAfter(e.headers),
          };
        if (
          e instanceof Anthropic.AuthenticationError ||
          e instanceof Anthropic.PermissionDeniedError
        )
          return {
            status: "unconfigured",
            message:
              "The Anthropic credentials were refused. Run `ant auth login` or check ANTHROPIC_API_KEY.",
          };
        if (e instanceof Anthropic.APIError)
          return {
            status: "failed",
            reason: "api_error",
            message: `The reading service returned an error (${e.status ?? "no status"}).`,
          };
        if (e instanceof Anthropic.AnthropicError)
          return {
            status: "unconfigured",
            message:
              "No Anthropic credentials found. Run `ant auth login` or set ANTHROPIC_API_KEY.",
          };
        throw e;
      }
    },
  };
}
