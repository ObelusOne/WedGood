import "server-only";
import { after } from "next/server";
import { z } from "zod";
import { EXTRACTION_SCHEMA_VERSION } from "@/domain/intake/extraction";
import { parseAiConfig, type AiConfig } from "@/server/ai/config";
import { createProvider } from "@/server/ai/index";
import { PROMPT_VERSION, type ReadContext } from "@/server/ai/prompt";
import { readDocument } from "@/server/ai/read-document";
import type { ReaderName, TextPart } from "@/server/intake/readers/types";
import { createAdminClient } from "@/server/supabase/admin";

/**
 * Reading a To check item in the app (INTAKE-6, ADR-082). A reading starts when the owner has
 * turned reading on, either after an upload or from "Read it for me". The start is recorded by the
 * database, which checks the switch and the caps under one lock; the reading itself runs after the
 * response (`after`), and its outcome is recorded whatever happens, so a run never stays "reading".
 * Runs are written with the service role only after the caller's access was checked by the action.
 */

const BUCKET = "wedding-documents";

export type StartResult =
  | { status: "started"; count: number }
  | { status: "off" }
  | { status: "not_set_up"; message: string }
  | { status: "limit_reached"; limit: "wedding" | "daily" }
  | { status: "failed"; message: string };

function config(): AiConfig | null {
  try {
    return parseAiConfig();
  } catch {
    return null;
  }
}

/** Reading is usable on this server: a provider is configured. Says why not otherwise. */
export function readingServerState():
  | { ok: true; provider: "fixture" | "anthropic"; model: string; effort: string }
  | { ok: false; message: string } {
  const c = config();
  if (!c) return { ok: false, message: "The reading settings on this server are invalid." };
  if (c.provider === "off")
    return { ok: false, message: "Reading isn't set up on this server (AI_PROVIDER is off)." };
  return { ok: true, provider: c.provider, model: c.model, effort: c.effort };
}

/**
 * Starts a reading for each item (in order), for `userId`, whose access to the items the caller
 * has checked. Stops at the first cap reached; the items already started keep reading.
 */
export async function startReadings(
  workspaceId: string,
  userId: string,
  itemIds: readonly string[],
): Promise<StartResult> {
  const c = config();
  if (!c || c.provider === "off") {
    return {
      status: "not_set_up",
      message: readingServerState().ok ? "" : "Reading isn't set up on this server.",
    };
  }
  const admin = createAdminClient();
  if (!admin)
    return { status: "not_set_up", message: "Private storage isn't set up on this server." };

  // The saved records the request will name r1, r2, … (names only are sent).
  const records = await admin
    .from("candidates")
    .select("id")
    .eq("wedding_id", workspaceId)
    .is("archived_at", null)
    .order("name")
    .limit(300);
  if (records.error) return { status: "failed", message: "Couldn't start reading. Try again." };
  const recordIds = records.data.map((r) => r.id);

  let count = 0;
  for (const item of itemIds) {
    const { data, error } = await admin.rpc("begin_extraction_run", {
      p_wedding: workspaceId,
      p_item: item,
      p_user: userId,
      p_provider: c.provider,
      p_model: c.provider === "anthropic" ? c.model : "fixture",
      p_effort: c.effort,
      p_prompt_version: PROMPT_VERSION,
      p_schema_version: EXTRACTION_SCHEMA_VERSION,
      p_record_ids: recordIds,
      p_files_per_wedding_day: c.filesPerWeddingDay,
      p_daily_limit_micros: Math.round(c.dailyLimitUsd * 1_000_000),
    });
    if (error)
      return count > 0
        ? { status: "started", count }
        : { status: "failed", message: "Couldn't start reading. Try again." };
    const started = z
      .discriminatedUnion("status", [
        z.object({ status: z.literal("started"), run: z.uuid() }),
        z.object({ status: z.literal("off") }),
        z.object({ status: z.literal("limit_reached"), limit: z.enum(["wedding", "daily"]) }),
      ])
      .parse(data);
    if (started.status === "off")
      return count > 0 ? { status: "started", count } : { status: "off" };
    if (started.status === "limit_reached")
      return count > 0
        ? { status: "started", count }
        : { status: "limit_reached", limit: started.limit };
    count += 1;
    const run = started.run;
    after(() => performRun(run, c));
  }
  return { status: "started", count };
}

const partsSchema = z.array(
  z.object({
    position: z.number(),
    kind: z.enum(["page", "paragraph", "table", "sheet", "field", "message", "image"]),
    label: z.string(),
    body: z.string(),
    cells: z.array(z.array(z.object({ r: z.string(), v: z.string() }))).nullable(),
    image_only: z.boolean(),
    truncated: z.boolean(),
  }),
);

