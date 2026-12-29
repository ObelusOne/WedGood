"use client";

import { CircleAlert } from "lucide-react";
import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { MenuButton, type MenuEntry } from "@/components/ui/menu-button";
import { SearchSelect } from "@/components/ui/search-select";
import { SelectField } from "@/components/ui/select-field";
import { SegmentedField } from "@/components/ui/segmented-field";
import { SelectionBarFrame, useSelection } from "@/components/ui/selection";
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
import { PRIORITIES, PRIORITY_LABELS } from "@/domain/guests/priority";
import type { ReplyMealOption } from "@/domain/guests/replies";
import type { GuestSide } from "@/domain/guests/sides";
import {
  bulkUpdateGuests,
  previewBulkRemoval,
  type BulkRemovalPreview,
  type GuestBulkState,
} from "@/server/guests/bulk";
import { EventMembershipForm, type ListEvent } from "./event-membership-form";
import { RemovalEffectsList } from "./removal-preview";

const idle: GuestBulkState = { status: "idle" };
const PREVIEW_NAMES = 6;
const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

export type BulkEvent = { id: string; name: string; mealOptions: readonly ReplyMealOption[] };

const TITLES: Record<GuestBulkActionType, string> = {
  household: "Move to a household",
  age: "Adult or child",
  priority: "Priority",
  side: "Side",
  wedding_party: "Wedding party",
  tag_add: "Tags",
  tag_remove: "Tags",
  remove: "Remove from the wedding",
  reply: "Change the reply",
  meal: "Change the meal",
};

/** What the Change choices need from the page, given once for the whole list (ADR-077). */
export type GuestChangeOptions = {
  workspaceId: string;
  event: BulkEvent | null;
  householdNames: readonly string[];
  allTags: readonly string[];
  /** The wedding's sides, for Side. */
  sides: readonly Pick<GuestSide, "id" | "name">[];
  /** Every event, for putting guests on its guest list or taking them off (ADR-075). */
  events: readonly ListEvent[];
};

const GuestChangeContext = createContext<GuestChangeOptions | null>(null);

/**
 * Gives the Change choices their page-wide lists once, so each guest row's menu (GC-10) can offer
 * them without carrying every household, tag and event itself.
 */
export function GuestChangeProvider({
  options,
  children,
}: {
  options: GuestChangeOptions;
  children: ReactNode;
}) {
  return <GuestChangeContext.Provider value={options}>{children}</GuestChangeContext.Provider>;
}

/** The page's Change options, or null outside a GuestChangeProvider. */
export const useGuestChangeOptions = () => useContext(GuestChangeContext);

type ChangeCommand = { key: string; label: string; onSelect: () => void };

/** Reply and meal for the event chosen in "Show replies for", or nothing without one. */
export function replyChoices(
  options: GuestChangeOptions,
  choose: (type: GuestBulkActionType) => void,
): ChangeCommand[] {
  const { event } = options;
  if (!event) return [];
  return [
    { key: "reply", label: `Reply to ${event.name}…`, onSelect: () => choose("reply") },
    ...(event.mealOptions.some((m) => m.active)
      ? [{ key: "meal", label: `Meal at ${event.name}…`, onSelect: () => choose("meal") }]
      : []),
  ];
}

/**
 * The selection bar's Change choices, in groups: guest fields; reply and meal for the event chosen
 * in "Show replies for"; event guest lists. Tags and Events are one choice each, whose tray
 * switches between adding and removing. A guest row's menu offers the same trays for one guest but
 * sends field edits to Edit guest (see GuestRowMenu).
 */
export function guestChangeGroups({
  options,
  choose,
  chooseEvents,
}: {
  options: GuestChangeOptions;
  choose: (type: GuestBulkActionType) => void;
  chooseEvents: () => void;
}): ChangeCommand[][] {
  const { sides, events } = options;
  const fields: ChangeCommand[] = [
    { key: "household", label: "Move to a household…", onSelect: () => choose("household") },
    { key: "age", label: "Adult or child…", onSelect: () => choose("age") },
    { key: "priority", label: "Priority…", onSelect: () => choose("priority") },
    ...(sides.length > 0 ? [{ key: "side", label: "Side…", onSelect: () => choose("side") }] : []),
    { key: "wedding_party", label: "Wedding party…", onSelect: () => choose("wedding_party") },
    { key: "tags", label: "Tags…", onSelect: () => choose("tag_add") },
  ];
  const lists: ChangeCommand[] =
    events.length > 0 ? [{ key: "events", label: "Events…", onSelect: chooseEvents }] : [];
  return [fields, replyChoices(options, choose), lists].filter((g) => g.length > 0);
}

