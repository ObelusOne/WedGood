// Small helpers shared by the reading scripts (INTAKE-5).
import { createInterface } from "node:readline/promises";
import { extname } from "node:path";

/** Asks a yes/no question on the terminal. Without a terminal the answer is no. */
export async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${question} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

const TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".csv": "text/csv",
  ".txt": "text/plain",
  ".eml": "text/plain",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".heic": "image/heic",
};

/** The type a file name suggests; the readers check the bytes themselves. */
export function typeFromName(name: string): string {
  return TYPES[extname(name).toLowerCase()] ?? "application/octet-stream";
}

export const money = (usd: number | null) => (usd === null ? "no estimate" : `$${usd.toFixed(4)}`);
