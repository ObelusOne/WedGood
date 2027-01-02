"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  parseInclusionInput,
  parseItemInput,
  type InclusionField,
  type ItemField,
} from "@/domain/inclusions/input";
import { parseGoodToKnow } from "@/domain/inclusions/good-to-know";
import { extraLineDescription, isNeedKey, isWeddingNeedStatus } from "@/domain/inclusions/needs";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { friendlyProposalError } from "@/server/proposals/errors";
import { createUserClient } from "@/server/supabase/server";
import { loadWeddingSettings } from "@/server/workspace/queries";

/**
 * What a venue or vendor includes (VEN-2, ADR-049). An extra-cost price is written to the record's
 * quote in the same database call, so the quote stays the only stored price. Nothing is sent to
 * anyone and nothing is booked.
 */

export type InclusionActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | {
      status: "error";
      message: string;
      fieldErrors: Partial<Record<InclusionField | ItemField | "body", string>>;
    };

const uuid = z.uuid();
const need = z.string().refine(isNeedKey);
const expected = z.coerce.number().int().min(0);

const fail = (
  message: string,
  fieldErrors: Partial<Record<InclusionField | ItemField | "body", string>> = {},
): InclusionActionState => ({ status: "error", message, fieldErrors });

async function authorized(workspaceId: string): Promise<boolean> {
  try {
    await requireCapability(workspaceId, "vendors.manage");
    return true;
  } catch (e) {
    if (e instanceof ForbiddenError) return false;
    throw e;
  }
}

function friendlyInclusionError(error: { code?: string; message?: string }): string {
  if (error.code === "42501")
    return "You don't have permission to change this. Ask the workspace owner.";
  if (error.code === "22023" && error.message === "priced on several lines")
    return "The quote prices this on more than one line. Change those lines on the quote.";
  if (error.code === "23505") return "That item is already listed here.";
  if (error.code === "54000")
    return "That's the most this can hold. Remove something before adding more.";
  return friendlyProposalError(error);
}

const str = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

function refresh(workspaceId: string) {
  revalidatePath(`/app/${workspaceId}`, "layout");
}

export async function saveInclusion(
  _: InclusionActionState,
  form: FormData,
): Promise<InclusionActionState> {
  const ids = z
    .object({
      workspaceId: uuid,
      candidateId: uuid,
      need,
      version: expected,
      quoteVersion: z.union([z.literal(""), z.coerce.number().int().min(1)]),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      candidateId: form.get("candidateId"),
      need: form.get("need"),
      version: form.get("version"),
      quoteVersion: form.get("quoteVersion") ?? "",
    });
  if (!ids.success || !isNeedKey(ids.data.need)) return fail("Reload the page and try again.");
  const v = ids.data;
  const needKey = ids.data.need;
  if (!(await authorized(v.workspaceId))) return fail(friendlyInclusionError({ code: "42501" }));

  const settings = await loadWeddingSettings(v.workspaceId);
  const parsed = parseInclusionInput(
    {
      status: str(form, "status"),
      quantity: str(form, "quantity"),
      note: str(form, "note"),
      priceMode: str(form, "priceMode"),
      price: str(form, "price"),
      priceQuantity: str(form, "priceQuantity"),
      withPrice: form.get("withPrice") === "yes",
      hasPricedLine: form.get("hasPricedLine") === "yes",
    },
    settings.baseCurrency,
  );
  if (!parsed.ok) return fail("Please check the highlighted details.", parsed.errors);
  const input = parsed.value;

  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("save_candidate_inclusion", {
    p_wedding: v.workspaceId,
    p_candidate: v.candidateId,
    p_need: needKey,
    p_expected_version: v.version,
    p_status: input.status,
    ...(input.quantity !== null && { p_quantity: input.quantity }),
    ...(input.note !== null && { p_note: input.note }),
    ...(input.price && {
      p_set_price: true,
      p_price_mode: input.price.mode,
      p_line_description: extraLineDescription(needKey),
      ...(input.price.amountMinor !== null && { p_price_minor: input.price.amountMinor }),
      ...(input.price.quantity !== null && { p_price_quantity: input.price.quantity }),
      ...(v.quoteVersion !== "" && { p_quote_version: v.quoteVersion }),
    }),
  });
  if (error) return fail(friendlyInclusionError(error));
  refresh(v.workspaceId);
  const created = z.object({ quote_created: z.boolean() }).safeParse(data);
  if (input.price) {
    return {
      status: "ok",
      message:
        created.success && created.data.quote_created
          ? "Saved. The price is on a new quote for this record."
          : "Saved. The price is on this record's quote.",
    };
  }
  return { status: "ok", message: "Saved." };
}

