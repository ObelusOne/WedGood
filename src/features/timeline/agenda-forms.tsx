"use client";

import { RichNoteField } from "@/components/ui/rich-note-field";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { useTrayActionState, useTrayComplete, TrayFooter } from "@/components/ui/tray";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import type { TimelineFormValues } from "@/domain/timeline/timeline";
import {
  createTimelineItem,
  deleteTimelineItem,
  quickAddTimelineItem,
  updateTimelineItem,
  type QuickAddState,
  type TimelineActionState,
} from "@/server/timeline/actions";
import { cn } from "@/lib/cn";

const idle: TimelineActionState = { status: "idle" };

export type Option = { id: string; label: string };
/** The vendor picker: this event's vendors first (when there are any), then everyone else. */
export type VendorChoices = { atEvent: readonly Option[]; others: readonly Option[] };

function Status({ state }: { state: TimelineActionState }) {
  return (
    <div aria-live="polite" className="min-h-6">
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
      {state.status === "ok" && (
        <p className="text-body-md text-action-secondary">{state.message}</p>
      )}
    </div>
  );
}

const EMPTY: TimelineFormValues = {
  title: "",
  date: "",
  startTime: "",
  endDate: "",
  endTime: "",
  location: "",
  responsibleLabel: "",
  contact: "",
  notes: "",
  assignee: "",
  vendor: "",
  status: "scheduled",
};

/**
 * Create and edit share one form. Times are wall-clock in the event's time zone. In a tray (the
 * agenda's "Add with details" and each entry's Edit, RF-07D) a save closes it with a toast.
 */
export function AgendaItemForm({
  mode,
  hidden,
  defaults,
  members,
  vendors,
  timezoneLabel,
}: {
  mode: "create" | "edit";
  hidden: Record<string, string>;
  defaults?: TimelineFormValues;
  members: readonly Option[];
  vendors: VendorChoices;
  timezoneLabel: string;
}) {
  const [created, setCreated] = useState(0);
  const complete = useTrayComplete();
  const [state, action, pending] = useActionState(
    async (prev: TimelineActionState, form: FormData) => {
      const next =
        mode === "create"
          ? await createTimelineItem(prev, form)
          : await updateTimelineItem(prev, form);
      if (mode === "create" && next.status === "ok") setCreated((n) => n + 1);
      if (next.status === "ok" && complete) complete(next.message);
      return next;
    },
    idle,
  );
  const base = defaults ?? EMPTY;
  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const v = (k: keyof TimelineFormValues) => echoed?.[k] ?? base[k];
  // After a successful create the form remounts empty, with a fresh idempotency key.
  const key = `${hidden.idempotencyKey ?? ""}-${created}`;

  return (
    <form
      key={mode === "create" ? created : undefined}
      action={action}
      className="space-y-5"
      noValidate
    >
      {Object.entries(hidden).map(([name, value]) =>
        name === "idempotencyKey" ? null : (
          <input key={name} type="hidden" name={name} value={value} />
        ),
      )}
      {mode === "create" && <input type="hidden" name="idempotencyKey" value={key} />}
      <TextField
        label="What happens"
        name="title"
        required
        maxLength={160}
        autoComplete="off"
        placeholder="e.g. Ceremony begins"
        defaultValue={v("title")}
        error={errors.title}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          label="Date"
          name="date"
          type="date"
          required
          defaultValue={v("date")}
          error={errors.date}
        />
        <TextField
          label="Starts"
          hint={`Local time, ${timezoneLabel}`}
          name="startTime"
          type="time"
          required
          defaultValue={v("startTime")}
          error={errors.startTime}
        />
        <TextField
          label="Ends (optional)"
          name="endTime"
          type="time"
          defaultValue={v("endTime")}
          error={errors.endTime}
        />
        <TextField
          label="End date (optional)"
          hint="Only if it finishes on a different day, such as after midnight."
          name="endDate"
          type="date"
          defaultValue={v("endDate")}
          error={errors.endDate}
        />
      </div>
      <TextField
        label="Where (optional)"
        name="location"
        maxLength={200}
        autoComplete="off"
        defaultValue={v("location")}
        error={errors.location}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <SelectField label="Team member in charge" name="assignee" defaultValue={v("assignee")}>
          <option value="">No one yet</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </SelectField>
        <SelectField label="Venue or vendor" name="vendor" defaultValue={v("vendor")}>
          <option value="">None</option>
          {vendors.atEvent.length > 0 ? (
            <>
              <optgroup label="At this event">
                {vendors.atEvent.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Other venues and vendors">
                {vendors.others.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
            </>
          ) : (
            vendors.others.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))
          )}
        </SelectField>
        <TextField
          label="Someone else in charge"
          hint="For example, your maid of honor."
          name="responsibleLabel"
          maxLength={120}
          autoComplete="off"
          defaultValue={v("responsibleLabel")}
          error={errors.responsibleLabel}
        />
        <TextField
          label="Contact"
          hint="A name and phone or email to reach on the day."
          name="contact"
          maxLength={200}
          autoComplete="off"
          defaultValue={v("contact")}
          error={errors.contact}
        />
      </div>
      <RichNoteField
        label="Notes"
        name="notes"
        maxLength={2000}
        defaultValue={v("notes")}
        error={errors.notes}
      />
      {mode === "edit" && (
        <SelectField label="Status" name="status" defaultValue={v("status")}>
          <option value="scheduled">Scheduled</option>
          <option value="cancelled">Cancelled</option>
        </SelectField>
      )}
      <Status state={state} />
      <TrayFooter>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Saving…" : mode === "create" ? "Add to agenda" : "Save changes"}
        </Button>
      </TrayFooter>
    </form>
  );
}

