"use client";

import { useState } from "react";
import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import { SelectField } from "@/components/ui/select-field";
import { useTrayActionState, useTrayClose } from "@/components/ui/tray";
import {
  describeBulkAction,
  parseBulkAction,
  planBulk,
  type BulkActionType,
  type BulkItem,
} from "@/domain/candidates/bulk";
import { VENDOR_CATEGORIES, type CandidateKind } from "@/domain/candidates/categories";
import { MOVABLE_STAGES, stageLabel } from "@/domain/proposals/stages";
import { bulkUpdateCandidates, type BulkActionState } from "@/server/candidates/bulk";

const idle: BulkActionState = { status: "idle" };
const PREVIEW_NAMES = 6;
const TYPE_MAX = 60;

/** "No type" as a choice, kept apart from "nothing chosen yet". */
const NONE = "__none__";

/** The value a change starts with: one that would change something, where there is a list. */
function startValue(
  kind: CandidateKind,
  items: readonly BulkItem[],
  type: BulkActionType,
  favorite: boolean,
): string {
  switch (type) {
    case "stage":
      return MOVABLE_STAGES.find((s) => !items.every((i) => i.stage === s)) ?? "contacted";
    case "category":
      if (kind === "venue") return "";
      return (
        VENDOR_CATEGORIES.find((c) => !items.every((i) => i.category === c.value))?.value ??
        VENDOR_CATEGORIES[0]!.value
      );
    case "favorite":
      return String(favorite);
    case "remove":
      return "";
  }
}

function names(list: readonly BulkItem[]) {
  const shown = list.slice(0, PREVIEW_NAMES).map((i) => i.name);
  return list.length <= PREVIEW_NAMES
    ? shown.join(", ")
    : `${shown.join(", ")} and ${list.length - PREVIEW_NAMES} more`;
}

/**
 * One bulk change on saved venues or vendors, laid out as the guest list's (ADR-071): the value to
 * set, a preview made with the same rules as the database (`planBulk`), then save. Nothing saves
 * until the confirm button.
 */
export function BulkConfirmForm({
  kind,
  workspaceId,
  items,
  type,
  favorite,
  venueCategories,
}: {
  kind: CandidateKind;
  workspaceId: string;
  items: readonly (BulkItem & { version: number })[];
  type: BulkActionType;
  /** For favorites: add (true) or remove (false), as chosen from the menu. */
  favorite: boolean;
  /** Existing venue types, offered in the type picker. */
  venueCategories: readonly string[];
}) {
  const [state, formAction, pending] = useTrayActionState(bulkUpdateCandidates, idle);
  const close = useTrayClose();
  const [value, setValue] = useState(() => startValue(kind, items, type, favorite));
  const [drafts, setDrafts] = useState<string[]>([]);

  // An empty venue type means nothing is chosen yet; "No type" clears it.
  const sent = value === NONE ? "" : value;
  const action = parseBulkAction(kind, type, sent);
  const ready = action !== null && !(type === "category" && kind === "venue" && value === "");
  const plan = action ? planBulk(kind, items, action) : null;
  const changing = plan?.change.length ?? 0;

  return (
    <form action={formAction} className="space-y-5" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="action" value={type} />
      <input type="hidden" name="value" value={sent} />
      <input
        type="hidden"
        name="items"
        value={JSON.stringify(items.map((i) => ({ id: i.id, version: i.version })))}
      />

      {type === "stage" && (
        <SelectField
          label="Set to"
          value={value}
          onChange={(e) => setValue(e.currentTarget.value)}
          hint="Booked and cancelled come from the booking, so they're never changed here."
        >
          {MOVABLE_STAGES.map((s) => (
            <option key={s} value={s}>
              {stageLabel(s)}
            </option>
          ))}
        </SelectField>
      )}
      {type === "category" && kind === "vendor" && (
        <SelectField
          label="Type of vendor"
          value={value}
          onChange={(e) => setValue(e.currentTarget.value)}
        >
          {VENDOR_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </SelectField>
      )}
      {type === "category" && kind === "venue" && (
        <SearchSelect
          label="Type of venue"
          options={[
            { value: NONE, label: "No type" },
            ...[...venueCategories, ...drafts]
              .sort((a, b) => a.localeCompare(b))
              .map((c) => ({ value: c, label: c, detail: drafts.includes(c) ? "New" : undefined })),
          ]}
          value={value}
          onChange={setValue}
          onCreate={(q) => {
            const name = q.replace(/\s+/g, " ").trim().slice(0, TYPE_MAX);
            if (!name) return;
            const known = venueCategories.find((c) => c.toLowerCase() === name.toLowerCase());
            if (!known && !drafts.includes(name)) setDrafts((d) => [...d, name]);
            setValue(known ?? name);
          }}
          createLabel={(q) => `Add new type “${q}”`}
          placeholder="Choose a type"
          searchPlaceholder="Search or type a new one…"
          hint="Choose No type to clear it."
        />
      )}

      {plan && (
        <section
          aria-label="What will happen"
          aria-live="polite"
          className="space-y-2 rounded-card border border-border-hairline bg-surface-sunken p-4 text-body-sm"
          data-testid="bulk-preview"
        >
          <p className="text-body-md font-semibold text-ink">
            {changing === 0
              ? "Nothing to change."
              : `${changing} will change${type === "remove" ? " and leave your list" : ""}.`}
          </p>
          {plan.change.length > 0 && <p className="text-ink-muted">{names(plan.change)}</p>}
          {plan.unchanged.length > 0 && (
            <p className="text-ink-muted">
              <span className="font-semibold text-ink">Already set:</span> {names(plan.unchanged)}
            </p>
          )}
          {plan.skipped.length > 0 && (
            <ul className="space-y-1">
              {plan.skipped.slice(0, PREVIEW_NAMES).map(({ item, reason }) => (
                <li key={item.id} className="flex gap-1.5 text-status-pending-fg">
                  <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span>
                    <span className="font-semibold">{item.name} skipped.</span> {reason}
                  </span>
                </li>
              ))}
              {plan.skipped.length > PREVIEW_NAMES && (
                <li className="text-status-pending-fg">
                  {plan.skipped.length - PREVIEW_NAMES} more skipped.
                </li>
              )}
            </ul>
          )}
          {type === "category" && kind === "venue" && drafts.includes(value) && changing > 0 && (
            <p className="text-ink-muted">Adds a new type of venue, {value}.</p>
          )}
          {type === "remove" && changing > 0 && (
            <p className="text-ink-muted">
              Their quotes, notes and history are kept, but they no longer appear on your lists.
            </p>
          )}
        </section>
      )}

      {state.status === "error" && (
        <p role="alert" className="rounded-control bg-danger-bg p-3 text-body-sm text-on-danger-bg">
          {state.message}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="quiet" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!ready || changing === 0 || pending}>
          {pending
            ? "Saving…"
            : action && ready
              ? `${describeBulkAction(kind, action)} (${changing})`
              : "Choose a value"}
        </Button>
      </div>
    </form>
  );
}