export async function removeInclusion(
  _: InclusionActionState,
  form: FormData,
): Promise<InclusionActionState> {
  const parsed = z
    .object({ workspaceId: uuid, candidateId: uuid, need, version: z.coerce.number().int().min(1) })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      candidateId: form.get("candidateId"),
      need: form.get("need"),
      version: form.get("version"),
    });
  if (!parsed.success) return fail("Reload the page and try again.");
  const v = parsed.data;
  if (!(await authorized(v.workspaceId))) return fail(friendlyInclusionError({ code: "42501" }));
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("remove_candidate_inclusion", {
    p_wedding: v.workspaceId,
    p_candidate: v.candidateId,
    p_need: v.need,
    p_expected_version: v.version,
  });
  if (error) return fail(friendlyInclusionError(error));
  refresh(v.workspaceId);
  return { status: "ok", message: "Cleared. The quote is unchanged." };
}

export async function addInclusionItem(
  _: InclusionActionState,
  form: FormData,
): Promise<InclusionActionState> {
  const ids = z
    .object({ workspaceId: uuid, candidateId: uuid, need, version: z.coerce.number().int().min(1) })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      candidateId: form.get("candidateId"),
      need: form.get("need"),
      version: form.get("version"),
    });
  if (!ids.success || !isNeedKey(ids.data.need)) return fail("Reload the page and try again.");
  const v = ids.data;
  const needKey = ids.data.need;
  if (!(await authorized(v.workspaceId))) return fail(friendlyInclusionError({ code: "42501" }));
  const parsed = parseItemInput(
    { label: str(form, "label"), quantity: str(form, "quantity"), note: str(form, "note") },
    needKey,
  );
  if (!parsed.ok) return fail("Please check the highlighted details.", parsed.errors);
  const item = parsed.value;
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("add_inclusion_item", {
    p_wedding: v.workspaceId,
    p_candidate: v.candidateId,
    p_need: needKey,
    p_expected_version: v.version,
    p_item_key: item.itemKey ?? "",
    p_label: item.label,
    ...(item.quantity !== null && { p_quantity: item.quantity }),
    ...(item.note !== null && { p_note: item.note }),
  });
  if (error) return fail(friendlyInclusionError(error));
  refresh(v.workspaceId);
  return { status: "ok", message: `${item.label} added.` };
}

export async function updateInclusionItem(
  _: InclusionActionState,
  form: FormData,
): Promise<InclusionActionState> {
  const ids = z
    .object({ workspaceId: uuid, itemId: uuid, need, version: z.coerce.number().int().min(1) })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      itemId: form.get("itemId"),
      need: form.get("need"),
      version: form.get("version"),
    });
  if (!ids.success || !isNeedKey(ids.data.need)) return fail("Reload the page and try again.");
  const v = ids.data;
  if (!(await authorized(v.workspaceId))) return fail(friendlyInclusionError({ code: "42501" }));
  const parsed = parseItemInput(
    { label: str(form, "label"), quantity: str(form, "quantity"), note: str(form, "note") },
    ids.data.need,
  );
  if (!parsed.ok) return fail("Please check the highlighted details.", parsed.errors);
  const item = parsed.value;
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("update_inclusion_item", {
    p_wedding: v.workspaceId,
    p_item: v.itemId,
    p_expected_version: v.version,
    p_label: item.label,
    ...(item.quantity !== null && { p_quantity: item.quantity }),
    ...(item.note !== null && { p_note: item.note }),
  });
  if (error) return fail(friendlyInclusionError(error));
  refresh(v.workspaceId);
  return { status: "ok", message: "Item saved." };
}

export async function removeInclusionItem(
  _: InclusionActionState,
  form: FormData,
): Promise<InclusionActionState> {
  const parsed = z
    .object({ workspaceId: uuid, itemId: uuid, version: z.coerce.number().int().min(1) })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      itemId: form.get("itemId"),
      version: form.get("version"),
    });
  if (!parsed.success) return fail("Reload the page and try again.");
  const v = parsed.data;
  if (!(await authorized(v.workspaceId))) return fail(friendlyInclusionError({ code: "42501" }));
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("remove_inclusion_item", {
    p_wedding: v.workspaceId,
    p_item: v.itemId,
    p_expected_version: v.version,
  });
  if (error) return fail(friendlyInclusionError(error));
  refresh(v.workspaceId);
  return { status: "ok", message: "Item removed." };
}