/** Does the reading and records its outcome. Never throws: any failure is recorded as failed. */
export async function performRun(runId: string, c: AiConfig): Promise<void> {
  const admin = createAdminClient();
  if (!admin) return;
  const finish = async (result: Record<string, unknown>) => {
    await admin.rpc("finish_extraction_run", { p_run: runId, p_result: result as never });
  };
  try {
    const run = await admin
      .from("extraction_runs")
      .select("id, wedding_id, document_id, record_ids, status")
      .eq("id", runId)
      .maybeSingle();
    if (run.error || !run.data || run.data.status !== "reading") return;
    const w = run.data.wedding_id;
    const [doc, texts, wedding, events, records] = await Promise.all([
      admin
        .from("documents")
        .select("storage_key, mime, title, scan_status, archived_at")
        .eq("id", run.data.document_id)
        .maybeSingle(),
      admin
        .from("document_texts")
        .select("position, kind, label, body, cells, image_only, truncated, reader, reader_version")
        .eq("document_id", run.data.document_id)
        .order("position")
        .limit(2000),
      admin
        .from("weddings")
        .select("base_currency, date, timezone, target_guest_count")
        .eq("id", w)
        .maybeSingle(),
      admin
        .from("events")
        .select("name, target_attendance, local_date, created_at")
        .eq("wedding_id", w)
        .order("local_date", { nullsFirst: false })
        .order("created_at")
        .limit(50),
      run.data.record_ids.length > 0
        ? admin.from("candidates").select("id, name, kind, category").in("id", run.data.record_ids)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (
      doc.error ||
      !doc.data ||
      texts.error ||
      wedding.error ||
      !wedding.data ||
      events.error ||
      records.error
    ) {
      await finish({
        outcome: "failed",
        reason: "api_error",
        message: "Couldn't load this file to read it.",
      });
      return;
    }
    if (doc.data.archived_at !== null || !["unscanned", "clean"].includes(doc.data.scan_status)) {
      await finish({
        outcome: "failed",
        reason: "unavailable",
        message: "This file isn't available to read.",
      });
      return;
    }
    const file = await admin.storage.from(BUCKET).download(doc.data.storage_key);
    if (file.error || !file.data) {
      await finish({
        outcome: "failed",
        reason: "api_error",
        message: "Couldn't open the stored file.",
      });
      return;
    }
    const bytes = new Uint8Array(await file.data.arrayBuffer());
    const stored = partsSchema.safeParse(texts.data);
    const first = texts.data[0];
    const byId = new Map((records.data ?? []).map((r) => [r.id, r]));
    const context: ReadContext = {
      currency: wedding.data.base_currency,
      weddingDate: wedding.data.date,
      timeZone: wedding.data.timezone,
      guestTarget: wedding.data.target_guest_count,
      planningCount: events.data[0]?.target_attendance ?? null,
      events: events.data.map((e) => e.name),
      // Names only, in the order the run recorded (r1, r2, …); a removed record keeps its place.
      records: run.data.record_ids.map((id) => {
        const r = byId.get(id);
        return r
          ? {
              name: r.name,
              kind: r.kind === "venue" ? ("venue" as const) : ("vendor" as const),
              category: r.category,
            }
          : { name: "(removed)", kind: "vendor" as const, category: "other" };
      }),
    };
    const reading = await readDocument({
      bytes,
      fileName: doc.data.title,
      mime: doc.data.mime,
      context,
      provider: createProvider(c),
      model: c.provider === "anthropic" ? c.model : "fixture",
      effort: c.effort,
      ...(stored.success && stored.data.length > 0 && first
        ? {
            stored: {
              reader: first.reader as ReaderName,
              readerVersion: first.reader_version,
              parts: stored.data.map((p): TextPart => ({
                kind: p.kind,
                label: p.label,
                body: p.body,
                ...(p.cells && { cells: p.cells }),
                ...(p.image_only && { image_only: true }),
                ...(p.truncated && { truncated: true }),
              })),
            },
          }
        : {}),
    });
    await finish({
      outcome: reading.outcome,
      reason: reading.reason,
      message: reading.message,
      reader: reading.reader?.name ?? null,
      readerVersion: reading.reader?.version ?? null,
      model: reading.model,
      fallbackUsed: reading.fallbackUsed,
      inputTokens: reading.usage.inputTokens,
      outputTokens: reading.usage.outputTokens,
      cacheReadTokens: reading.usage.cacheReadTokens,
      cacheWriteTokens: reading.usage.cacheWriteTokens,
      estimatedCostMicros:
        reading.estimatedCostUsd === null ? null : Math.round(reading.estimatedCostUsd * 1_000_000),
      ms: reading.ms,
      partsSent: reading.partsSent,
      cut: reading.cut,
      answer: reading.answer,
      evidence: reading.evidence,
      validationErrors: reading.validationErrors,
    });
  } catch {
    await finish({
      outcome: "failed",
      reason: "api_error",
      message: "Something went wrong while reading this file.",
    }).catch(() => undefined);
  }
}

/** What a start means, in the couple's words; null when reading is simply off. */
export function startMessage(r: StartResult): string | null {
  switch (r.status) {
    case "started":
      return r.count === 1 ? "Reading it now." : `Reading ${r.count} files now.`;
    case "limit_reached":
      return r.limit === "daily"
        ? "Reading is paused until tomorrow: today's spending limit is reached. You can still fill it in yourself."
        : "Reading is paused until tomorrow: this wedding has read today's number of files. You can still fill it in yourself.";
    case "off":
      return null;
    case "not_set_up":
      return "Reading isn't set up on this server. You can still fill it in yourself.";
    case "failed":
      return r.message;
  }
}
