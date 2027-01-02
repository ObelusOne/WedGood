// A live request to Anthropic (INTAKE-5). Runs only with AI_PROVIDER=anthropic and credentials
// (ANTHROPIC_API_KEY or an `ant auth login` profile); otherwise it is reported as skipped. It sends
// one small synthetic sample (a pasted email, a few hundred tokens) and costs about a cent.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseAiConfig } from "./config";
import { loadContentManifest } from "./eval";
import { createProvider } from "./index";
import { readDocument } from "./read-document";

const live = process.env.AI_PROVIDER === "anthropic";

describe.skipIf(!live)("live reading (AI_PROVIDER=anthropic)", () => {
  it("reads the pasted quote email into a valid, checked answer", async () => {
    const config = parseAiConfig();
    const manifest = loadContentManifest();
    const file = "quote-email.txt";
    const r = await readDocument({
      bytes: new Uint8Array(
        readFileSync(join(process.cwd(), "tests", "fixtures", "intake", "content", file)),
      ),
      fileName: file,
      mime: "text/plain",
      context: manifest.context,
      provider: createProvider(config),
      model: config.model,
      effort: config.effort,
    });
    expect(r.message).toBeNull();
    expect(r.outcome).toBe("succeeded");
    expect(r.answer?.documentType.value).toBe("quote");
    expect(r.evidence.some((e) => e.status === "checked")).toBe(true);
    expect(r.usage.inputTokens).toBeGreaterThan(0);
  }, 200_000);
});
