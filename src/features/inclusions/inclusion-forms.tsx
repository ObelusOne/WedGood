"use client";

import { CircleAlert } from "lucide-react";
import { useActionState, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { RemoveRecordButton } from "@/components/ui/remove-record-button";
import { SelectField } from "@/components/ui/select-field";
import { TextAreaField } from "@/components/ui/text-area-field";
import { TextField } from "@/components/ui/text-field";
import { useToast } from "@/components/ui/toast";
import { TrayButton, useTrayActionState, TrayFooter } from "@/components/ui/tray";
import { needsPrice } from "@/domain/inclusions/inclusions";
import {
  INCLUSION_STATUSES,
  WEDDING_NEED_STATUSES,
  type InclusionStatus,
  type WeddingNeedStatus,
} from "@/domain/inclusions/needs";
import { GOOD_TO_KNOW_MAX_LENGTH } from "@/domain/inclusions/good-to-know";
import {
  addGoodToKnow,
  addInclusionItem,
  removeGoodToKnow,
  removeInclusion,
  removeInclusionItem,
  saveInclusion,
  setWeddingNeed,
  updateGoodToKnow,
  updateInclusionItem,
  type InclusionActionState,
} from "@/server/inclusions/actions";
import { readInclusionsFromWebsite } from "@/server/inclusions/website-actions";

const idle: InclusionActionState = { status: "idle" };

function Feedback({ state, pending }: { state: InclusionActionState; pending: boolean }) {
  return (
    <div aria-live="polite" className="min-h-6 text-body-md">
      {pending ? (
        <p className="text-ink-muted">Saving…</p>
      ) : state.status === "error" ? (
        <p role="alert" className="text-danger">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}

const STATUS_HINTS: Record<InclusionStatus, string> = {
  included: "Comes with them at no extra cost",
  extra: "They offer it for an added price",
  must_use: "You have to use theirs, not bring your own",
  not_offered: "You'd need someone else",
};

export type PriceFormDefaults = {
  mode: "fixed" | "per_guest" | "quantity";
  amount: string;
  quantity: string;
};

/**
 * One need on one record: included, extra cost, must use theirs or not offered, with a quantity and
 * a note. For an extra cost or must-use need the price is edited here and saved on the record's
 * quote, so the price is stored once. A blank price stays unknown.
 */
export function NeedForm({
  workspaceId,
  candidateId,
  need,
  needLabel,
  version,
  status,
  quantity,
  note,
  currency,
  price,
  hasPricedLine,
  quoteVersion,
  quoteHref,
  unconfirmed,
  evidence,
}: {
  workspaceId: string;
  candidateId: string;
  need: string;
  needLabel: string;
  version: number;
  status: InclusionStatus | null;
  quantity: number | null;
  note: string | null;
  currency: string;
  /** Null when the quote prices this on several lines, which are edited on the quote. */
  price: PriceFormDefaults | null;
  hasPricedLine: boolean;
  /** Version of the record's current quote, or null when it has none yet. */
  quoteVersion: number | null;
  quoteHref: string | null;
  unconfirmed: boolean;
  /** What their website said, shown while the need is unconfirmed. */
  evidence: string | null;
}) {
  const [state, action, pending] = useTrayActionState(saveInclusion, idle);
  const [picked, setPicked] = useState<InclusionStatus | "">(status ?? "");
  const [mode, setMode] = useState(price?.mode ?? "fixed");
  const id = useId();
  const errors = state.status === "error" ? state.fieldErrors : {};
  const showPrice = picked !== "" && needsPrice(picked);

  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="candidateId" value={candidateId} />
      <input type="hidden" name="need" value={need} />
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="quoteVersion" value={quoteVersion ?? ""} />
      <input type="hidden" name="hasPricedLine" value={hasPricedLine ? "yes" : "no"} />
      {showPrice && price && <input type="hidden" name="withPrice" value="yes" />}
      {unconfirmed && (
        <div className="space-y-2 rounded-card border border-border-hairline bg-surface-muted p-3 text-body-md">
          <p>This was read from their website. Check it with them, then save to confirm it.</p>
          {evidence && (
            <blockquote className="border-l-2 border-border-control pl-3 text-body-sm text-ink-muted">
              “{evidence}”
            </blockquote>
          )}
        </div>
      )}

      <fieldset className="space-y-2" aria-describedby={errors.status ? `${id}-status` : undefined}>
        <legend className="text-label-lg font-semibold">{needLabel}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {INCLUSION_STATUSES.map((s) => (
            <label
              key={s.value}
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control border border-border-control bg-surface p-3 has-checked:border-action-primary has-checked:bg-selected-subtle has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus"
            >
              <input
                type="radio"
                name="status"
                value={s.value}
                checked={picked === s.value}
                onChange={() => setPicked(s.value)}
                className="mt-0.5 size-5 shrink-0 accent-action-secondary"
              />
              <span className="min-w-0">
                <span className="block text-body-md font-semibold">{s.label}</span>
                <span className="block text-body-sm text-ink-muted">{STATUS_HINTS[s.value]}</span>
              </span>
            </label>
          ))}
        </div>
        {errors.status && (
          <p id={`${id}-status`} className="flex items-start gap-1.5 text-body-sm text-danger">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {errors.status}
          </p>
        )}
      </fieldset>

      {showPrice &&
        (price ? (
          <div className="space-y-4 rounded-card border border-border-hairline p-4">
            <p className="text-body-md text-ink-muted">
              Saved on this record&apos;s quote
              {quoteVersion === null ? " (one is started for you)" : ""}, so the price is counted
              once. Leave it blank if you don&apos;t know yet.
            </p>
            <SelectField
              label="How is it priced?"
              name="priceMode"
              value={mode}
              onChange={(e) => setMode(e.target.value as PriceFormDefaults["mode"])}
              error={errors.priceMode}
            >
              <option value="fixed">One amount</option>
              <option value="per_guest">Per guest</option>
              <option value="quantity">Price × quantity</option>
            </SelectField>
            <TextField
              label={
                mode === "per_guest"
                  ? `Price per guest (${currency})`
                  : mode === "quantity"
                    ? `Price for one (${currency})`
                    : `Price (${currency})`
              }
              name="price"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={price.amount}
              error={errors.price}
            />
            {mode === "quantity" && (
              <TextField
                label="How many?"
                name="priceQuantity"
                inputMode="numeric"
                autoComplete="off"
                defaultValue={price.quantity}
                error={errors.priceQuantity}
              />
            )}
          </div>
        ) : (
          <p className="rounded-card border border-border-hairline bg-surface-muted p-3 text-body-md">
            The quote prices this on more than one line.{" "}
            {quoteHref && (
              <a
                href={quoteHref}
                className="font-semibold text-action-emphasis underline underline-offset-4"
              >
                Change the price on the quote
              </a>
            )}
          </p>
        ))}

      <TextField
        label="Quantity"
        hint="Optional. For example rooms, hours or staff."
        name="quantity"
        inputMode="numeric"
        autoComplete="off"
        className="sm:max-w-56"
        defaultValue={quantity?.toString() ?? ""}
        error={errors.quantity}
      />
      <TextAreaField
        label="Note"
        hint="Optional. Only you and your planning team see it."
        name="note"
        rows={2}
        maxLength={300}
        defaultValue={note ?? ""}
        error={errors.note}
      />
      <Feedback state={state} pending={pending} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {unconfirmed ? "Confirm and save" : "Save"}
        </Button>
        {version > 0 && (
          <RemoveRecordButton
            action={removeInclusion}
            label="Clear this need"
            confirmText={`Clear ${needLabel} and its items for this record? Its quote is not changed.`}
          />
        )}
      </div>
    </form>
  );
}

/**
 * Adds or edits one item inside a need, such as 15 tables. The usual items for the need are offered
 * as suggestions; any other name can be typed.
 */
export function ItemForm({
  workspaceId,
  candidateId,
  need,
  version,
  suggestions,
  item,
  defaultLabel,
}: {
  workspaceId: string;
  candidateId: string;
  need: string;
  /** The need's version, which items share. */
  version: number;
  suggestions: readonly string[];
  item?: { id: string; label: string; quantity: number | null; note: string | null };
  /** A suggested item's name, filled in for a new item. */
  defaultLabel?: string;
}) {
  const [state, action, pending] = useTrayActionState(
    item ? updateInclusionItem : addInclusionItem,
    idle,
  );
  const listId = useId();
  const errors = state.status === "error" ? state.fieldErrors : {};
  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="candidateId" value={candidateId} />
      <input type="hidden" name="need" value={need} />
      <input type="hidden" name="version" value={version} />
      {item && <input type="hidden" name="itemId" value={item.id} />}
      <TextField
        label="Item"
        name="label"
        required
        maxLength={80}
        autoComplete="off"
        list={suggestions.length > 0 ? listId : undefined}
        placeholder={suggestions[0] ? `e.g. ${suggestions[0]}` : "e.g. Lounge furniture"}
        defaultValue={item?.label ?? defaultLabel ?? ""}
        error={errors.label}
      />
      {suggestions.length > 0 && (
        <datalist id={listId}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
      <TextField
        label="How many"
        hint="Optional. Leave blank if you don't know yet."
        name="quantity"
        inputMode="numeric"
        autoComplete="off"
        defaultValue={item?.quantity?.toString() ?? ""}
        error={errors.quantity}
      />
      <TextField
        label="Note"
        hint="Optional. For example “round, seats 8”."
        name="note"
        maxLength={300}
        autoComplete="off"
        defaultValue={item?.note ?? ""}
        error={errors.note}
      />
      <Feedback state={state} pending={pending} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {item ? "Save item" : "Add item"}
        </Button>
        {item && (
          <RemoveRecordButton
            action={removeInclusionItem}
            label="Remove item"
            confirmText={`Remove ${item.label}?`}
          />
        )}
      </div>
    </form>
  );
}

/**
 * One Good to know line (ADR-082 amendment), added or changed in a tray. A rule or limit that isn't
 * about who provides a need; those are set on the need itself.
 */
export function GoodToKnowForm({
  workspaceId,
  candidateId,
  item,
}: {
  workspaceId: string;
  candidateId: string;
  item?: { id: string; body: string; version: number };
}) {
  const [state, action, pending] = useTrayActionState(
    item ? updateGoodToKnow : addGoodToKnow,
    idle,
  );
  const errors = state.status === "error" ? state.fieldErrors : {};
  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="candidateId" value={candidateId} />
      {item && (
        <>
          <input type="hidden" name="itemId" value={item.id} />
          <input type="hidden" name="version" value={item.version} />
        </>
      )}
      <TextField
        label="Good to know"
        name="body"
        required
        maxLength={GOOD_TO_KNOW_MAX_LENGTH}
        autoComplete="off"
        placeholder="e.g. Music ends by 11:00 pm"
        hint="A rule or limit, such as a curfew or no confetti. Who provides food, drinks or rentals goes on the need itself."
        defaultValue={item?.body ?? ""}
        error={errors.body}
      />
      <Feedback state={state} pending={pending} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {item ? "Save" : "Add"}
        </Button>
        {item && (
          <RemoveRecordButton
            action={removeGoodToKnow}
            label="Remove"
            confirmText={`Remove “${item.body}”?`}
          />
        )}
      </div>
    </form>
  );
}

/**
 * The couple's own answer for one need: still needed, handled by them or family, or not needed.
 * A venue or vendor that covers the need still shows as covering it.
 */
export function WeddingNeedForm({
  workspaceId,
  need,
  needLabel,
  version,
  status,
  note,
}: {
  workspaceId: string;
  need: string;
  needLabel: string;
  version: number;
  status: WeddingNeedStatus | null;
  note: string | null;
}) {
  const [state, action, pending] = useTrayActionState(setWeddingNeed, idle);
  const errors = state.status === "error" ? state.fieldErrors : {};
  const options = [
    { value: "needed", label: "We still need it", hint: "Keep it on the list to find" },
    ...WEDDING_NEED_STATUSES,
  ];
  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="need" value={need} />
      <input type="hidden" name="version" value={version} />
      <fieldset className="space-y-2">
        <legend className="text-label-lg font-semibold">{needLabel}</legend>
        <div className="grid gap-2">
          {options.map((o) => (
            <label
              key={o.value}
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control border border-border-control bg-surface p-3 has-checked:border-action-primary has-checked:bg-selected-subtle has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus"
            >
              <input
                type="radio"
                name="status"
                value={o.value}
                defaultChecked={(status ?? "needed") === o.value}
                className="mt-0.5 size-5 shrink-0 accent-action-secondary"
              />
              <span className="min-w-0">
                <span className="block text-body-md font-semibold">{o.label}</span>
                <span className="block text-body-sm text-ink-muted">{o.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <TextField
        label="Note"
        hint="Optional. For example “Aunt May is baking the cake”."
        name="note"
        maxLength={300}
        autoComplete="off"
        defaultValue={note ?? ""}
        error={errors.note}
      />
      <Feedback state={state} pending={pending} />
      <TrayFooter>
        <Button type="submit" variant="primary" disabled={pending}>
          Save
        </Button>
      </TrayFooter>
    </form>
  );
}

/**
 * Keep, change or remove one need read from their website. Keeping saves it as it is (status,
 * quantity and note unchanged, price untouched), which confirms it; removing clears it. "Looks
 * right" is the one visible button, quiet so a list of findings doesn't read as a row of approvals
 * (ADR-052); Change (a tray) and Remove sit in "More actions for [need]".
 */
export function FindingActions({
  workspaceId,
  candidateId,
  need,
  needLabel,
  version,
  status,
  quantity,
  note,
  canRemove,
  changeTitle,
  changeForm,
}: {
  workspaceId: string;
  candidateId: string;
  need: string;
  needLabel: string;
  version: number;
  status: InclusionStatus;
  quantity: number | null;
  note: string | null;
  /** False when items were added to it, so they're only cleared from the tray, with a confirm. */
  canRemove: boolean;
  /** The Change tray's title and form, opened from the menu. */
  changeTitle: string;
  changeForm: ReactNode;
}) {
  const [kept, keep, keeping] = useActionState(saveInclusion, idle);
  const [removed, remove, removing] = useActionState(removeInclusion, idle);
  const [changing, setChanging] = useState(false);
  const removeForm = useRef<HTMLFormElement>(null);
  const { toast } = useToast();
  const done = kept.status === "ok" ? "kept" : removed.status === "ok" ? "removed" : null;
  // The row leaves the list on success: say what happened and put focus somewhere that stays.
  useEffect(() => {
    if (!done) return;
    toast({ message: done === "kept" ? `Kept ${needLabel}.` : `Removed ${needLabel}.` });
    const target =
      document.getElementById("to-check-heading") ?? document.getElementById("included-heading");
    target?.focus();
  }, [done, needLabel, toast]);
  const error =
    kept.status === "error" ? kept.message : removed.status === "error" ? removed.message : null;
  const busy = keeping || removing;
  const fields = (
    <>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="candidateId" value={candidateId} />
      <input type="hidden" name="need" value={need} />
      <input type="hidden" name="version" value={version} />
    </>
  );
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <form action={keep} className="contents">
          {fields}
          <input type="hidden" name="quoteVersion" value="" />
          <input type="hidden" name="status" value={status} />
          <input type="hidden" name="quantity" value={quantity?.toString() ?? ""} />
          <input type="hidden" name="note" value={note ?? ""} />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={busy}
            aria-label={`Looks right: keep ${needLabel}`}
          >
            {keeping ? "Keeping…" : "Looks right"}
          </Button>
        </form>
        {canRemove && (
          <form ref={removeForm} action={remove} className="hidden">
            {fields}
          </form>
        )}
        {removing && <span className="text-body-sm text-ink-muted">Removing…</span>}
        <ActionMenu
          name={needLabel}
          groups={[
            [{ key: "change", label: "Change", onSelect: () => setChanging(true) }],
            canRemove
              ? [
                  {
                    key: "remove",
                    label: "Remove",
                    tone: "danger" as const,
                    onSelect: () => removeForm.current?.requestSubmit(),
                  },
                ]
              : [],
          ]}
        />
        <TrayButton
          title={changeTitle}
          trigger={() => null}
          isOpen={changing}
          onClosed={() => setChanging(false)}
        >
          {changeForm}
        </TrayButton>
      </div>
      <div aria-live="polite" className="text-body-sm">
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Reads what their own website says they include. Findings are saved unconfirmed, only for needs not
 * set yet, and each shows the words it came from.
 */
export function ReadWebsiteForm({
  workspaceId,
  candidateId,
}: {
  workspaceId: string;
  candidateId: string;
}) {
  const [state, action, pending] = useActionState(readInclusionsFromWebsite, idle);
  return (
    <form
      action={action}
      className="flex flex-wrap items-center gap-x-3 gap-y-1"
      aria-busy={pending}
    >
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="candidateId" value={candidateId} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? "Reading their website…" : "Read from their website"}
      </Button>
      <div aria-live="polite" className="min-w-0 text-body-sm">
        {state.status === "error" ? (
          <p role="alert" className="text-danger">
            {state.message}
          </p>
        ) : state.status === "ok" ? (
          <p className="text-action-secondary">{state.message}</p>
        ) : null}
      </div>
    </form>
  );
}
