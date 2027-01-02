import "server-only";
import { readIntakeFile } from "@/server/intake/readers";
import { estimateCostUsd } from "./prices";
import { MAX_PDF_PAGES_SENT } from "./read-document";

/**
 * A rough estimate of what reading a file would cost, shown before a paid run (INTAKE-5). Based
 * on the file's size as read: about 2,500 tokens a PDF page (text and the page image), 1,600 for a
 * photo, a token per four characters of text, plus the fixed instructions and schema and a
 * generous allowance for the answer and thinking. Deliberately on the high side; never billing.
 */
const INSTRUCTIONS_TOKENS = 6_000;
const ANSWER_TOKENS = 6_000;

export async function estimateReading(
  file: { bytes: Uint8Array; name: string; mime: string },
  model: string,
): Promise<{ inputTokens: number; outputTokens: number; usd: number | null }> {
  const read = await readIntakeFile(file.bytes, file.name, file.mime);
  let fileTokens = 0;
  if (read.ok) {
    if (read.reader === "pdf") fileTokens = Math.min(read.parts.length, MAX_PDF_PAGES_SENT) * 2_500;
    else if (read.reader === "image") fileTokens = 1_600;
    else fileTokens = Math.ceil(read.parts.reduce((n, p) => n + p.body.length, 0) / 4);
  }
  const inputTokens = INSTRUCTIONS_TOKENS + fileTokens;
  const usd = estimateCostUsd(model, {
    inputTokens,
    outputTokens: ANSWER_TOKENS,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
  return { inputTokens, outputTokens: ANSWER_TOKENS, usd };
}