const quickIdle: QuickAddState = { status: "idle" };
/** The same look as `TextField`'s input, for the inline quick-add row. */
const inputClass = (invalid: boolean) =>
  cn(
    "block min-h-12 w-full rounded-control border bg-surface-sunken px-4 py-2 text-body-md text-ink placeholder:text-ink-muted placeholder:italic",
    "focus-visible:border-focus",
    invalid ? "border-danger" : "border-border-control",
  );

/**
 * The agenda's one-line quick add (RF-07D): "4:30 PM Ceremony". The server reads the line in the
 * event's zone, so the browser's own clock never decides the time. After an add the line clears and
 * keeps focus for the next one; an error keeps what was typed and says how to fix it.
 *
 * `date` is the agenda's day. With none (an event and a wedding without a date) a date field joins
 * the line.
 */
export function QuickAddForm({
  workspaceId,
  eventId,
  date,
  dayLabel,
  initialKey,
}: {
  workspaceId: string;
  eventId: string;
  date: string | null;
  /** The day in words, such as "Sat, Jun 12", for the hint. */
  dayLabel: string | null;
  initialKey: string;
}) {
  const [added, setAdded] = useState(0);
  const [state, action, pending] = useActionState(async (prev: QuickAddState, form: FormData) => {
    const next = await quickAddTimelineItem(prev, form);
    if (next.status === "ok") setAdded((n) => n + 1);
    return next;
  }, quickIdle);
  const input = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const id = useId();
  const hintId = `${id}-hint`;
  const statusId = `${id}-status`;
  const lineError = state.status === "error" && state.field !== "date";
  const dateError = state.status === "error" && state.field === "date";

  // After an add: empty the line and keep the cursor there for the next moment.
  useEffect(() => {
    if (added === 0) return;
    formRef.current?.reset();
    input.current?.focus();
  }, [added]);

  const echoed = state.status === "error" ? state.values : null;
  return (
    <form
      ref={formRef}
      action={action}
      noValidate
      className="space-y-1.5"
      data-testid="agenda-quick-add"
    >
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="idempotencyKey" value={`${initialKey}-${added}`} />
      {date !== null && <input type="hidden" name="date" value={date} />}
      <label htmlFor={`${id}-line`} className="block text-label-lg font-semibold text-ink">
        Add a moment
      </label>
      <div className="flex flex-wrap items-start gap-2">
        {date === null && (
          <div className="min-w-0 basis-40">
            <label htmlFor={`${id}-date`} className="sr-only">
              Date
            </label>
            <input
              id={`${id}-date`}
              name="date"
              type="date"
              required
              defaultValue={echoed?.date ?? ""}
              aria-invalid={dateError || undefined}
              aria-describedby={dateError ? statusId : undefined}
              className={inputClass(dateError)}
            />
          </div>
        )}
        <input
          ref={input}
          id={`${id}-line`}
          name="line"
          type="text"
          autoComplete="off"
          enterKeyHint="done"
          maxLength={200}
          placeholder="4:30 PM Ceremony"
          defaultValue={echoed?.line ?? ""}
          aria-invalid={lineError || undefined}
          aria-describedby={lineError ? `${statusId} ${hintId}` : hintId}
          className={cn(inputClass(lineError), "w-auto min-w-0 flex-1 basis-48")}
        />
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Adding…" : "Add"}
        </Button>
      </div>
      <p id={hintId} className="text-body-sm text-ink-muted">
        A time, then what happens{dayLabel ? `, on ${dayLabel}` : ""}.
      </p>
      <div id={statusId} aria-live="polite" className="min-h-6">
        {state.status === "error" && (
          <p role="alert" className="text-body-md text-danger">
            {state.message}
          </p>
        )}
        {state.status === "ok" && (
          <p className="text-body-md text-action-secondary">{state.message}</p>
        )}
      </div>
    </form>
  );
}

export function DeleteAgendaItemForm({
  workspaceId,
  itemId,
  version,
}: {
  workspaceId: string;
  itemId: string;
  version: number;
}) {
  const [state, action, pending] = useTrayActionState(deleteTimelineItem, idle);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="version" value={version} />
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Removing…" : "Remove from agenda"}
      </Button>
      <Status state={state} />
    </form>
  );
}

export function PrintButton() {
  return (
    <Button type="button" variant="outline" onClick={() => window.print()} className="print:hidden">
      Print or save as PDF
    </Button>
  );
}
