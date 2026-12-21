"use client";

import { ChevronDown } from "lucide-react";
import { HouseholdPicker, guardHouseholdEditor } from "./household-picker";
import { RemovalPreview } from "./removal-preview";
import { NoteField } from "@/components/ui/note-field";
import { SegmentedField } from "@/components/ui/segmented-field";
import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ImpactPreview, type ImpactItem } from "@/components/ui/impact-preview";
import { RemoveRecordButton } from "@/components/ui/remove-record-button";
import {
  TrayFooter,
  useTrayActionState,
  useTrayClose,
  useTrayComplete,
} from "@/components/ui/tray";
import { cn } from "@/lib/cn";
import { useToast } from "@/components/ui/toast";
import { TextAreaField } from "@/components/ui/text-area-field";
import { TextField } from "@/components/ui/text-field";
import {
  loadGuestForEdit,
  saveGuest,
  saveHousehold,
  setGuestArchived,
  type GuestActionState,
  type GuestEditData,
} from "@/server/guests/actions";

const idle: GuestActionState = { status: "idle" };

function Feedback({ state }: { state: GuestActionState }) {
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

function Hidden({ values }: { values: Record<string, string | number> }) {
  return Object.entries(values).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
}

export type GuestFormValues = {
  fullName: string;
  email: string;
  phone: string;
  household: string;
  tags: string;
  ageGroup: string;
  dietary: string;
  accessibility: string;
  notes: string;
};

const FIELD_LABELS: Record<keyof GuestFormValues, string> = {
  fullName: "Name",
  household: "Household",
  email: "Email",
  phone: "Phone",
  ageGroup: "Adult or child",
  tags: "Tags",
  dietary: "Dietary needs or allergies",
  accessibility: "Accessibility needs",
  notes: "Private notes",
};
const FIELDS = Object.keys(FIELD_LABELS) as (keyof GuestFormValues)[];
const CONTACT: readonly string[] = ["email", "phone", "ageGroup", "tags"];
const PRIVATE: readonly string[] = ["dietary", "accessibility", "notes"];
type Section = "contact" | "private";

/** "A", "A and B", "A, B and C". */
function listOf(items: readonly string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function valuesOf(form: FormData | HTMLFormElement): GuestFormValues {
  const data = form instanceof FormData ? form : new FormData(form);
  return Object.fromEntries(FIELDS.map((k) => [k, String(data.get(k) ?? "")])) as GuestFormValues;
}

const tidy = (value: string) => value.replace(/\s+/g, " ").trim();

function contactSummary(v: GuestFormValues): string {
  const age = v.ageGroup === "adult" ? "Adult" : v.ageGroup === "child" ? "Child" : "";
  const parts = [v.email, v.phone, age, v.tags].map(tidy).filter(Boolean);
  return parts.length ? parts.join(" · ") : "Nothing added";
}

function privateSummary(v: GuestFormValues): string {
  const noted = (["dietary", "accessibility", "notes"] as const)
    .filter((k) => tidy(v[k]))
    .map(
      (k) =>
        ({ dietary: "dietary needs", accessibility: "accessibility needs", notes: "notes" })[k],
    );
  return noted.length ? `Noted: ${listOf(noted)}` : "Nothing noted";
}

/** An optional group of fields, collapsed to its name and a short current value (RD-01E). */
function FieldSection({
  title,
  summary,
  attention,
  open,
  onToggle,
  children,
}: {
  title: string;
  summary: string;
  attention: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <details
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
      className="group rounded-card border border-border-hairline"
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block text-label-lg font-semibold">{title}</span>
          <span
            className={cn(
              "block truncate text-body-sm",
              attention ? "font-semibold text-danger" : "text-ink-muted",
            )}
          >
            {attention ? "Needs attention" : summary}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className="size-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="space-y-4 px-4 pb-4">{children}</div>
    </details>
  );
}

/**
 * Edit one guest: a short edit in a tray (RD-01E). Name and household come first; contact details
 * and private details sit in sections that show their current value while collapsed and open
 * themselves when they hold a problem. A household change is previewed before saving. Save and
 * Cancel stay at the foot of the tray. On failure nothing typed is lost; on success the tray closes
 * with one confirmation. Private fields are only rendered when `showPrivate` is true (the server
 * also refuses to read them otherwise).
 */
export function GuestForm({
  workspaceId,
  householdNames,
  initial,
  guest,
  showPrivate,
}: {
  workspaceId: string;
  householdNames: readonly string[];
  initial: GuestFormValues;
  guest: { id: string; version: number };
  showPrivate: boolean;
}) {
  const complete = useTrayComplete();
  const cancel = useTrayClose();
  const { toast } = useToast();
  const saveRef = useRef<HTMLButtonElement>(null);
  // Set when a save is sent, so a second click or Enter cannot send the same version twice.
  const saving = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<Record<Section, boolean>>({ contact: false, private: false });
  const [current, setCurrent] = useState<GuestFormValues>(initial);
  const [household, setHousehold] = useState({ name: tidy(initial.household), exists: true });
  const householdTimer = useRef<number | undefined>(undefined);
  const pendingHousehold = useRef<{ name: string; exists: boolean } | null>(null);
  // Saving describes the household change at once, so the preview never appears after focus has
  // moved to a problem and pushes that field out of view.
  function settleHousehold() {
    window.clearTimeout(householdTimer.current);
    if (pendingHousehold.current) setHousehold(pendingHousehold.current);
    pendingHousehold.current = null;
  }
  const readFrame = useRef(0);
  useEffect(
    () => () => {
      window.clearTimeout(householdTimer.current);
      window.cancelAnimationFrame(readFrame.current);
    },
    [],
  );

  const [state, formAction, pending] = useActionState(
    async (prev: GuestActionState, form: FormData): Promise<GuestActionState> => {
      let next: GuestActionState;
      try {
        next = await saveGuest(prev, form);
      } catch {
        next = {
          status: "error",
          message:
            "We couldn't reach the server, so nothing was saved. Your changes are still here. Try again.",
          fieldErrors: {},
          values: valuesOf(form),
        };
      } finally {
        saving.current = false;
      }
      setAttempt((n) => n + 1);
      if (next.status === "ok") {
        const name = tidy(String(form.get("fullName") ?? ""));
        const message = name ? `Saved changes to ${name}.` : next.message;
        if (complete) complete(message);
        else toast({ message });
        return next;
      }
      if (next.status === "error") {
        const bad = Object.keys(next.fieldErrors);
        if (bad.length > 0) {
          setOpen((o) => ({
            contact: o.contact || bad.some((k) => CONTACT.includes(k)),
            private: o.private || bad.some((k) => PRIVATE.includes(k)),
          }));
          const labels = bad.map((k) => FIELD_LABELS[k as keyof GuestFormValues] ?? k);
          return { ...next, message: `Not saved. Check ${listOf(labels)}.` };
        }
      }
      return next;
    },
    idle,
  );

  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const v = (k: keyof GuestFormValues) => echoed?.[k] ?? initial[k];
  const contactError = CONTACT.some((k) => Boolean(errors[k]));
  const privateError = PRIVATE.some((k) => Boolean(errors[k]));

  // The collapsed sections show what is in them now, not what was loaded.
  function track(form: HTMLFormElement) {
    window.cancelAnimationFrame(readFrame.current);
    readFrame.current = window.requestAnimationFrame(() => setCurrent(valuesOf(form)));
  }

  const before = tidy(initial.household);
  const who = tidy(current.fullName) || "This guest";
  const impact: ImpactItem[] = [];
  if (before.toLowerCase() !== household.name.toLowerCase()) {
    if (before) impact.push({ id: "leave", tone: "info", text: `${who} leaves ${before}.` });
    if (household.name) {
      impact.push({
        id: "join",
        tone: "info",
        text: household.exists
          ? `${who} joins ${household.name}.`
          : `Creates a new household, ${household.name}, with ${who} in it.`,
      });
    }
  }

  return (
    <form
      onSubmitCapture={(event) => {
        settleHousehold();
        guardHouseholdEditor(event);
        if (event.defaultPrevented) return;
        // Remove guest submits this form to its own action; only Save is guarded here.
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        if (submitter && submitter !== saveRef.current) return;
        if (saving.current) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        saving.current = true;
      }}
      onInput={(event) => track(event.currentTarget)}
      onChange={(event) => track(event.currentTarget)}
      action={formAction}
      className="space-y-4"
      noValidate
    >
      <Hidden values={{ workspaceId, guestId: guest.id, version: guest.version }} />
      <TextField
        label="Name"
        name="fullName"
        required
        maxLength={120}
        autoComplete="off"
        defaultValue={v("fullName")}
        error={errors.fullName}
      />
      <HouseholdPicker
        workspaceId={workspaceId}
        householdNames={householdNames}
        defaultValue={v("household")}
        error={errors.household}
        hint="Choose an existing household or type a new name. Clear it to take them out of their household."
        onSelectionChange={(name, exists) => {
          // Settle before describing the change, so a screen reader is not told about every letter.
          window.clearTimeout(householdTimer.current);
          pendingHousehold.current = { name, exists };
          householdTimer.current = window.setTimeout(settleHousehold, 500);
        }}
      />
      {impact.length > 0 && (
        <ImpactPreview title="When you save" items={impact} testId="guest-edit-impact" />
      )}
      <FieldSection
        title="Contact and tags"
        summary={contactSummary(current)}
        attention={contactError}
        open={open.contact}
        onToggle={(next) => setOpen((o) => ({ ...o, contact: next }))}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Email"
            name="email"
            type="email"
            maxLength={254}
            autoComplete="off"
            defaultValue={v("email")}
            error={errors.email}
          />
          <TextField
            label="Phone"
            name="phone"
            type="tel"
            maxLength={30}
            autoComplete="off"
            defaultValue={v("phone")}
            error={errors.phone}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <SegmentedField
            key={`age:${v("ageGroup")}`}
            label="Adult or child"
            name="ageGroup"
            defaultValue={v("ageGroup")}
            error={errors.ageGroup}
            options={[
              { value: "", label: "Not set" },
              { value: "adult", label: "Adult" },
              { value: "child", label: "Child" },
            ]}
          />
          <TextField
            label="Tags"
            hint="Separate with commas, for example Family, College friends."
            name="tags"
            autoComplete="off"
            defaultValue={v("tags")}
            error={errors.tags}
          />
        </div>
      </FieldSection>
      {showPrivate && (
        <FieldSection
          title="Private details"
          summary={privateSummary(current)}
          attention={privateError}
          open={open.private}
          onToggle={(next) => setOpen((o) => ({ ...o, private: next }))}
        >
          <p className="text-body-sm text-ink-muted">
            Only people with access to private details (the owner and partner by default) can see
            these. They are left out of exports and are never shown to guests.
          </p>
          <NoteField
            label="Dietary needs or allergies"
            name="dietary"
            maxLength={500}
            defaultValue={v("dietary")}
            error={errors.dietary}
          />
          <NoteField
            label="Accessibility needs"
            name="accessibility"
            maxLength={500}
            defaultValue={v("accessibility")}
            error={errors.accessibility}
          />
          <NoteField
            label="Private notes"
            name="notes"
            maxLength={500}
            defaultValue={v("notes")}
            error={errors.notes}
          />
        </FieldSection>
      )}
      <TrayFooter>
        {state.status === "error" && (
          // Remounted per attempt, so each failed save is announced once, even with the same words.
          <p key={attempt} role="alert" className="text-body-md text-danger">
            {state.message}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          {/* aria-disabled, not disabled: focus stays on Save while it works. */}
          <Button ref={saveRef} type="submit" aria-disabled={pending || undefined}>
            {pending ? "Saving…" : "Save changes"}
          </Button>
          <Button type="button" variant="outline" onClick={cancel}>
            Cancel
          </Button>
        </div>
      </TrayFooter>
      {/* Set apart, after Save: removing asks once more before it archives the guest. */}
      <div className="border-t border-border-hairline pt-4">
        <RemoveRecordButton
          action={setGuestArchived}
          label="Remove from wedding"
          confirmText={`Remove ${v("fullName") || "this guest"} from the wedding? They come off your guest list and stop counting at every event.`}
          details={
            <RemovalPreview
              workspaceId={workspaceId}
              guestId={guest.id}
              eventId={null}
              fallback="Any seat they hold is released. You can restore them later from Archived guests."
            />
          }
          extra={{ name: "archived", value: "true" }}
        />
      </div>
    </form>
  );
}

export function ArchiveGuestForm({
  workspaceId,
  guestId,
  version,
  archived,
  name,
}: {
  workspaceId: string;
  guestId: string;
  version: number;
  archived: boolean;
  name: string;
}) {
  const [state, formAction, pending] = useTrayActionState(setGuestArchived, idle);
  return (
    <form action={formAction} className="space-y-2">
      <Hidden values={{ workspaceId, guestId, version, archived: String(!archived) }} />
      <p className="text-body-sm text-ink-muted">
        {archived
          ? "Restoring puts this person back on your guest list."
          : "Archiving removes this person from your counts but keeps their record."}
      </p>
      <Button type="submit" variant="outline" disabled={pending}>
        {archived ? `Restore ${name}` : `Archive ${name}`}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

/**
 * The Edit sheet opened from the guest list. The list holds no private details, so this reads the
 * guest (current version, household, private notes if allowed) when the sheet opens, then shows the
 * same form as the guest's page.
 */
export function EditGuestSheet({ workspaceId, guestId }: { workspaceId: string; guestId: string }) {
  const [data, setData] = useState<GuestEditData | null>(null);
  useEffect(() => {
    let live = true;
    loadGuestForEdit(workspaceId, guestId)
      .then((d) => live && setData(d))
      .catch(
        () =>
          live && setData({ status: "error", message: "Could not load this guest. Try again." }),
      );
    return () => {
      live = false;
    };
  }, [workspaceId, guestId]);
  if (!data) {
    return (
      <p role="status" className="text-body-md text-ink-muted">
        Loading…
      </p>
    );
  }
  if (data.status === "error") {
    return (
      <p role="alert" className="text-body-md text-danger">
        {data.message}
      </p>
    );
  }
  return (
    <GuestForm
      workspaceId={workspaceId}
      householdNames={data.householdNames}
      guest={{ id: guestId, version: data.version }}
      showPrivate={data.showPrivate}
      initial={data.values}
    />
  );
}

/**
 * "Remove from wedding" on a guest row. Guests are never erased, because replies, invitations and the audit
 * trail refer to them: this archives (the same versioned action as "Archive this guest"), which
 * takes them out of counts and releases their seat, and can be reversed from Archived guests.
 */
export function RemoveGuestForm({
  workspaceId,
  guestId,
  version,
  name,
}: {
  workspaceId: string;
  guestId: string;
  version: number;
  name: string;
}) {
  const [state, formAction, pending] = useTrayActionState(setGuestArchived, idle);
  return (
    <form action={formAction} className="space-y-3">
      <Hidden values={{ workspaceId, guestId, version, archived: "true" }} />
      <p className="text-body-md">
        {name} comes off your guest list and stops counting at every event. To take them off one
        event only, use that event’s guest list.
      </p>
      <RemovalPreview
        workspaceId={workspaceId}
        guestId={guestId}
        eventId={null}
        fallback="Any seat they hold is released. Their record and reply history are kept, and you can bring them back from Archived guests."
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          Remove {name} from wedding
        </Button>
        <CancelButton />
      </div>
      <Feedback state={state} />
    </form>
  );
}

function CancelButton() {
  const close = useTrayClose();
  return (
    <Button type="button" variant="outline" onClick={close}>
      Cancel
    </Button>
  );
}

export function HouseholdForm({
  workspaceId,
  household,
}: {
  workspaceId: string;
  household: { id: string; version: number; name: string; address: string; notes: string };
}) {
  const [state, formAction, pending] = useTrayActionState(saveHousehold, idle);
  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const v = (k: "name" | "address" | "notes") => echoed?.[k] ?? household[k];
  return (
    <form action={formAction} className="space-y-4" noValidate key={household.version}>
      <Hidden values={{ workspaceId, householdId: household.id, version: household.version }} />
      <TextField
        label="Household name"
        name="name"
        required
        maxLength={120}
        autoComplete="off"
        defaultValue={v("name")}
        error={errors.name}
      />
      <TextAreaField
        label="Mailing address"
        hint="Private. Used for invitations by post."
        name="address"
        rows={2}
        maxLength={300}
        defaultValue={v("address")}
        error={errors.address}
      />
      <NoteField
        label="Household notes"
        name="notes"
        maxLength={500}
        defaultValue={v("notes")}
        error={errors.notes}
      />
      <TrayFooter>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save household"}
        </Button>
        <Feedback state={state} />
      </TrayFooter>
    </form>
  );
}
