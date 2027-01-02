"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  intakeBatchError,
  isIntakeStatus,
  parsePastedMessage,
  parseRecordChoice,
} from "@/domain/intake/paste";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { createAdminClient } from "@/server/supabase/admin";
import { createUserClient } from "@/server/supabase/server";
import { addIntakeFiles, addIntakeText, friendlyIntakeError, startReadingNewItems } from "./add";

export type IntakeActionState =
  | { status: "idle" }
  | {
      status: "ok";
      message: string;
      /** The To check items the add created, when it created any (in order). */
      itemIds?: string[];
    }
  | {
      status: "error";
      message: string;
      fieldErrors: Record<string, string>;
      values: Record<string, string>;
    };

const uuid = z.uuid();
const idemKey = z.string().min(8).max(128);

function fail(
  message: string,
  fieldErrors: Record<string, string> = {},
  values: Record<string, string> = {},
): IntakeActionState {
  return { status: "error", message, fieldErrors, values };
}

async function authorize(workspaceId: string): Promise<IntakeActionState | null> {
  try {
    await requireCapability(workspaceId, "budget.manage");
    return null;
  } catch (e) {
    if (e instanceof ForbiddenError) return fail(friendlyIntakeError({ code: "42501" }));
    throw e;
  }
}

const refresh = (workspaceId: string) => revalidatePath(`/app/${workspaceId}`, "layout");
const text = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

const EMPTY_INPUT_NAMES = new Set(["", "blob", "undefined"]);

/**
 * A file input left empty still sends an empty, unnamed File. After a server action decodes it,
 * its name reads "undefined" (or "" or "blob", depending on the runtime). Those are skipped. An
 * empty file the person actually chose keeps its name and is refused.
 */
function chosenFiles(form: FormData, name: string): File[] | null {
  const entries = form.getAll(name);
  const files: File[] = [];
  for (const entry of entries) {
    if (!(entry instanceof File)) return null;
    if (entry.size === 0 && EMPTY_INPUT_NAMES.has(entry.name)) continue;
    files.push(entry);
  }
  return files;
}

const VALUE_FIELDS = ["mode", "record", "text", "sender", "subject"] as const;

/**
 * "Add from a file or message" (ADR-082, INTAKE-1). Files and photos go through the ADR-020
 * pipeline unchanged (the bytes decide the type; the browser never writes storage), pasted text is
 * stored as a private text document, and each becomes a To check item. With "Keep the photos as
 * one document" (INTAKE-9), two or more photos become one PDF in the order shown. Every file in a
 * batch is checked before any is stored; keys derived from the form's key and each file's
 * checksum make a retry return the same documents and items.
 */
export async function addToCheck(_: IntakeActionState, form: FormData): Promise<IntakeActionState> {
  const values = Object.fromEntries(VALUE_FIELDS.map((f) => [f, text(form, f)]));
  const ids = z
    .object({ workspaceId: uuid, key: idemKey })
    .safeParse({ workspaceId: form.get("workspaceId"), key: form.get("idempotencyKey") });
  if (!ids.success) return fail("Reload the page and try again.", {}, values);
  const { workspaceId, key } = ids.data;
  const denied = await authorize(workspaceId);
  if (denied) return denied;

  const admin = createAdminClient();
  if (!admin) {
    return fail(
      "Uploads aren't set up on this server yet, so nothing was saved. The owner needs to configure private storage.",
      {},
      values,
    );
  }

  const record = parseRecordChoice(values.record ?? "");
  if (!record) {
    return fail("Please check the highlighted details.", { record: "Choose whose it is." }, values);
  }
  const supabase = await createUserClient();
  if (record.kind === "saved") {
    const found = await supabase
      .from("candidates")
      .select("id")
      .eq("wedding_id", workspaceId)
      .eq("id", record.candidateId)
      .is("archived_at", null)
      .maybeSingle();
    if (found.error || !found.data) {
      return fail(
        "That venue or vendor isn't available any more. Reload and choose again.",
        { record: "Choose whose it is." },
        values,
      );
    }
  }

  if (values.mode === "paste") {
    const parsed = parsePastedMessage({
      text: values.text ?? "",
      sender: values.sender,
      subject: values.subject,
    });
    if (!parsed.ok) return fail("Please check the highlighted details.", parsed.errors, values);
    const added = await addIntakeText(supabase, admin, {
      workspaceId,
      key,
      record,
      message: parsed.value,
    });
    if (!added.ok) return fail(added.message, {}, values);
    refresh(workspaceId);
    const reading = await startReadingNewItems(workspaceId, added.itemIds);
    return {
      status: "ok",
      message: ["Added to To check.", reading].filter(Boolean).join(" "),
      itemIds: added.itemIds,
    };
  }

  if (values.mode !== "files") return fail("Reload the page and try again.", {}, values);
  const chosen = chosenFiles(form, "files");
  const photos = chosenFiles(form, "photos");
  if (chosen === null || photos === null) {
    return fail("Check the files and try again.", { files: "Choose valid files." }, values);
  }
  const batch = [
    ...chosen.map((file) => ({ file, source: "file" as const })),
    ...photos.map((file) => ({ file, source: "photo" as const })),
  ];
  const batchError = intakeBatchError(batch.map(({ file }) => file));
  if (batchError) return fail("Check the files and try again.", { files: batchError }, values);

  const entries = await Promise.all(
    batch.map(async ({ file, source }) => ({
      name: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
      declaredMime: file.type,
      source,
    })),
  );
  const result = await addIntakeFiles(supabase, admin, {
    workspaceId,
    key,
    record,
    entries,
    combinePhotos: form.get("combinePhotos") === "on",
  });
  if (!result.ok) {
    if (result.added > 0) refresh(workspaceId);
    return result.field === "files"
      ? fail("Check the files and try again.", { files: result.message }, values)
      : fail(result.message, {}, values);
  }
  const added = result.itemIds.length;
  refresh(workspaceId);
  const reading = await startReadingNewItems(workspaceId, result.itemIds);
  return {
    status: "ok",
    itemIds: result.itemIds,
    message: [
      added === 1 ? "Added to To check." : `${added} files added to To check.`,
      result.pages > 0 ? `The ${result.pages} photos were kept as one document.` : null,
      result.repeated > 0 ? "A file chosen twice was added once." : null,
      reading,
    ]
      .filter(Boolean)
      .join(" "),
  };
}

const STATUS_MESSAGES = {
  done: "Marked as done.",
  dismissed: "Dismissed. The file is still kept with your documents.",
  to_check: "Moved back to To check.",
} as const;

export async function setIntakeStatus(
  _: IntakeActionState,
  form: FormData,
): Promise<IntakeActionState> {
  const parsed = z
    .object({
      workspaceId: uuid,
      itemId: uuid,
      version: z.coerce.number().int().min(1),
      status: z.string().refine(isIntakeStatus),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      itemId: form.get("itemId"),
      version: form.get("version"),
      status: form.get("status"),
    });
  if (!parsed.success || !isIntakeStatus(parsed.data.status)) {
    return fail("Reload the page and try again.");
  }
  const { workspaceId, itemId, version, status } = parsed.data;
  const denied = await authorize(workspaceId);
  if (denied) return denied;
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("set_intake_status", {
    p_wedding: workspaceId,
    p_item: itemId,
    p_expected_version: version,
    p_status: status,
  });
  if (error) return fail(friendlyIntakeError(error));
  refresh(workspaceId);
  return { status: "ok", message: STATUS_MESSAGES[status] };
}