/** The couple's own answer for a need: handled by them or family, not needed, or needed again. */
export async function setWeddingNeed(
  _: InclusionActionState,
  form: FormData,
): Promise<InclusionActionState> {
  const parsed = z
    .object({
      workspaceId: uuid,
      need,
      version: expected,
      status: z.union([z.literal("needed"), z.string().refine(isWeddingNeedStatus)]),
      note: z.string().max(300),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      need: form.get("need"),
      version: form.get("version"),
      status: form.get("status"),
      note: str(form, "note").trim().replace(/\s+/g, " "),
    });
  if (!parsed.success) {
    const tooLong = str(form, "note").trim().length > 300;
    return tooLong
      ? fail("Please check the highlighted details.", {
          note: "Keep the note under 300 characters.",
        })
      : fail("Choose one, then save.");
  }
  const v = parsed.data;
  if (!(await authorized(v.workspaceId))) return fail(friendlyInclusionError({ code: "42501" }));
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("set_wedding_need", {
    p_wedding: v.workspaceId,
    p_need: v.need,
    p_expected_version: v.version,
    ...(v.status !== "needed" && { p_status: v.status }),
    ...(v.status !== "needed" && v.note !== "" && { p_note: v.note }),
  });
  if (error) return fail(friendlyInclusionError(error));
  refresh(v.workspaceId);
  return { status: "ok", message: "Saved." };
}

// ---------------------------------------------------------------- Good to know (ADR-082 amendment)

function friendlyGoodToKnowError(error: { code?: string; message?: string }): string {
  if (error.code === "23505") return "That's already on the list.";
  if (error.code === "54000") return "That's the most the list can hold. Remove a line first.";
  return friendlyInclusionError(error);
}

export async function addGoodToKnow(
  _: InclusionActionState,
  form: FormData,
): Promise<InclusionActionState> {
  const ids = z
    .object({ workspaceId: uuid, candidateId: uuid })
    .safeParse({ workspaceId: form.get("workspaceId"), candidateId: form.get("candidateId") });
  if (!ids.success) return fail("Reload the page and try again.");
  const v = ids.data;
  if (!(await authorized(v.workspaceId))) return fail(friendlyInclusionError({ code: "42501" }));
  const body = parseGoodToKnow(str(form, "body"));
  if (!body.ok) return fail("Please check the highlighted details.", { body: body.error });
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("add_good_to_know", {
    p_wedding: v.workspaceId,
    p_candidate: v.candidateId,
    p_body: body.value,
  });
  if (error) return fail(friendlyGoodToKnowError(error));
  refresh(v.workspaceId);
  return { status: "ok", message: "Added to Good to know." };
}

export async function updateGoodToKnow(
  _: InclusionActionState,
  form: FormData,
): Promise<InclusionActionState> {
  const ids = z
    .object({ workspaceId: uuid, itemId: uuid, version: z.coerce.number().int().min(1) })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      itemId: form.get("itemId"),
      version: form.get("version"),
    });
  if (!ids.success) return fail("Reload the page and try again.");
  const v = ids.data;
  if (!(await authorized(v.workspaceId))) return fail(friendlyInclusionError({ code: "42501" }));
  const body = parseGoodToKnow(str(form, "body"));
  if (!body.ok) return fail("Please check the highlighted details.", { body: body.error });
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("update_good_to_know", {
    p_wedding: v.workspaceId,
    p_item: v.itemId,
    p_expected_version: v.version,
    p_body: body.value,
  });
  if (error)
    return fail(
      friendlyGoodToKnowError(error),
      error.code === "23505" ? { body: "That's already on the list." } : {},
    );
  refresh(v.workspaceId);
  return { status: "ok", message: "Saved." };
}

export async function removeGoodToKnow(
  _: InclusionActionState,
  form: FormData,
): Promise<InclusionActionState> {
  const parsed = z
    .object({ workspaceId: uuid, itemId: uuid, version: z.coerce.number().int().min(1) })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      itemId: form.get("itemId"),
      version: form.get("version"),
    });
  if (!parsed.success) return fail("Reload the page and try again.");
  const v = parsed.data;
  if (!(await authorized(v.workspaceId))) return fail(friendlyInclusionError({ code: "42501" }));
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("remove_good_to_know", {
    p_wedding: v.workspaceId,
    p_item: v.itemId,
    p_expected_version: v.version,
  });
  if (error) return fail(friendlyGoodToKnowError(error));
  refresh(v.workspaceId);
  return { status: "ok", message: "Removed from Good to know." };
}