/**
 * The trays a Change choice opens: one for a guest field, reply, meal or tags (`GuestBulkConfirm`)
 * and one for event guest lists. Tags and Events each open on Add with a switch to Remove (or Take
 * off) when any of the guests has something to remove. `who` names the guests in the title.
 */
export function GuestChangeTrays({
  options,
  items,
  who,
  type,
  eventsOpen,
  onClosed,
}: {
  options: GuestChangeOptions;
  items: readonly GuestBulkItem[];
  who: string;
  type: GuestBulkActionType | null;
  eventsOpen: boolean;
  onClosed: () => void;
}) {
  const confirm = {
    workspaceId: options.workspaceId,
    items,
    event: options.event,
    householdNames: options.householdNames,
    allTags: options.allTags,
    sides: options.sides,
  };
  return (
    <>
      <TrayButton
        trigger={() => null}
        title={type ? `${TITLES[type]}: ${who}` : ""}
        description={
          type === "remove"
            ? "Check what changes before removing anyone."
            : "Check what will change before saving."
        }
        isOpen={type !== null}
        onClosed={onClosed}
      >
        {type === "tag_add" || type === "tag_remove" ? (
          <TagsChange {...confirm} initial={type} />
        ) : (
          type && <GuestBulkConfirm {...confirm} type={type} />
        )}
      </TrayButton>
      <TrayButton
        trigger={() => null}
        title={eventsOpen ? `Events: ${who}` : ""}
        description="Only the event guest lists change. No invitation links are created or removed."
        isOpen={eventsOpen}
        onClosed={onClosed}
      >
        {eventsOpen && (
          <EventsChange
            workspaceId={options.workspaceId}
            items={items.map((p) => ({ id: p.id, name: p.name, events: p.onEvents ?? {} }))}
            events={options.events}
          />
        )}
      </TrayButton>
    </>
  );
}

/**
 * Tags for some guests: Add or Remove, then the same confirm as any bulk change. Remove is offered
 * only when one of them has a tag. Switching remounts the confirm, so nothing chosen carries over.
 */
function TagsChange({
  initial,
  ...confirm
}: Omit<Parameters<typeof GuestBulkConfirm>[0], "type"> & {
  initial: "tag_add" | "tag_remove";
}) {
  const [mode, setMode] = useState(initial);
  const removable = confirm.items.some((i) => i.tags.length > 0);
  return (
    <div className="space-y-5">
      {removable && (
        <SegmentedField
          label="Tags"
          name="tagMode"
          defaultValue={mode}
          onChange={(v) => setMode(v === "tag_remove" ? "tag_remove" : "tag_add")}
          options={[
            { value: "tag_add", label: "Add" },
            { value: "tag_remove", label: "Remove" },
          ]}
        />
      )}
      <GuestBulkConfirm key={mode} {...confirm} type={mode} />
    </div>
  );
}

/**
 * Event guest lists for some guests: Add to one or more events, or Take off one. Take off is
 * offered only when one of them is on an event.
 */
function EventsChange({
  workspaceId,
  items,
  events,
}: {
  workspaceId: string;
  items: readonly { id: string; name: string; events: Readonly<Record<string, boolean>> }[];
  events: readonly ListEvent[];
}) {
  const [mode, setMode] = useState<"add" | "remove">("add");
  const removable = items.some((i) => Object.keys(i.events).length > 0);
  return (
    <div className="space-y-5">
      {removable && (
        <SegmentedField
          label="Events"
          name="eventMode"
          defaultValue={mode}
          onChange={(v) => setMode(v === "remove" ? "remove" : "add")}
          options={[
            { value: "add", label: "Add to" },
            { value: "remove", label: "Take off" },
          ]}
        />
      )}
      <EventMembershipForm
        key={mode}
        workspaceId={workspaceId}
        mode={mode}
        items={items}
        events={events}
      />
    </div>
  );
}

/**
 * The guest list's selection bar (ADR-071), in the shared SelectionBarFrame: the count (and how
 * many the filters hide), Select all, Clear, and one "Change" menu. Every choice opens a tray that
 * previews the change and saves only from its confirm button. Reply and meal need the event chosen in "Show
 * replies for"; without one the bar says so instead of offering them.
 */
