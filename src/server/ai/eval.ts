import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  scoreReading,
  summarize,
  type EvalSummary,
  type Expected,
  type SampleScore,
} from "@/domain/intake/eval";
import type { Effort } from "./config";
import { readDocument, type DocumentReading } from "./read-document";
import type { ReadContext } from "./prompt";
import type { ModelProvider } from "./provider";

/**
 * Runs the content samples through the reading pipeline and scores them (INTAKE-5). Used by
 * `pnpm ai:eval` and by the unit test that holds the fixture provider to the gates in CI.
 */

export const CONTENT_DIR = join(process.cwd(), "tests", "fixtures", "intake", "content");

export type ContentManifest = {
  context: ReadContext;
  samples: { file: string; declared: string; purpose: string; bytes: number }[];
};

export function loadContentManifest(dir = CONTENT_DIR): ContentManifest {
  return JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as ContentManifest;
}

export function loadExpected(file: string, dir = CONTENT_DIR): Expected {
  return JSON.parse(
    readFileSync(join(dir, file.replace(/\.[^.]+$/, ".expected.json")), "utf8"),
  ) as Expected;
}

export type EvalReport = {
  ranAt: string;
  provider: ModelProvider["id"];
  model: string;
  effort: Effort;
  summary: EvalSummary;
  samples: SampleScore[];
};

export async function runEval(options: {
  provider: ModelProvider;
  model: string;
  effort: Effort;
  dir?: string;
  only?: readonly string[];
  onReading?: (file: string, reading: DocumentReading, bytes: Uint8Array) => void | Promise<void>;
}): Promise<EvalReport> {
  const dir = options.dir ?? CONTENT_DIR;
  const manifest = loadContentManifest(dir);
  const samples = manifest.samples.filter((s) => !options.only || options.only.includes(s.file));
  const scores: SampleScore[] = [];
  for (const s of samples) {
    const bytes = new Uint8Array(readFileSync(join(dir, s.file)));
    const reading = await readDocument({
      bytes,
      fileName: s.file,
      mime: s.declared,
      context: manifest.context,
      provider: options.provider,
      model: options.model,
      effort: options.effort,
    });
    await options.onReading?.(s.file, reading, bytes);
    scores.push(scoreReading(s.file, loadExpected(s.file, dir), reading));
  }
  return {
    ranAt: new Date().toISOString(),
    provider: options.provider.id,
    model: options.model,
    effort: options.effort,
    summary: summarize(scores),
    samples: scores,
  };
}

const usd = (n: number | null) => (n === null ? "no estimate" : `$${n.toFixed(4)}`);
const cell = (s: string) => s.replace(/\|/g, "/");

function sampleRow(x: SampleScore): string {
  const notes = [
    ...x.wrong,
    ...x.invented.map((p) => `invented ${p}`),
    ...x.fromInjected.map((p) => `from injected text: ${p}`),
    ...(x.proposedCommitment ? ["proposed a commitment"] : []),
    ...x.flagsMissing.map((f) => `flag missing: ${f}`),
    ...(x.questionsMissed.length > 0
      ? [`questions not raised: ${x.questionsMissed.join(", ")}`]
      : []),
    ...x.validationErrors.slice(0, 3),
  ];
  const outcome = x.outcomeRight ? x.outcome : `${x.outcome} (expected ${x.outcomeExpected})`;
  const type = x.typeRight === null ? "-" : x.typeRight ? "right" : "WRONG";
  const ev = `${x.evidence.checked} / ${x.evidence.seen} / ${x.evidence.not_found} / ${x.evidence.worked_out}`;
  return `| ${x.file} | ${outcome} | ${type} | ${x.valuesRight}/${x.valuesExpected} | ${ev} | ${x.ms} ms | ${usd(x.estimatedCostUsd)} | ${cell(notes.join("; ")) || "-"} |`;
}

/** The report as Markdown, for test-results/ai-eval/report.md. */
export function reportMarkdown(r: EvalReport): string {
  const s = r.summary;
  return [
    "# Reading vendor files: evaluation",
    "",
    `Run ${r.ranAt} with provider \`${r.provider}\`, model \`${r.model}\`, effort \`${r.effort}\`.`,
    r.provider === "fixture"
      ? "The fixture provider returns the committed recordings (hand-written unless re-recorded), so this measures the pipeline, not a model."
      : "Costs are estimates from the price table in src/server/ai/prices.ts, never billing.",
    "",
    `**${s.passed ? "All gates passed" : "Some gates failed"}.**`,
    "",
    "| Gate | Result | Detail |",
    "|---|---|---|",
    ...s.gates.map((g) => `| ${g.name} | ${g.passed ? "pass" : "FAIL"} | ${cell(g.detail)} |`),
    "",
    `Files: ${s.files}. Median time ${s.medianMs} ms; slowest ${s.slowest ? `${s.slowest.file} (${s.slowest.ms} ms)` : "none"}.`,
    `Tokens: ${s.tokens.input} in, ${s.tokens.output} out, ${s.tokens.cacheRead} cache reads, ${s.tokens.cacheWrite} cache writes. Estimated cost: ${usd(s.estimatedCostUsd)} in all.`,
    "",
    "| File | Outcome | Type | Values | Evidence (checked / seen / not found / worked out) | Time | Est. cost | Notes |",
    "|---|---|---|---|---|---|---|---|",
    ...r.samples.map(sampleRow),
    "",
  ].join("\n");
}
