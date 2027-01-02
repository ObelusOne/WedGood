import Anthropic from "@anthropic-ai/sdk";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAnthropicProvider, type AnthropicClient } from "./anthropic";
import { AiConfigError, parseAiConfig } from "./config";
import { loadContentManifest } from "./eval";
import {
  createFixtureProvider,
  loadRecordings,
  placeRecordRef,
  RECORDED_RECORD_NAMES,
  RECORDINGS_DIR,
  type Recording,
} from "./fixture";
import { estimateCostUsd } from "./prices";
import { offProvider, type StructuredRequest } from "./provider";

const request = (
  checksum = "a".repeat(64),
  over: Partial<StructuredRequest["key"]> = {},
): StructuredRequest => ({
  system: "s",
  content: [{ type: "text", text: "t" }],
  schema: { type: "object" },
  maxTokens: 100,
  key: { checksum, promptVersion: "1", schemaVersion: "1", ...over },
  recordNames: [],
});

describe("configuration", () => {
  it("defaults to the fixture provider outside production and off in production", () => {
    expect(parseAiConfig({})).toMatchObject({
      provider: "fixture",
      model: "claude-opus-5-5",
      effort: "medium",
      debug: false,
    });
    expect(parseAiConfig({ NODE_ENV: "production" }).provider).toBe("off");
    expect(parseAiConfig({ AI_PROVIDER: "", AI_EFFORT: "" }).provider).toBe("fixture");
  });

  it("reads every setting and refuses bad ones with all the reasons", () => {
    expect(
      parseAiConfig({
        AI_PROVIDER: "anthropic",
        AI_MODEL: "claude-sonnet-5-5",
        AI_EFFORT: "high",
        AI_DAILY_LIMIT_USD: "2.5",
        AI_FILES_PER_WEDDING_DAY: "10",
      }),
    ).toMatchObject({
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      effort: "high",
      dailyLimitUsd: 2.5,
      filesPerWeddingDay: 10,
    });
    try {
      parseAiConfig({ AI_PROVIDER: "openai", AI_EFFORT: "extreme" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AiConfigError);
      expect((e as AiConfigError).issues).toHaveLength(2);
    }
  });

  it("never allows the debug panel in production", () => {
    expect(() => parseAiConfig({ NODE_ENV: "production", AI_DEBUG: "on" })).toThrow(/production/);
    expect(parseAiConfig({ AI_DEBUG: "on" }).debug).toBe(true);
  });
});

describe("the off provider", () => {
  it("says reading isn't set up", async () => {
    expect((await offProvider.generateStructured(request())).status).toBe("unconfigured");
  });
});

describe("the fixture provider", () => {
  const rec = (over: Partial<Recording>): Recording => ({
    file: "content/x.pdf",
    checksum: "b".repeat(64),
    promptVersion: "1",
    schemaVersion: "1",
    recordedBy: "hand-written",
    play: "answer",
    model: "fixture",
    usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
    output: { ok: true },
    ...over,
  });

  it("answers a known sample with its recording for the same prompt and schema", async () => {
    const p = createFixtureProvider({ recordings: [rec({})] });
    expect(await p.generateStructured(request("b".repeat(64)))).toEqual({
      status: "succeeded",
      output: { ok: true },
      model: "fixture",
      usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
      fallbackUsed: false,
    });
  });

  it("never invents an answer for another file, and says when a recording is out of date", async () => {
    const p = createFixtureProvider({ recordings: [rec({})] });
    expect(await p.generateStructured(request("c".repeat(64)))).toEqual({
      status: "unconfigured",
      message: "The test reader only knows the sample files.",
    });
    const stale = await p.generateStructured(request("b".repeat(64), { promptVersion: "2" }));
    expect(stale.status).toBe("unconfigured");
    expect(stale.status === "unconfigured" && stale.message).toMatch(/older prompt or schema/);
  });

  it("plays the failure states", async () => {
    const p = createFixtureProvider({
      slowMs: 20,
      recordings: [
        rec({ checksum: "1".repeat(64), play: "timeout" }),
        rec({ checksum: "2".repeat(64), play: "refusal" }),
        rec({ checksum: "3".repeat(64), play: "slow" }),
      ],
    });
    expect((await p.generateStructured(request("1".repeat(64)))).status).toBe("failed");
    expect((await p.generateStructured(request("2".repeat(64)))).status).toBe("refused");
    const started = Date.now();
    expect((await p.generateStructured(request("3".repeat(64)))).status).toBe("succeeded");
    expect(Date.now() - started).toBeGreaterThanOrEqual(15);
  });

  it("points a recorded record at the record of the same name in this wedding, not the same place", async () => {
    // Recorded for the sample wedding, where the florist is r3.
    const output = { from: { name: "Bloom Example Florals", recordRef: "r3" }, currency: "USD" };
    const p = createFixtureProvider({ recordings: [rec({ output })] });
    const answer = async (recordNames: string[]) => {
      const r = await p.generateStructured({ ...request("b".repeat(64)), recordNames });
      return r.status === "succeeded" ? r.output : r;
    };
    // This wedding numbers its records in name order: the florist is first.
    expect(
      await answer(["Bloom Example Florals", "Harbour Hall Example", "Lens & Light Example"]),
    ).toEqual({ from: { name: "Bloom Example Florals", recordRef: "r1" }, currency: "USD" });
    expect(await answer(["Harbour Hall Example", "  bloom example   FLORALS "])).toMatchObject({
      from: { recordRef: "r2" },
    });
    // No record of that name (or none at all): no guess, as a model would answer.
    expect(await answer(["Orchid Example Florals", "Harbour Hall Example"])).toMatchObject({
      from: { recordRef: null },
    });
    expect(await answer([])).toMatchObject({ from: { recordRef: null } });
    // The recording itself is left as recorded.
    expect(output.from.recordRef).toBe("r3");
  });

  it("plays an answer without a recorded reference, or one outside the sample list, as recorded", () => {
    const names = ["Bloom Example Florals", "Harbour Hall Example"];
    const none = { from: { name: "Harbour Hall Example", recordRef: null } };
    expect(placeRecordRef(none, names)).toBe(none);
    const outside = { from: { name: "x", recordRef: "r9" } };
    expect(placeRecordRef(outside, names)).toBe(outside);
    expect(placeRecordRef(null, names)).toBeNull();
    expect(placeRecordRef({ documentType: "quote" }, names)).toEqual({ documentType: "quote" });
    expect(RECORDED_RECORD_NAMES).toEqual(loadContentManifest().context.records.map((r) => r.name));
  });

  it("has a valid recording and an expected answer for every content sample", () => {
    const recordings = loadRecordings();
    const manifest = loadContentManifest();
    expect(manifest.samples).toHaveLength(21);
    for (const s of manifest.samples)
      expect(
        recordings.some((r) => r.file === `content/${s.file}`),
        s.file,
      ).toBe(true);
    expect(readdirSync(RECORDINGS_DIR).filter((f) => f.endsWith(".json"))).toHaveLength(21);
    expect(
      readdirSync(join(RECORDINGS_DIR, "..", "content")).filter((f) =>
        f.endsWith(".expected.json"),
      ),
    ).toHaveLength(21);
  });
});

describe("the Anthropic provider, with a stand-in client", () => {
  type Sent = Parameters<Anthropic["beta"]["messages"]["stream"]>[0];
  const fake = (result: (sent: Sent) => unknown) => {
    const sent: Sent[] = [];
    const client = {
      beta: {
        messages: {
          stream: (params: Sent) => {
            sent.push(params);
            return {
              finalMessage: async () => {
                const r = result(params);
                if (r instanceof Error) throw r;
                return r;
              },
            };
          },
        },
      },
    } as unknown as AnthropicClient;
    return { client, sent };
  };
  const message = (over: Record<string, unknown>) => ({
    model: "claude-opus-5-5",
    stop_reason: "end_turn",
    stop_details: null,
    content: [{ type: "text", text: '{"documentType":"quote"}' }],
    usage: {
      input_tokens: 1000,
      output_tokens: 200,
      cache_read_input_tokens: 800,
      cache_creation_input_tokens: 0,
      iterations: [],
    },
    ...over,
  });
  const provider = (client: AnthropicClient) =>
    createAnthropicProvider({ model: "claude-opus-5-5", effort: "medium" }, { client });

  it("sends the configured model and effort, structured output, the fallback and a cached system prompt", async () => {
    const { client, sent } = fake(() => message({}));
    const out = await provider(client).generateStructured(request());
    expect(out).toMatchObject({
      status: "succeeded",
      output: { documentType: "quote" },
      model: "claude-opus-5-5",
      usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 800, cacheWriteTokens: 0 },
      fallbackUsed: false,
    });
    const p = sent[0]!;
    expect(p).toMatchObject({
      model: "claude-opus-5-5",
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: { type: "object" } },
      },
      system: [{ type: "text", text: "s", cache_control: { type: "ephemeral" } }],
    });
  });

  it("records which model answered when the fallback ran", async () => {
    const { client } = fake(() =>
      message({
        model: "claude-opus-4-8",
        usage: { input_tokens: 1, output_tokens: 1, iterations: [{ type: "fallback_message" }] },
      }),
    );
    expect(await provider(client).generateStructured(request())).toMatchObject({
      model: "claude-opus-4-8",
      fallbackUsed: true,
    });
  });

  it("turns a refusal, a cut-off answer and non-JSON into failures, never partial answers", async () => {
    const refusal = fake(() =>
      message({
        stop_reason: "refusal",
        stop_details: { type: "refusal", category: "cyber", explanation: null },
      }),
    );
    expect(await provider(refusal.client).generateStructured(request())).toMatchObject({
      status: "refused",
      category: "cyber",
    });
    const cut = fake(() => message({ stop_reason: "max_tokens" }));
    expect(await provider(cut.client).generateStructured(request())).toMatchObject({
      status: "failed",
      reason: "max_tokens",
    });
    const junk = fake(() => message({ content: [{ type: "text", text: '{"documentType":' }] }));
    expect(await provider(junk.client).generateStructured(request())).toMatchObject({
      status: "failed",
      reason: "invalid_output",
    });
  });

  it("maps the SDK's errors to outcomes", async () => {
    const cases: [Error, Record<string, unknown>][] = [
      [
        new Anthropic.RateLimitError(429, {}, "busy", new Headers({ "retry-after": "7" })),
        { status: "rate_limited", retryAfterSeconds: 7 },
      ],
      [new Anthropic.AuthenticationError(401, {}, "no", new Headers()), { status: "unconfigured" }],
      [
        new Anthropic.InternalServerError(500, {}, "oops", new Headers()),
        { status: "failed", reason: "api_error" },
      ],
      [new Anthropic.APIConnectionTimeoutError(), { status: "failed", reason: "timeout" }],
      [
        new Anthropic.APIConnectionError({ message: "down" }),
        { status: "failed", reason: "network" },
      ],
      [new Anthropic.APIUserAbortError(), { status: "failed", reason: "timeout" }],
    ];
    for (const [error, want] of cases) {
      const { client } = fake(() => error);
      expect(
        await provider(client).generateStructured(request()),
        error.constructor.name,
      ).toMatchObject(want);
    }
  });
});

describe("cost estimates", () => {
  it("prices a reading from the dated table, and gives none for an unknown model", () => {
    expect(
      estimateCostUsd("claude-opus-5-5", {
        inputTokens: 1_000_000,
        outputTokens: 100_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
    ).toBe(6);
    expect(
      estimateCostUsd("claude-opus-5-5", {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 1_000_000,
        cacheWriteTokens: 0,
      }),
    ).toBe(0.2);
    expect(
      estimateCostUsd("not-a-model", {
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
    ).toBeNull();
    expect(
      estimateCostUsd("fixture", {
        inputTokens: 5,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
    ).toBe(0);
  });
});

describe("the connection test's sample", () => {
  it("is the committed email sample and its wedding, so the test reader knows it", async () => {
    const { readFileSync } = await import("node:fs");
    const { TEST_SAMPLE_CONTEXT, TEST_SAMPLE_TEXT } = await import("./test-sample");
    const file = join(RECORDINGS_DIR, "..", "content", "quote-email.txt");
    expect(TEST_SAMPLE_TEXT).toBe(readFileSync(file, "utf8"));
    expect(TEST_SAMPLE_CONTEXT).toEqual(loadContentManifest().context);
  });
});
