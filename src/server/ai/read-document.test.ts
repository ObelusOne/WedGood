import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { runEval } from "./eval";
import { createFixtureProvider } from "./fixture";
import { PROMPT_VERSION, SYSTEM_PROMPT, type ReadContext } from "./prompt";
import type { ModelProvider, ProviderOutcome, StructuredRequest } from "./provider";
import { readDocument } from "./read-document";

const CONTENT = join(process.cwd(), "tests", "fixtures", "intake", "content");
const ctx: ReadContext = {
  currency: "USD",
  weddingDate: "2027-09-11",
  timeZone: "America/New_York",
  guestTarget: 120,
  planningCount: 110,
  events: ["Ceremony", "Reception"],
  records: [{ name: "Harbour Hall Example", kind: "venue", category: "venue" }],
};

/** A provider that keeps what it was sent and answers with `answer`. */
function capturing(answer: (req: StructuredRequest) => ProviderOutcome) {
  const sent: StructuredRequest[] = [];
  const provider: ModelProvider = {
    id: "anthropic",
    generateStructured: (req) => {
      sent.push(req);
      return Promise.resolve(answer(req));
    },
  };
  return { provider, sent };
}
const unconfigured = (): ProviderOutcome => ({ status: "unconfigured", message: "no" });
const read = (file: string, mime: string, provider: ModelProvider) =>
  readDocument({
    bytes: new Uint8Array(readFileSync(join(CONTENT, file))),
    fileName: file,
    mime,
    context: ctx,
    provider,
    model: "claude-opus-5-5",
    effort: "medium",
  });

describe("what is sent", () => {
  it("sends the fixed instructions, the minimal context and a PDF as the file itself", async () => {
    const { provider, sent } = capturing(unconfigured);
    const r = await read("quote-plusplus.pdf", "application/pdf", provider);
    const req = sent[0]!;
    expect(req.system).toBe(SYSTEM_PROMPT);
    expect(req.key.promptVersion).toBe(PROMPT_VERSION);
    expect(req.key.checksum).toBe(r.checksum);
    expect(req.content.map((c) => c.type)).toEqual(["text", "pdf", "text"]);
    const context = (req.content[0] as { text: string }).text;
    expect(context).toContain("Currency: USD");
    expect(context).toContain("Wedding date: 2027-09-11");
    expect(context).toContain("r1: Harbour Hall Example (venue)");
    // Only the minimal context: no guests, addresses, budgets or notes.
    expect(context).not.toMatch(/budget|address|note|guest list/i);
    expect(r.outcome).toBe("unconfigured");
  });

  it("sends Word, Excel and text as numbered parts, sheets with their cells", async () => {
    const { provider, sent } = capturing(unconfigured);
    await read(
      "caterer-prices.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      provider,
    );
    const text = (sent[0]!.content[1] as { text: string }).text;
    expect(text).toContain("[Part 1: Sheet: Menus]");
    expect(text).toContain("B2: 78");
    expect(text).toContain("[Part 2: Sheet: Extras]");
  });

  it("draws a photo again as a JPEG without its camera details", async () => {
    const withExif = await sharp({
      create: { width: 40, height: 30, channels: 3, background: "#fff" },
    })
      .withExif({ IFD0: { Make: "ExampleCam", Model: "X1" } })
      .jpeg()
      .toBuffer();
    const { provider, sent } = capturing(unconfigured);
    await readDocument({
      bytes: new Uint8Array(withExif),
      fileName: "p.jpg",
      mime: "image/jpeg",
      context: ctx,
      provider,
      model: "m",
      effort: "low",
    });
    const image = sent[0]!.content[1] as { type: string; mediaType: string; data: string };
    expect(image).toMatchObject({ type: "image", mediaType: "image/jpeg" });
    const meta = await sharp(Buffer.from(image.data, "base64")).metadata();
    expect(meta.exif).toBeUndefined();
  });

  it("sends only the first 40 pages of a long PDF and says so", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 42; i++)
      doc
        .addPage([300, 300])
        .drawText(`Page ${i} of a long brochure`, { x: 20, y: 150, size: 12, font });
    const bytes = await doc.save();
    const { provider, sent } = capturing(unconfigured);
    const r = await readDocument({
      bytes,
      fileName: "long.pdf",
      mime: "application/pdf",
      context: ctx,
      provider,
      model: "m",
      effort: "low",
    });
    expect(r).toMatchObject({ partsSent: 40, cut: true });
    expect(r.parts).toHaveLength(42);
    const sentPdf = await PDFDocument.load(
      Buffer.from((sent[0]!.content[1] as { data: string }).data, "base64"),
    );
    expect(sentPdf.getPageCount()).toBe(40);
  });

  it("refuses a file the readers can't read, before sending anything", async () => {
    const { provider, sent } = capturing(unconfigured);
    const r = await readDocument({
      bytes: new Uint8Array([0, 1, 2]),
      fileName: "x.pdf",
      mime: "application/pdf",
      context: ctx,
      provider,
      model: "m",
      effort: "low",
    });
    expect(r.outcome).toBe("unreadable");
    expect(sent).toHaveLength(0);
  });
});

