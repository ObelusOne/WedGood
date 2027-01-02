// pnpm ai:eval (INTAKE-5, ADR-082): scores the content samples in tests/fixtures/intake/content
// and writes test-results/ai-eval/report.md and report.json. Uses the fixture provider unless
// --provider anthropic is given; then it prints an estimated cost and asks before sending anything
// (--yes skips the question). --record (anthropic only) writes each live answer as the sample's
// new recording; review that diff before committing it. Exits 1 when a gate fails.
//
// Options: --provider fixture|anthropic, --only a.pdf,b.docx, --record, --yes.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { parseAiConfig } from "../src/server/ai/config.ts";
import { estimateReading } from "../src/server/ai/estimate.ts";
import {
  CONTENT_DIR,
  loadContentManifest,
  reportMarkdown,
  runEval,
} from "../src/server/ai/eval.ts";
import { RECORDINGS_DIR } from "../src/server/ai/fixture.ts";
import { createProvider } from "../src/server/ai/index.ts";
import { confirm, money } from "./lib/cli.ts";

const { values } = parseArgs({
  options: {
    provider: { type: "string", default: "fixture" },
    only: { type: "string" },
    record: { type: "boolean", default: false },
    yes: { type: "boolean", default: false },
  },
});

const provider = values.provider;
if (provider !== "fixture" && provider !== "anthropic") {
  console.error("--provider must be fixture or anthropic.");
  process.exit(2);
}
if (values.record && provider !== "anthropic") {
  console.error("--record needs --provider anthropic: only live answers are recorded.");
  process.exit(2);
}

const config = parseAiConfig();
const only = values.only
  ?.split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const manifest = loadContentManifest();
const samples = manifest.samples.filter(
  (s) => (!only || only.includes(s.file)) && !s.file.startsWith("fail-") && s.file !== "slow.txt",
);

if (provider === "anthropic") {
  let total = 0;
  for (const s of samples) {
    const est = await estimateReading(
      {
        bytes: new Uint8Array(readFileSync(join(CONTENT_DIR, s.file))),
        name: s.file,
        mime: s.declared,
      },
      config.model,
    );
    total += est.usd ?? 0;
  }
  console.log(
    `This sends ${samples.length} synthetic sample files to Anthropic (${config.model}, effort ${config.effort}). Estimated at most ${money(total)} in all.`,
  );
  if (!values.yes && !(await confirm("Send them?"))) {
    console.log("Nothing was sent.");
    process.exit(0);
  }
}

const recorded: string[] = [];
const report = await runEval({
  provider: createProvider({ ...config, provider }),
  model: provider === "anthropic" ? config.model : "fixture",
  effort: config.effort,
  // The failure samples test the fixture provider's states; a live model has nothing to play.
  ...(provider === "anthropic" ? { only: samples.map((s) => s.file) } : only ? { only } : {}),
  onReading: (file, reading) => {
    process.stdout.write(`${file}: ${reading.outcome} in ${reading.ms} ms\n`);
    if (!values.record || reading.outcome !== "succeeded" || !reading.answer) return;
    const recording = {
      file: `content/${file}`,
      checksum: reading.checksum,
      promptVersion: reading.promptVersion,
      schemaVersion: reading.schemaVersion,
      recordedBy: `anthropic:${reading.model}`,
      play: "answer",
      model: reading.model,
      usage: reading.usage,
      output: reading.answer,
    };
    writeFileSync(
      join(RECORDINGS_DIR, file.replace(/\.[^.]+$/, ".json")),
      `${JSON.stringify(recording, null, 2)}\n`,
    );
    recorded.push(file);
  },
});

const out = join(process.cwd(), "test-results", "ai-eval");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(out, "report.md"), reportMarkdown(report));

console.log("");
for (const g of report.summary.gates)
  console.log(`${g.passed ? "pass" : "FAIL"}  ${g.name}: ${g.detail}`);
console.log(
  `\nMedian ${report.summary.medianMs} ms; tokens ${report.summary.tokens.input} in, ${report.summary.tokens.output} out, ${report.summary.tokens.cacheRead} cache reads; estimated ${money(report.summary.estimatedCostUsd)}.`,
);
console.log(`Report: ${join(out, "report.md")}`);
if (recorded.length > 0)
  console.log(
    `Recorded ${recorded.length} answers in ${RECORDINGS_DIR}. Review the diff before committing.`,
  );
process.exit(report.summary.passed ? 0 : 1);
