// pnpm ai:try <file> (INTAKE-5, ADR-082): reads one local file through the reading pipeline and
// prints each value with its source and evidence check, then tokens, time and estimated cost.
// No database; saves nothing unless --out is given. With the anthropic provider it asks before
// sending the file (--yes skips the question).
//
// Options: --provider off|fixture|anthropic (default AI_PROVIDER, else fixture), --context <file.json>
// (wedding date, currency, guest count, events, saved records), --out <file.json>, --json, --yes.
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { canPrefill, type EvidenceResult } from "../src/domain/intake/evidence.ts";
import { formatMinor } from "../src/domain/money/money.ts";
import { parseAiConfig, PROVIDERS } from "../src/server/ai/config.ts";
import { estimateReading } from "../src/server/ai/estimate.ts";
import { createProvider } from "../src/server/ai/index.ts";
import type { ReadContext } from "../src/server/ai/prompt.ts";
import { readDocument } from "../src/server/ai/read-document.ts";
import { confirm, money, typeFromName } from "./lib/cli.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    provider: { type: "string" },
    context: { type: "string" },
    out: { type: "string" },
    json: { type: "boolean", default: false },
    yes: { type: "boolean", default: false },
  },
});

const path = positionals[0];
if (!path) {
  console.error(
    "Usage: pnpm ai:try <file> [--provider fixture|anthropic] [--context ctx.json] [--out reading.json] [--json] [--yes]",
  );
  process.exit(2);
}

const contextSchema = z.object({
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default("USD"),
  weddingDate: z.string().nullable().default(null),
  timeZone: z.string().default("America/New_York"),
  guestTarget: z.number().int().positive().nullable().default(null),
  planningCount: z.number().int().positive().nullable().default(null),
  events: z.array(z.string()).default([]),
  records: z
    .array(z.object({ name: z.string(), kind: z.enum(["venue", "vendor"]), category: z.string() }))
    .default([]),
});

const config = parseAiConfig();
const provider = z.enum(PROVIDERS).parse(values.provider ?? config.provider);
const context: ReadContext = contextSchema.parse(
  values.context ? JSON.parse(readFileSync(values.context, "utf8")) : {},
);
const bytes = new Uint8Array(readFileSync(path));
const name = basename(path);
const mime = typeFromName(name);

if (provider === "anthropic") {
  const est = await estimateReading({ bytes, name, mime }, config.model);
  console.log(
    `This sends ${name} to Anthropic (${config.model}, effort ${config.effort}). Estimated at most ${money(est.usd)} (about ${est.inputTokens} tokens in, ${est.outputTokens} out).`,
  );
  if (!values.yes && !(await confirm("Send it?"))) {
    console.log("Nothing was sent.");
    process.exit(0);
  }
}

const reading = await readDocument({
  bytes,
  fileName: name,
  mime,
  context,
  provider: createProvider({ ...config, provider }),
  model: provider === "anthropic" ? config.model : provider,
  effort: config.effort,
});

if (values.out) {
  writeFileSync(values.out, `${JSON.stringify(reading, null, 2)}\n`);
  console.log(`Saved the reading to ${values.out}.`);
}
if (values.json) {
  console.log(JSON.stringify(reading.answer, null, 2));
  process.exit(reading.outcome === "succeeded" ? 0 : 1);
}

const where = (part: number | null) =>
  part === null ? "" : reading.reader?.name === "pdf" ? `page ${part}` : `part ${part}`;
console.log(`\n${name}: ${reading.outcome}${reading.message ? ` (${reading.message})` : ""}`);
console.log(
  `Read as ${reading.reader?.name ?? "?"} v${reading.reader?.version ?? "?"}: ${reading.parts.length} parts, ${reading.partsSent} sent${reading.cut ? " (only the first pages)" : ""}. Prompt v${reading.promptVersion}, schema v${reading.schemaVersion}.`,
);
for (const e of reading.validationErrors) console.log(`  invalid: ${e}`);
if (reading.answer) {
  const a = reading.answer;
  console.log(`\nType: ${a.documentType.value} (${a.documentType.reason})`);
  console.log(
    `Currency: ${a.currency ?? "not stated"}. Record: ${reading.record ? `${reading.record.ref} ${reading.record.name}` : "none matched"}.`,
  );
  if (a.instructionsInFile)
    console.log("The file contains instructions to the reader. They were reported, not followed.");
  const shown = (e: EvidenceResult) =>
    e.kind === "money" && typeof e.value === "number"
      ? formatMinor(e.value, a.currency ?? context.currency)
      : e.kind === "percent" && typeof e.value === "number"
        ? `${e.value / 100}%`
        : String(e.value);
  console.log("\nValues:");
  for (const e of reading.evidence) {
    const mark = {
      checked: "checked",
      seen: "seen, check it",
      not_found: "COULDN'T CONFIRM",
      worked_out: "worked out",
    }[e.status];
    console.log(
      `  ${e.label}: ${shown(e)}  [${mark}${canPrefill(e) ? "" : ", not prefilled"}]${e.quote ? `  ${where(e.part)}: "${e.quote}"` : ""}${e.why ? `  (${e.why})` : ""}`,
    );
  }
  for (const n of reading.pricing?.notes ?? [])
    console.log(
      `  pricing: ${n.flag}${n.option !== null ? ` (option ${n.option + 1})` : ""}: ${n.words}`,
    );
  for (const c of a.contradictions)
    console.log(
      `  contradiction about ${c.about}: ${c.sources.map((s) => `"${s.quote}"`).join(" vs ")}`,
    );
  console.log(`\nStill to ask: ${a.missing.length > 0 ? a.missing.join(", ") : "nothing"}`);
}
const sent = reading.outcome === "succeeded" || reading.usage.inputTokens > 0;
console.log(
  !sent
    ? "\nNothing was read by a model, so there is no cost."
    : `\nModel ${reading.model}${reading.fallbackUsed ? " (fallback)" : ""}. Tokens: ${reading.usage.inputTokens} in, ${reading.usage.outputTokens} out, ${reading.usage.cacheReadTokens} cache reads. Time ${reading.ms} ms. Estimated cost ${money(reading.estimatedCostUsd)}.`,
);
process.exit(reading.outcome === "succeeded" ? 0 : 1);