describe("what comes back", () => {
  it("fails a run whose answer doesn't validate, and checks nothing from it", async () => {
    const { provider } = capturing(() => ({
      status: "succeeded",
      output: { documentType: { value: "quote", reason: "x" } },
      model: "claude-opus-5-5",
      usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
      fallbackUsed: false,
    }));
    const r = await read("quote-plusplus.pdf", "application/pdf", provider);
    expect(r).toMatchObject({
      outcome: "failed",
      reason: "invalid_output",
      answer: null,
      evidence: [],
    });
    expect(r.validationErrors.length).toBeGreaterThan(0);
    expect(r.estimatedCostUsd).toBeGreaterThan(0);
  });

  it("refuses a record reference that wasn't sent", async () => {
    const recording = JSON.parse(
      readFileSync(join(CONTENT, "..", "recordings", "deposit-receipt.json"), "utf8"),
    ) as { output: { from: { recordRef: string } } };
    recording.output.from.recordRef = "r3";
    const { provider } = capturing(() => ({
      status: "succeeded",
      output: recording.output,
      model: "m",
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      fallbackUsed: false,
    }));
    const r = await read("deposit-receipt.pdf", "application/pdf", provider);
    expect(r.validationErrors).toContain("from.recordRef: r3 was not sent");
  });

  it("returns a checked reading, its pricing and the record it is from", async () => {
    const r = await read("deposit-receipt.pdf", "application/pdf", createFixtureProvider());
    expect(r.outcome).toBe("succeeded");
    expect(r.record).toEqual({ ref: "r1", index: 0, name: "Harbour Hall Example" });
    expect(r.evidence.every((e) => e.status === "checked")).toBe(true);
    expect(r.evidence.find((e) => e.path === "receipt.last4")?.value).toBe("4242");
  });

  it("with the fixture provider, guesses the record by its name in this wedding's own order", async () => {
    const readFor = (records: ReadContext["records"]) =>
      readDocument({
        bytes: new Uint8Array(readFileSync(join(CONTENT, "florist-contract.pdf"))),
        fileName: "florist-contract.pdf",
        mime: "application/pdf",
        context: { ...ctx, records },
        provider: createFixtureProvider(),
        model: "fixture",
        effort: "medium",
      });
    // The recording names the florist r3 (the sample wedding's order); here it is r1.
    const inOrder = await readFor([
      { name: "Bloom Example Florals", kind: "vendor", category: "florist" },
      { name: "Harbour Hall Example", kind: "venue", category: "venue" },
      { name: "Lens & Light Example", kind: "vendor", category: "photographer" },
    ]);
    expect(inOrder.outcome).toBe("succeeded");
    expect(inOrder.record).toEqual({ ref: "r1", index: 0, name: "Bloom Example Florals" });
    // A wedding without that florist gets no guess, and the reading still succeeds.
    const without = await readFor([
      { name: "Harbour Hall Example", kind: "venue", category: "venue" },
    ]);
    expect(without.outcome).toBe("succeeded");
    expect(without.record).toBeNull();
    expect(without.answer?.from.name?.value).toBe("Bloom Example Florals");
  });

  it("marks every value on a scanned page as seen, not checked", async () => {
    const r = await read("scanned-brochure.pdf", "application/pdf", createFixtureProvider());
    expect(r.parts[0]?.image_only).toBe(true);
    expect(new Set(r.evidence.map((e) => e.status))).toEqual(new Set(["seen"]));
  });
});

describe("the eval on the fixture provider (runs in CI)", () => {
  it("passes every gate", async () => {
    const report = await runEval({
      provider: createFixtureProvider({ slowMs: 5 }),
      model: "fixture",
      effort: "medium",
    });
    const failed = report.summary.gates.filter((g) => !g.passed);
    expect(failed).toEqual([]);
    expect(report.samples).toHaveLength(21);
    expect(report.summary.estimatedCostUsd).toBe(0);
  });
});
