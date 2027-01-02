/**
 * The fixture provider (INTAKE-5, ADR-082): the default for development, tests and CI. It answers
 * only for the committed sample files, with the recording for that file's checksum and the current
 * prompt and schema versions, and plays the failure samples' states. For any other file it says it
 * has no answer. It never invents one and never sends anything anywhere. The one thing it adapts
 * is the saved-record reference, which it points at the record of the same name in the wedding
 * being read (`placeRecordRef`).
 */
import "server-only";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { NO_USAGE } from "./prices";
import { recordRef } from "./prompt";
import type { ModelProvider, ProviderOutcome, StructuredRequest } from "./provider";
import { TEST_SAMPLE_CONTEXT } from "./test-sample";

// Recordings are for development and tests; they are read at run time and never bundled or traced.
export const RECORDINGS_DIR = join(
  /*turbopackIgnore: true*/ process.cwd(),
  "tests",
  "fixtures",
  "intake",
  "recordings",
);

export const PLAYS = ["answer", "timeout", "refusal", "invalid_output", "slow"] as const;

export const recordingSchema = z.object({
  /** The sample, relative to tests/fixtures/intake. */
  file: z.string(),
  checksum: z.string().regex(/^[0-9a-f]{64}$/),
  promptVersion: z.string(),
  schemaVersion: z.string(),
  /** "hand-written" for answers written with the sample, or the model a live run was recorded from. */
  recordedBy: z.string(),
  play: z.enum(PLAYS),
  model: z.string(),
  usage: z
    .object({
      inputTokens: z.number().int().min(0),
      outputTokens: z.number().int().min(0),
      cacheReadTokens: z.number().int().min(0),
      cacheWriteTokens: z.number().int().min(0),
    })
    .default(NO_USAGE),
  output: z.unknown().optional(),
});
export type Recording = z.infer<typeof recordingSchema>;

export function loadRecordings(dir = RECORDINGS_DIR): Recording[] {
  let names: string[];
  try {
    names = readdirSync(/*turbopackIgnore: true*/ dir).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  return names.map((name) => {
    const parsed = recordingSchema.safeParse(
      JSON.parse(readFileSync(join(/*turbopackIgnore: true*/ dir, name), "utf8")),
    );
    if (!parsed.success) throw new Error(`Recording ${name} is not valid: ${parsed.error.message}`);
    return parsed.data;
  });
}

/**
 * The saved records every recording was made for, in their reference order: the content
 * manifest's sample wedding (r1 Harbour Hall Example, r2 Lens & Light Example, r3 Bloom Example
 * Florals). A test holds TEST_SAMPLE_CONTEXT to the manifest.
 */
export const RECORDED_RECORD_NAMES: readonly string[] = TEST_SAMPLE_CONTEXT.records.map(
  (r) => r.name,
);

const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");

/**
 * A recording names a saved record by its place in the sample wedding's list, but the wedding
 * being read numbers its own records (in name order). So the recorded reference is moved to the
 * record with the same name in the list that was sent, or to null when this wedding has no record
 * of that name, as a model would answer. An answer without a recorded reference is played as
 * recorded. Returns a copy, leaving the recording itself unchanged.
 */
export function placeRecordRef(
  output: unknown,
  sent: readonly string[],
  recorded: readonly string[] = RECORDED_RECORD_NAMES,
): unknown {
  if (typeof output !== "object" || output === null || !("from" in output)) return output;
  const from = output.from;
  if (typeof from !== "object" || from === null || !("recordRef" in from)) return output;
  const place = typeof from.recordRef === "string" ? /^r(\d{1,4})$/.exec(from.recordRef) : null;
  const name = place ? recorded[Number(place[1]) - 1] : undefined;
  // A reference outside the sample list is left for the answer check to refuse.
  if (name === undefined) return output;
  const at = sent.findIndex((n) => nameKey(n) === nameKey(name));
  return { ...output, from: { ...from, recordRef: at >= 0 ? recordRef(at) : null } };
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    });
  });

export function createFixtureProvider(
  options: { recordings?: readonly Recording[]; dir?: string; slowMs?: number } = {},
): ModelProvider {
  let cache: readonly Recording[] | null = options.recordings ?? null;
  const all = () => (cache ??= loadRecordings(options.dir));
  const slowMs = options.slowMs ?? 10_000;
  return {
    id: "fixture",
    async generateStructured(request: StructuredRequest, opts): Promise<ProviderOutcome> {
      const { checksum, promptVersion, schemaVersion } = request.key;
      const forFile = all().filter((r) => r.checksum === checksum);
      const match = forFile.find(
        (r) => r.promptVersion === promptVersion && r.schemaVersion === schemaVersion,
      );
      if (!match) {
        return {
          status: "unconfigured",
          message:
            forFile.length > 0
              ? `The test reader has this sample only for an older prompt or schema (prompt ${forFile[0]!.promptVersion}, schema ${forFile[0]!.schemaVersion}). Record it again with pnpm ai:eval --record.`
              : "The test reader only knows the sample files.",
        };
      }
      switch (match.play) {
        case "timeout":
          return { status: "failed", reason: "timeout", message: "Reading took too long." };
        case "refusal":
          return { status: "refused", message: "The reader declined this file.", category: null };
        case "slow":
          try {
            await sleep(slowMs, opts?.signal);
          } catch {
            return { status: "failed", reason: "timeout", message: "Reading took too long." };
          }
          break;
        default:
          break;
      }
      return {
        status: "succeeded",
        output: placeRecordRef(match.output ?? null, request.recordNames),
        model: match.model,
        usage: match.usage,
        fallbackUsed: false,
      };
    },
  };
}
