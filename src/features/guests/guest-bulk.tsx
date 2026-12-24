"use client";

import { CircleAlert, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { MenuButton, type MenuEntry } from "@/components/ui/menu-button";
import { SearchSelect } from "@/components/ui/search-select";
import { SelectField } from "@/components/ui/select-field";
import { SelectAllCheckbox, useSelection } from "@/components/ui/selection";
import { TextField } from "@/components/ui/text-field";
import { TrayButton, useTrayActionState, useTrayClose } from "@/components/ui/tray";
import {
  BULK_REASON_MAX,
  bulkPayload,
  describeGuestBulkAction,
  isEventAction,
  parseGuestBulkAction,
  planGuestBulk,
  type GuestBulkActionType,
  type GuestBulkItem,
} from "@/domain/guests/bulk";
import type { ReplyMealOption } from "@/domain/guests/replies";
import {
  bulkUpdateGuests,
  previewBulkRemoval,
  type BulkRemovalPreview,
  type GuestBulkState,
} from "@/server/guests/bulk";
import { RemovalEffectsList } from "./removal-preview";

const idle: GuestBulkState = { status: "idle" };
const PREVIEW_NAMES = 6;
const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

export type BulkEvent = { id: string; name: string; mealOptions: readonly ReplyMealOption[] };

const TITLES: Record<GuestBulkActionType, string> = {
  household: "Move to a household",
  age: "Adult or child",
  tag_add: "Add a tag",
  tag_remove: "Remove a tag",
  remove: "Remove from the wedding",
  reply: "Change the reply",
  meal: "Change the meal",
};

/**
 * Where focus goes when the bar disappears under it (Clear, or a Remove that took every pick):
 * the first guest's tick box still on the page, else the page title.
 */
function focusAfterBarCloses() {
  const active = document.activeElement;
  if (active && active !== document.body) return;
  const box = [
    ...document.querySelectorAll<HTMLElement>('[data-testid="select-checkbox"] input'),
  ].find((el) => el.offsetParent !== null);
  if (box) {
    box.focus();
    return;
  }
  const title = document.querySelector<HTMLElement>("h1");
  if (title) {
    title.tabIndex = -1;
    title.focus();
  }
}

/**
 * The guest list's selection bar (ADR-071), shown once a guest is ticked: the count (and how many
 * the filters hide), Select all for what the filters show, Clear, and one "Change" menu. Select all
 * lives here, not above the list, so a phone keeps the first guest above the bottom bar (RD-05A). Every choice opens a tray that previews the
 * change and saves only from its confirm button. Reply and meal need the event chosen in "Show
 * replies for"; without one the bar says so instead of offering them.
 */
export function GuestSelectionBar({
  workspaceId,
  items,
  shownIds,
  event,
  householdNames,
  allTags,
}: {
  workspaceId: string;
  /** Every guest on the list (not archived), so a pick hidden by a filter keeps its name. */
  items: readonly GuestBulkItem[];
  shownIds: readonly string[];
  event: BulkEvent | null;
  householdNames: readonly string[];
  allTags: readonly string[];
}) {
  const { ids, clear } = useSelection();
  const byId = new Map(items.map((i) => [i.id, i]));
  const picked = ids.flatMap((id) => byId.get(id) ?? []);
  const shown = new Set(shownIds);
  const hidden = picked.filter((p) => !shown.has(p.id)).length;
  const [type, setType] = useState<GuestBulkActionType | null>(null);

  const [prevCount, setPrevCount] = useState(picked.length);
  const [cleared, setCleared] = useState(false);
  if (picked.length !== prevCount) {
    setPrevCount(picked.length);
    setCleared(picked.length === 0 && prevCount > 0);
  }
  useEffect(() => {
    if (cleared) focusAfterBarCloses();
  }, [cleared]);

  const status =
    picked.length === 0
      ? ""
      : `${guests(picked.length)} selected${hidden > 0 ? `, ${hidden} hidden by filters` : ""}.`;
  const offersMeal = event !== null && event.mealOptions.some((m) => m.active);
  const entries: MenuEntry[] = [
    { key: "household", label: "Move to a household…", onSelect: () => setType("household") },
    { key: "age", label: "Adult or child…", onSelect: () => setType("age") },
    { key: "tag_add", label: "Add a tag…", onSelect: () => setType("tag_add") },
    ...(picked.some((p) => p.tags.length > 0)
      ? [{ key: "tag_remove", label: "Remove a tag…", onSelect: () => setType("tag_remove") }]
      : []),
    ...(event
      ? [
          { key: "sep-event", separator: true as const },
          {
            key: "reply",
            label: `Reply to ${event.name}…`,
            onSelect: () => setType("reply"),
          },
          ...(offersMeal
            ? [
                {
                  key: "meal",
                  label: `Meal at ${event.name}…`,
                  onSelect: () => setType("meal"),
                },
              ]
            : []),
        ]
      : []),
    { key: "sep", separator: true },
    {
      key: "remove",
      label: "Remove from wedding…",
      tone: "danger",
      onSelect: () => setType("remove"),
    },
  ];

  return (
    <>
      <p className="sr-only" aria-live="polite" data-testid="selection-status">
        {status || (cleared ? "Selection cleared." : "")}
      </p>
      {picked.length > 0 && (
        <div
          role="region"
          aria-label="Selected guests"
          data-testid="selection-bar"
          data-sticky-bar
          className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 rounded-card border border-border-hairline bg-surface p-3 shadow-ambient-sm sm:p-4 lg:bottom-4"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1 basis-52">
              <p className="text-body-md font-semibold text-ink">{status}</p>
              {!event && (
                <p className="text-body-sm text-ink-muted">
                  To change replies or meals, choose an event in Show replies for.
                </p>
              )}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <SelectAllCheckbox shownIds={shownIds} />
              <MenuButton
                label="Change"
                ariaLabel={`Change ${guests(picked.length)}`}
                menuLabel={`Change ${guests(picked.length)}`}
                entries={entries}
                placement="above"
                align="end"
              />
              <button
                type="button"
                onClick={clear}
                aria-label="Clear selection"
                className={buttonClasses({ variant: "quiet", size: "sm", className: "gap-1 px-3" })}
              >
                <X aria-hidden="true" className="size-4" />
                Clear
              </button>
            </div>
          </div>
        </div>
      )}
      <TrayButton
        trigger={() => null}
        title={type ? `${TITLES[type]}: ${guests(picked.length)}` : ""}
        description={
          type === "remove"
            ? "Check what changes before removing anyone."
            : "Check what will change before saving."
        }
        isOpen={type !== null}
        onClosed={() => setType(null)}
      >
        {type && (
          <GuestBulkConfirm
            workspaceId={workspaceId}
            items={picked}
            type={type}
            event={event}
            householdNames={householdNames}
            allTags={allTags}
          />
        )}
      </TrayButton>
    </>
  );
}

function names(list: readonly GuestBulkItem[]) {
  const shown = list.slice(0, PREVIEW_NAMES).map((i) => i.name);
  return list.length <= PREVIEW_NAMES
    ? shown.join(", ")
    : `${shown.join(", ")} and ${list.length - PREVIEW_NAMES} more`;
}

/**
 * One bulk change: the value to set, a reason for reply and meal, a preview made with the same
 * rules as the database (`planGuestBulk`, and for Remove the seats and counts read now), then save.
 */
function GuestBulkConfirm({
  workspaceId,
  items,
  type,
  event,
  householdNames,
  allTags,
}: {
  workspaceId: string;
  items: readonly GuestBulkItem[];
  type: GuestBulkActionType;
  event: BulkEvent | null;
  householdNames: readonly string[];
  allTags: readonly string[];
}) {
  const [state, formAction, pending] = useTrayActionState(bulkUpdateGuests, idle);
  const close = useTrayClose();
  const listId = useId();
  const pickedTags = [...new Set(items.flatMap((i) => i.tags))].sort((a, b) => a.localeCompare(b));
  const activeMeals = (event?.mealOptions ?? []).filter((m) => m.active);
  const [value, setValue] = useState(() =>
    type === "age"
      ? "adult"
      : type === "reply"
        ? "accepted"
        : type === "tag_remove"
          ? (pickedTags[0] ?? "")
          : type === "meal"
            ? (activeMeals[0]?.id ?? "")
            : "",
  );
  const [drafts, setDrafts] = useState<string[]>([]);
  const [removal, setRemoval] = useState<BulkRemovalPreview | null>(null);
  const ids = items.map((i) => i.id).join(",");
  useEffect(() => {
    if (type !== "remove") return;
    let live = true;
    previewBulkRemoval(workspaceId, ids.split(","))
      .then((d) => live && setRemoval(d))
      .catch(
        () => live && setRemoval({ status: "error", message: "Could not load what this changes." }),
      );
    return () => {
      live = false;
    };
  }, [type, workspaceId, ids]);

  // "No household" is a choice of its own; an empty household field means nothing is chosen yet.
  const action = parseGuestBulkAction(type, value === NONE ? "" : value);
  const ready = action !== null && !(type === "household" && value === "");
  const plan = action ? planGuestBulk(items, action, new Set(activeMeals.map((m) => m.id))) : null;
  const changing = plan?.change.length ?? 0;
  const mealName = (id: string) => event?.mealOptions.find((m) => m.id === id)?.name ?? "a meal";
  const errors = state.status === "error" ? (state.fieldErrors ?? {}) : {};

  return (
    <form action={formAction} className="space-y-5" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="action" value={type} />
      <input type="hidden" name="value" value={value === NONE ? "" : value} />
      {event && isEventAction(type) && <input type="hidden" name="eventId" value={event.id} />}
      <input type="hidden" name="items" value={JSON.stringify(bulkPayload(items, type))} />

      {type === "household" && (
        <SearchSelect
          label="Household"
          options={[
            { value: NONE, label: "No household" },
            ...[...householdNames, ...drafts]
              .sort((a, b) => a.localeCompare(b))
              .map((n) => ({ value: n, label: n, detail: drafts.includes(n) ? "New" : undefined })),
          ]}
          value={value}
          onChange={setValue}
          onCreate={(q) => {
            const name = q.replace(/\s+/g, " ").trim().slice(0, 120);
            const known = householdNames.find((n) => n.toLowerCase() === name.toLowerCase());
            if (!known && !drafts.includes(name)) setDrafts((d) => [...d, name]);
            setValue(known ?? name);
          }}
          createLabel={(q) => `Add new household “${q}”`}
          placeholder="Choose a household"
          searchPlaceholder="Search or type a new name…"
          hint="Choose No household to take them out of theirs."
        />
      )}
      {type === "age" && (
        <SelectField label="Set to" value={value} onChange={(e) => setValue(e.currentTarget.value)}>
          <option value="adult">Adult</option>
          <option value="child">Child</option>
          <option value="">Not set</option>
        </SelectField>
      )}
      {type === "tag_add" && (
        <>
          <TextField
            label="Tag"
            hint="Pick one you've used or type a new one."
            value={value}
            maxLength={30}
            list={listId}
            autoComplete="off"
            onChange={(e) => setValue(e.currentTarget.value)}
            error={
              value.trim() !== "" && !action
                ? "Use one tag of 30 characters or fewer, without commas."
                : undefined
            }
          />
          <datalist id={listId}>
            {allTags.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </>
      )}
      {type === "tag_remove" && (
        <SelectField label="Tag" value={value} onChange={(e) => setValue(e.currentTarget.value)}>
          {pickedTags.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </SelectField>
      )}
      {type === "reply" && (
        <SelectField
          label={`Reply to ${event?.name ?? "the event"}`}
          value={value}
          onChange={(e) => setValue(e.currentTarget.value)}
        >
          <option value="accepted">Attending</option>
          <option value="declined">Not attending</option>
          <option value="pending">Waiting for a reply</option>
        </SelectField>
      )}
      {type === "meal" && (
        <SelectField
          label={`Meal at ${event?.name ?? "the event"}`}
          value={value}
          onChange={(e) => setValue(e.currentTarget.value)}
        >
          {activeMeals.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
          <option value="">No meal chosen</option>
        </SelectField>
      )}
      {isEventAction(type) && (
        <TextField
          label="Reason"
          name="reason"
          required
          maxLength={BULK_REASON_MAX}
          autoComplete="off"
          hint="Kept in each guest's reply history, for example: Told us by phone."
          error={errors.reason}
        />
      )}

      {type === "remove" ? (
        <section aria-label="What will happen" aria-live="polite" className="space-y-3">
          {!removal ? (
            <p role="status" className="text-body-sm text-ink-muted">
              Checking seats and meals…
            </p>
          ) : removal.status === "error" ? (
            <p role="alert" className="text-body-sm text-danger">
              {removal.message} Each guest is archived and their seats are released.
            </p>
          ) : (
            <>
              <p className="text-body-md font-semibold text-ink" data-testid="bulk-preview">
                {guests(removal.count)} will leave the wedding: {names(items)}.
              </p>
              <RemovalEffectsList
                effects={removal.effects}
                none="None of them is invited to an event, so no counts, meals or seats change."
              />
            </>
          )}
        </section>
      ) : (
        plan && (
          <section
            aria-label="What will happen"
            aria-live="polite"
            className="space-y-2 rounded-card border border-border-hairline bg-surface-sunken p-4 text-body-sm"
            data-testid="bulk-preview"
          >
            <p className="text-body-md font-semibold text-ink">
              {changing === 0 ? "Nothing to change." : `${changing} will change.`}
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
            {type === "reply" && value === "declined" && changing > 0 && (
              <p className="text-ink-muted">
                Their meal choices are cleared. Anyone seated keeps the seat, marked not attending.
              </p>
            )}
            {type === "household" && value !== NONE && drafts.includes(value) && changing > 0 && (
              <p className="text-ink-muted">Creates a new household, {value}.</p>
            )}
          </section>
        )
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
        <Button
          type="submit"
          variant="primary"
          disabled={
            !ready ||
            pending ||
            (type === "remove" ? removal?.status !== "ok" || removal.count === 0 : changing === 0)
          }
        >
          {pending
            ? "Saving…"
            : !action || !ready
              ? "Choose a value"
              : type === "remove"
                ? `Remove ${guests(removal?.status === "ok" ? removal.count : items.length)}`
                : `${describeGuestBulkAction(action, mealName)} (${changing})`}
        </Button>
      </div>
    </form>
  );
}

/** "No household" as a choice, kept apart from "nothing chosen yet". */
const NONE = "__none__";
