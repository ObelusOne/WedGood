"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTrayActionState } from "@/components/ui/tray";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { SaveBar, useUnsavedGuard } from "@/components/ui/save-bar";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { SUPPORTED_CURRENCIES, isValidTimeZone } from "@/domain/wedding/settings";
import type { SettingsFormState } from "@/server/workspace/actions";

export type SettingsDefaults = {
  name: string;
  date: string;
  timezone: string;
  baseCurrency: string;
  targetBudget: string;
  targetGuestCount: string;
  location: string;
  partnerOneName: string;
  partnerTwoName: string;
};

type Action = (state: SettingsFormState, form: FormData) => Promise<SettingsFormState>;

/** The details a new wedding can leave out; onboarding gathers them under "Add what you know". */
const OPTIONAL_FIELDS = ["date", "location", "targetGuestCount", "targetBudget"] as const;
const OPTIONAL_NAMES: Record<(typeof OPTIONAL_FIELDS)[number], string> = {
  date: "date",
  location: "location",
  targetGuestCount: "guest count",
  targetBudget: "budget",
};

export function SettingsForm({
  action,
  defaults,
  timeZones,
  submitLabel,
  pendingLabel,
  hidden,
  detectTimeZone = false,
  readOnly = false,
  cards = false,
  layout = "settings",
}: {
  action: Action;
  defaults: SettingsDefaults;
  timeZones: readonly string[];
  submitLabel: string;
  pendingLabel: string;
  hidden: Record<string, string>;
  /** Pre-select the browser's zone (new workspaces only; never overrides a saved value). */
  detectTimeZone?: boolean;
  readOnly?: boolean;
  /** Each group becomes its own titled card, like the Display page. */
  cards?: boolean;
  /**
   * `onboarding`: names, then time zone and currency to confirm, then the optional details folded
   * under "Add what you know" (RD-03B). `settings`: every group open, as on Wedding details.
   */
  layout?: "settings" | "onboarding";
}) {
  // On Settings, the Save bar tracks unsaved edits. Fields are disabled while a save is in flight,
  // so nothing typed can be lost between "saving" and "saved".
  const [dirty, setDirty] = useState(false);
  const [state, formAction, pending] = useTrayActionState(
    layout === "onboarding"
      ? keepFormOnLostResponse(action)
      : async (prev: SettingsFormState, form: FormData) => {
          setDirty(false);
          const next = await action(prev, form);
          if (next.status === "error") setDirty(true);
          return next;
        },
    { status: "idle" } as SettingsFormState,
  );
  useUnsavedGuard(layout === "settings" && dirty);
  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const v = (k: keyof SettingsDefaults) => echoed?.[k] ?? defaults[k];

  // Onboarding's optional section opens when a response flags one of its fields, and otherwise
  // stays as the member left it. (FormErrorFocus also opens it before moving focus.)
  const optionalErrors = OPTIONAL_FIELDS.some((k) => errors[k]);
  const [optionalOpen, setOptionalOpen] = useState(false);
  const [seenState, setSeenState] = useState(state);
  if (seenState !== state) {
    setSeenState(state);
    if (optionalErrors) setOptionalOpen(true);
  }
  // What has been typed into the section, so its folded summary stays current.
  const [typed, setTyped] = useState<Partial<Record<keyof SettingsDefaults, string>>>({});
  const added = OPTIONAL_FIELDS.filter((k) => (typed[k] ?? v(k)).trim() !== "").map(
    (k) => OPTIONAL_NAMES[k],
  );

  // The browser's zone is synced into the DOM select once, unless the user already chose one.
  const zoneRef = useRef<HTMLSelectElement>(null);
  const zoneTouched = useRef(false);
  useEffect(() => {
    if (!detectTimeZone || zoneTouched.current || !zoneRef.current) return;
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (detected && timeZones.includes(detected) && isValidTimeZone(detected)) {
      zoneRef.current.value = detected;
    }
  }, [detectTimeZone, timeZones]);

  const coupleFields = (
    <>
      <TextField
        label="Partner 1 name"
        name="partnerOneName"
        maxLength={80}
        autoComplete="off"
        defaultValue={v("partnerOneName")}
        error={errors.partnerOneName}
      />
      <TextField
        label="Partner 2 name"
        name="partnerTwoName"
        maxLength={80}
        autoComplete="off"
        defaultValue={v("partnerTwoName")}
        error={errors.partnerTwoName}
      />
      <TextField
        label="Wedding name"
        name="name"
        maxLength={160}
        autoComplete="off"
        hint="Leave blank to use your names, like “Alex & Morgan”."
        defaultValue={v("name")}
        error={errors.name}
      />
    </>
  );
  const dateField = (
    <TextField
      label="Wedding date"
      hint="Have a date in mind? It's okay if you're still deciding."
      name="date"
      type="date"
      defaultValue={v("date")}
      error={errors.date}
    />
  );
  const locationField = (
    <TextField
      label="Location"
      hint="Where the wedding will be. A city or region is plenty. Optional."
      name="location"
      maxLength={200}
      autoComplete="off"
      defaultValue={v("location")}
      error={errors.location}
    />
  );
  const timeZoneField = (
    <SelectField
      label="Time zone"
      hint={
        layout === "onboarding"
          ? "Where the wedding takes place. We started with this device's zone; dates and times follow it."
          : "Where the wedding takes place. Dates and times follow this zone."
      }
      name="timezone"
      required
      ref={zoneRef}
      defaultValue={v("timezone")}
      onChange={() => {
        zoneTouched.current = true;
      }}
      error={errors.timezone}
    >
      {timeZones.map((z) => (
        <option key={z} value={z}>
          {z.replaceAll("_", " ")}
        </option>
      ))}
    </SelectField>
  );
  const guestTargetField = (
    <TextField
      label="Guest count target"
      hint="A rough number is fine. Optional."
      name="targetGuestCount"
      inputMode="numeric"
      autoComplete="off"
      defaultValue={v("targetGuestCount")}
      error={errors.targetGuestCount}
    />
  );
  const budgetField = (
    <TextField
      label="Budget target"
      hint="Set a target, or come back when you're ready."
      name="targetBudget"
      inputMode="decimal"
      autoComplete="off"
      defaultValue={v("targetBudget")}
      error={errors.targetBudget}
    />
  );
  const currencyField = (
    <SelectField
      label="Currency"
      hint={
        layout === "onboarding"
          ? "Budgets, quotes and payments are kept in this currency."
          : undefined
      }
      name="baseCurrency"
      required
      defaultValue={v("baseCurrency")}
      error={errors.baseCurrency}
    >
      {SUPPORTED_CURRENCIES.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </SelectField>
  );

  return (
    <form
      action={formAction}
      className={
        layout === "settings"
          ? "space-y-6 [&_input]:scroll-mb-56 [&_select]:scroll-mb-56 [&_textarea]:scroll-mb-56"
          : "space-y-6"
      }
      noValidate
      onChange={layout === "settings" && !readOnly ? () => setDirty(true) : undefined}
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {layout === "onboarding" ? (
        <fieldset disabled={readOnly || pending} className="m-0 min-w-0 space-y-8 border-0 p-0">
          <FormSection cards={false} title="The couple" description="">
            {coupleFields}
          </FormSection>
          <FormSection cards={false} title="Time zone and currency" description="">
            {timeZoneField}
            {currencyField}
          </FormSection>
          <details
            open={optionalOpen}
            onToggle={(event) => setOptionalOpen(event.currentTarget.open)}
            className="group rounded-card border border-border-hairline"
          >
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">
                <span className="block text-label-lg font-semibold">Add what you know</span>
                <span
                  className={
                    optionalErrors
                      ? "block text-body-sm font-semibold text-danger"
                      : "block text-body-sm text-ink-muted"
                  }
                >
                  {optionalErrors
                    ? "Needs attention"
                    : added.length
                      ? `Added: ${added.join(", ")}`
                      : "Date, location, guest count and budget. All optional."}
                </span>
              </span>
              <ChevronDown
                aria-hidden="true"
                className="size-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
              />
            </summary>
            <div
              className="space-y-4 px-4 pb-4"
              onInput={(event) => {
                const field = event.target;
                if (field instanceof HTMLInputElement && field.name in OPTIONAL_NAMES) {
                  setTyped((prev) => ({ ...prev, [field.name]: field.value }));
                }
              }}
            >
              <p className="text-body-sm text-ink-muted">
                Leave anything blank. You can add or change these later in Settings, Wedding
                details.
              </p>
              {dateField}
              {locationField}
              {guestTargetField}
              {budgetField}
            </div>
          </details>
        </fieldset>
      ) : (
        <fieldset
          disabled={readOnly || pending}
          className={`m-0 min-w-0 border-0 p-0 ${cards ? "space-y-6" : "space-y-8"}`}
        >
          <FormSection
            cards={cards}
            title="The couple"
            description="Your names appear across your plan. Leave anything blank until you know it."
          >
            {coupleFields}
          </FormSection>
          <FormSection
            cards={cards}
            title="When and where"
            description="Your date, location and time zone feed your checklist, events and countdown."
          >
            {dateField}
            {locationField}
            {timeZoneField}
          </FormSection>
          <FormSection
            cards={cards}
            title="Targets"
            description="Guest and budget targets feed your budget and capacity checks."
          >
            {guestTargetField}
            {budgetField}
            {currencyField}
          </FormSection>
        </fieldset>
      )}

      {layout === "settings" ? (
        readOnly ? (
          <p className="text-body-md text-ink-muted">
            You can view these details. Ask the workspace owner to change them.
          </p>
        ) : (
          <SaveBar
            covers="every section on this page"
            dirty={dirty}
            pending={pending}
            failed={state.status === "error"}
            saved={state.status === "ok" ? state.message : null}
            label={submitLabel}
            pendingLabel={pendingLabel}
            detail={<SaveDetail state={state} workspaceId={hidden.workspaceId} showOk={false} />}
          />
        )
      ) : (
        <>
          <div aria-live="polite" className="min-h-6">
            <SaveDetail state={state} workspaceId={hidden.workspaceId} showOk />
          </div>
          {readOnly ? (
            <p className="text-body-md text-ink-muted">
              You can view these details. Ask the workspace owner to change them.
            </p>
          ) : (
            <Button type="submit" variant="primary" disabled={pending} className="w-full sm:w-auto">
              {pending ? pendingLabel : submitLabel}
            </Button>
          )}
        </>
      )}
    </form>
  );
}

/** The server's answer to a save: the problem, the confirmation, and the date-review path. */
function SaveDetail({
  state,
  workspaceId,
  showOk,
}: {
  state: SettingsFormState;
  workspaceId: string | undefined;
  /** The Save bar already says "Saved.", so it asks for the rest only. */
  showOk: boolean;
}) {
  return (
    <>
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
      {state.status === "ok" && showOk && (
        <p className="text-body-md text-action-secondary">{state.message}</p>
      )}
      {state.status === "ok" && state.reviewMoves && workspaceId && (
        <p className="mt-1 text-body-md">
          Your date changed.{" "}
          <Link
            href={`/app/${workspaceId}/plan/review-dates`}
            className="font-semibold text-action-emphasis underline underline-offset-4"
          >
            Review {state.reviewMoves} checklist {state.reviewMoves === 1 ? "date" : "dates"}
          </Link>
          . Nothing has moved yet.
        </p>
      )}
    </>
  );
}

/**
 * Creating a wedding: when the request or its response is lost, keep the form and everything typed
 * instead of failing the page. The page's idempotency key stays the same, so trying again returns
 * the wedding the lost request may already have created rather than making a second one.
 * Redirects and other Next.js control flow pass through.
 */
function keepFormOnLostResponse(action: Action): Action {
  return async (state, form) => {
    try {
      return await action(state, form);
    } catch (error) {
      unstable_rethrow(error);
      const values = Object.fromEntries(
        [...form.entries()].flatMap(([k, value]) =>
          typeof value === "string" ? [[k, value]] : [],
        ),
      );
      return {
        status: "error",
        message:
          "We couldn't reach the server, so we can't tell whether your workspace was created. Your details are still here. Try again: it won't create a second one.",
        fieldErrors: {},
        values,
      };
    }
  };
}

/** One group of fields: a plain fieldset, or its own titled card on the settings pages. */
function FormSection({
  cards,
  title,
  description,
  children,
}: {
  cards: boolean;
  title: string;
  description: string;
  children: ReactNode;
}) {
  const id = useId();
  if (!cards) {
    return (
      <fieldset className="mx-0 min-w-0 space-y-4 border-0 p-0">
        <legend className="mb-2 font-serif text-headline-sm">{title}</legend>
        {children}
      </fieldset>
    );
  }
  return (
    <Card as="section" aria-labelledby={id} className="space-y-4">
      <div className="space-y-1">
        <CardTitle id={id}>{title}</CardTitle>
        <p className="text-body-md text-ink-muted">{description}</p>
      </div>
      <fieldset className="mx-0 min-w-0 space-y-4 border-0 p-0">
        <legend className="sr-only">{title}</legend>
        {children}
      </fieldset>
    </Card>
  );
}