export function GuestSelectionBar({
  workspaceId,
  items,
  shownIds,
  event,
  householdNames,
  allTags,
  sides = [],
  events = [],
}: {
  workspaceId: string;
  /** Every guest on the list (not archived), so a pick hidden by a filter keeps its name. */
  items: readonly GuestBulkItem[];
  shownIds: readonly string[];
  event: BulkEvent | null;
  householdNames: readonly string[];
  allTags: readonly string[];
  /** The wedding's sides (ADR-077), for Change › Side. */
  sides?: readonly Pick<GuestSide, "id" | "name">[];
  /** Every event, for putting the ticked guests on its guest list or taking them off (ADR-075). */
  events?: readonly ListEvent[];
}) {
  const { ids } = useSelection();
  const byId = new Map(items.map((i) => [i.id, i]));
  const picked = ids.flatMap((id) => byId.get(id) ?? []);
  const shown = new Set(shownIds);
  const hidden = picked.filter((p) => !shown.has(p.id)).length;
  const [type, setType] = useState<GuestBulkActionType | null>(null);
  const [eventsOpen, setEventsOpen] = useState(false);
  const options: GuestChangeOptions = {
    workspaceId,
    event,
    householdNames,
    allTags,
    sides,
    events,
  };

  const status = `${guests(picked.length)} selected${hidden > 0 ? `, ${hidden} hidden by filters` : ""}.`;
  const groups = guestChangeGroups({
    options,
    choose: setType,
    chooseEvents: () => setEventsOpen(true),
  });
  const entries: MenuEntry[] = [
    ...groups.flatMap((group, i) => [
      ...(i > 0 ? [{ key: `sep-${i}`, separator: true as const }] : []),
      ...group,
    ]),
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
      <SelectionBarFrame
        label="Selected guests"
        count={picked.length}
        status={status}
        shownIds={shownIds}
        hint={event ? null : "For replies or meals, choose an event above."}
        names={picked.map((p) => p.name)}
      >
        <MenuButton
          label="Change"
          ariaLabel={`Change ${guests(picked.length)}`}
          menuLabel={`Change ${guests(picked.length)}`}
          entries={entries}
          placement="above"
          align="end"
        />
      </SelectionBarFrame>
      <GuestChangeTrays
        options={options}
        items={picked}
        who={guests(picked.length)}
        type={type}
        eventsOpen={eventsOpen}
        onClosed={() => {
          setType(null);
          setEventsOpen(false);
        }}
      />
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
  sides,
}: {
  workspaceId: string;
  items: readonly GuestBulkItem[];
  type: GuestBulkActionType;
  event: BulkEvent | null;
  householdNames: readonly string[];
  allTags: readonly string[];
  sides: readonly Pick<GuestSide, "id" | "name">[];
}) {
  const [state, formAction, pending] = useTrayActionState(bulkUpdateGuests, idle);
  const close = useTrayClose();
  const listId = useId();
  const pickedTags = [...new Set(items.flatMap((i) => i.tags))].sort((a, b) => a.localeCompare(b));
  const activeMeals = (event?.mealOptions ?? []).filter((m) => m.active);
  const [value, setValue] = useState(() =>
    type === "age"
      ? "adult"
      : type === "priority"
        ? "must"
        : type === "side"
          ? (sides[0]?.id ?? "")
          : type === "wedding_party"
            ? "true"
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
  const sideName = (id: string) => sides.find((x) => x.id === id)?.name ?? "the chosen side";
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
      {type === "priority" && (
        <SelectField label="Set to" value={value} onChange={(e) => setValue(e.currentTarget.value)}>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABELS[p]}
            </option>
          ))}
          <option value="">Not set</option>
        </SelectField>
      )}
      {type === "side" && (
        <SelectField
          label="Set to"
          value={value}
          onChange={(e) => setValue(e.currentTarget.value)}
          hint="Change the choices in Wedding details."
        >
          {sides.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
          <option value="">Not set</option>
        </SelectField>
      )}
      {type === "wedding_party" && (
        <SelectField label="Set to" value={value} onChange={(e) => setValue(e.currentTarget.value)}>
          <option value="true">In the wedding party</option>
          <option value="false">Not in the wedding party</option>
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
                : `${describeGuestBulkAction(action, mealName, sideName)} (${changing})`}
        </Button>
      </div>
    </form>
  );
}

/** "No household" as a choice, kept apart from "nothing chosen yet". */
const NONE = "__none__";
