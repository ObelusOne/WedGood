"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseAiConfig } from "@/server/ai/config";
import { createProvider } from "@/server/ai/index";
import { readDocument } from "@/server/ai/read-document";
import { TEST_SAMPLE_CONTEXT, TEST_SAMPLE_NAME, TEST_SAMPLE_TEXT } from "@/server/ai/test-sample";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { createUserClient } from "@/server/supabase/server";
import { startMessage, startReadings } from "./reading";

/**
 * Reading actions (INTAKE-6, ADR-082): "Read it for me" on an item, the owner's switch, and Test
 * the connection. Nothing here saves details: a reading only fills the review screen, which the
 * couple checks and saves through the existing save.
 */

export type ReadingActionState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

const str = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

export async function readItem(_: ReadingActionState, form: FormData): Promise<ReadingActionState> {
  const parsed = z
    .object({ workspaceId: z.uuid(), itemId: z.uuid() })
    .safeParse({ workspaceId: str(form, "workspaceId"), itemId: str(form, "itemId") });
  if (!parsed.success) return { status: "error", message: "Reload the page and try again." };
  const { workspaceId, itemId } = parsed.data;
  let userId: string;
  try {
    userId = (await requireCapability(workspaceId, "budget.manage")).user.id;
  } catch (e) {
    if (e instanceof ForbiddenError)
      return { status: "error", message: "Only members who manage documents can read files." };
    throw e;
  }
  // The item must be visible to this member (RLS), not only exist.
  const supabase = await createUserClient();
  const item = await supabase
    .from("intake_items")
    .select("id, status")
    .eq("wedding_id", workspaceId)
    .eq("id", itemId)
    .maybeSingle();
  if (item.error || !item.data) return { status: "error", message: "This item isn't available." };
  if (item.data.status !== "to_check")
    return { status: "error", message: "Move it back to To check to read it again." };
  const result = await startReadings(workspaceId, userId, [itemId]);
  revalidatePath(`/app/${workspaceId}`, "layout");
  const message = startMessage(result);
  if (result.status === "started") return { status: "ok", message: message ?? "Reading it now." };
  if (result.status === "off")
    return {
      status: "error",
      message: "Reading is off for this wedding. The owner can turn it on in Settings.",
    };
  return { status: "error", message: message ?? "Couldn't start reading." };
}

export async function setReadingEnabled(
  _: ReadingActionState,
  form: FormData,
): Promise<ReadingActionState> {
  const parsed = z
    .object({ workspaceId: z.uuid(), enabled: z.enum(["on", "off"]) })
    .safeParse({ workspaceId: str(form, "workspaceId"), enabled: str(form, "enabled") });
  if (!parsed.success) return { status: "error", message: "Reload the page and try again." };
  const { workspaceId, enabled } = parsed.data;
  try {
    await requireCapability(workspaceId, "workspace.manage");
  } catch (e) {
    if (e instanceof ForbiddenError)
      return { status: "error", message: "Only an owner can turn reading on or off." };
    throw e;
  }
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("set_reading_enabled", {
    p_wedding: workspaceId,
    p_enabled: enabled === "on",
  });
  if (error)
    return {
      status: "error",
      message:
        error.code === "42501"
          ? "Only an owner can turn reading on or off."
          : "Couldn't save. Try again.",
    };
  revalidatePath(`/app/${workspaceId}`, "layout");
  return {
    status: "ok",
    message:
      enabled === "on"
        ? "Reading is on. New files are read as they're added."
        : "Reading is off. Nothing is sent.",
  };
}

/**
 * Reads the built-in made-up sample with the configured provider, so the owner can see reading
 * works before using it. Saves nothing and isn't counted as a wedding's file.
 */
export async function testReadingConnection(
  _: ReadingActionState,
  form: FormData,
): Promise<ReadingActionState> {
  const workspaceId = z.uuid().safeParse(str(form, "workspaceId"));
  if (!workspaceId.success) return { status: "error", message: "Reload the page and try again." };
  try {
    await requireCapability(workspaceId.data, "workspace.manage");
  } catch (e) {
    if (e instanceof ForbiddenError)
      return { status: "error", message: "Only an owner can test the connection." };
    throw e;
  }
  let config;
  try {
    config = parseAiConfig();
  } catch {
    return { status: "error", message: "The reading settings on this server are invalid." };
  }
  if (config.provider === "off")
    return {
      status: "error",
      message: "Reading isn't set up on this server (AI_PROVIDER is off).",
    };
  const reading = await readDocument({
    bytes: new TextEncoder().encode(TEST_SAMPLE_TEXT),
    fileName: TEST_SAMPLE_NAME,
    mime: "text/plain",
    context: TEST_SAMPLE_CONTEXT,
    provider: createProvider(config),
    model: config.provider === "anthropic" ? config.model : "fixture",
    effort: config.effort,
  });
  if (reading.outcome !== "succeeded")
    return {
      status: "error",
      message: `The test didn't work: ${reading.message ?? reading.outcome}`,
    };
  const checked = reading.evidence.filter((e) => e.status === "checked").length;
  const cost =
    reading.estimatedCostUsd === null ? "no estimate" : `$${reading.estimatedCostUsd.toFixed(3)}`;
  return {
    status: "ok",
    message:
      config.provider === "fixture"
        ? `The test reader works: ${checked} values read from the sample and checked. It only knows the sample files; nothing was sent.`
        : `Connected: ${checked} values read from the sample and checked, in ${(reading.ms / 1000).toFixed(1)} seconds (about ${cost}).`,
  };
}
