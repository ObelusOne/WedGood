"use client";

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { useTrayActionState } from "@/components/ui/tray";
import { SaveBar, useUnsavedGuard } from "@/components/ui/save-bar";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { SUPPORTED_CURRENCIES } from "@/domain/wedding/settings";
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

export function SettingsForm({
  action,
  defaults,
  timeZones,
  submitLabel,
  pendingLabel,
  hidden,
  readOnly = false,
}: {
  action: Action;
  defaults: SettingsDefaults;
  timeZones: readonly string[];
  submitLabel: string;
  pendingLabel: string;
  hidden: Record<string, string>;
  readOnly?: boolean;
}) {
  // The Save bar tracks unsaved edits. Fields are disabled while a save is in flight,
  // so nothing typed can be lost between "saving" and "saved".
  const [dirty, setDirty] = useState(false);
  const [state, formAction, pending] = useTrayActionState(
    async (prev: SettingsFormState, form: FormData) => {
      setDirty(false);
      const next = await action(prev, form);
      if (next.status === "error") setDirty(true);
      return next;
    },
    { status: "idle" } as SettingsFormState,
  );
  useUnsavedGuard(dirty);
  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const v = (k: keyof SettingsDefaults) => echoed?.[k] ?? defaults[k];

  const coupleFields = (
    <>
      <TextField
        label="Your name"
        name="partnerOneName"
        maxLength={80}
        autoComplete="off"
        defaultValue={v("partnerOneName")}
        error={errors.partnerOneName}
      />
      <TextField
        label="Your partner's name"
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
      hint="Where the wedding takes place. Dates and times follow this zone."
      name="timezone"
      required
      defaultValue={v("timezone")}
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
      className="space-y-6 [&_input]:scroll-mb-56 [&_select]:scroll-mb-56 [&_textarea]:scroll-mb-56"
      noValidate
      onChange={!readOnly ? () => setDirty(true) : undefined}
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <fieldset disabled={readOnly || pending} className="m-0 min-w-0 space-y-8 border-0 p-0">
        <FormSection title="The couple">{coupleFields}</FormSection>
        <FormSection title="When and where">
          {dateField}
          {locationField}
          {timeZoneField}
        </FormSection>
        <FormSection title="Targets">
          {guestTargetField}
          {budgetField}
          {currencyField}
        </FormSection>
      </fieldset>

      {readOnly ? (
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
          detail={<SaveDetail state={state} workspaceId={hidden.workspaceId} />}
        />
      )}
    </form>
  );
}

/** The server's answer to a save beyond what the Save bar says: the problem and the date-review path. */
function SaveDetail({
  state,
  workspaceId,
}: {
  state: SettingsFormState;
  workspaceId: string | undefined;
}) {
  return (
    <>
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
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

/** One group of fields under its own heading. The fieldset's legend is read aloud; the heading is seen. */
function FormSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-4">
      <h2 id={id} className="font-serif text-headline-sm">
        {title}
      </h2>
      <fieldset className="mx-0 min-w-0 space-y-4 border-0 p-0">
        <legend className="sr-only">{title}</legend>
        {children}
      </fieldset>
    </section>
  );
}
