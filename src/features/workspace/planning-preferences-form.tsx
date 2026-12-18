"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Card, CardTitle } from "@/components/ui/card";
import { SaveBar, useUnsavedGuard } from "@/components/ui/save-bar";
import { TextAreaField } from "@/components/ui/text-area-field";
import { TextField } from "@/components/ui/text-field";
import {
  planningTextFields,
  type PlanningPreferences,
} from "@/domain/wedding/planning-preferences";
import { SCORE_KEYS, type ScoreKey, type ScoreWeights } from "@/domain/venues/scorecard";
import { VenueWeightsFields } from "@/features/venues/scorecard-forms";
import {
  savePlanningPreferences,
  type PlanningPreferencesState,
} from "@/server/workspace/planning-preferences";

const initialState: PlanningPreferencesState = { status: "idle" };

export function PlanningPreferencesForm({
  workspaceId,
  version,
  defaults,
  weights,
  airportEstimate,
  openWeights = false,
  readOnly = false,
}: {
  workspaceId: string;
  version: number;
  defaults: PlanningPreferences;
  weights: ScoreWeights;
  /** Estimated minutes from the nearest major airport to the wedding location, if known. */
  airportEstimate: number | null;
  /** Scroll the venue scoring weights into view on arrival (?weights=1). */
  openWeights?: boolean;
  /** Members who can view but not change wedding settings. */
  readOnly?: boolean;
}) {
  // Fields are disabled while a save is in flight, so nothing typed can be lost before "saved".
  const [dirty, setDirty] = useState(false);
  const [state, action, pending] = useActionState(
    async (prev: PlanningPreferencesState, form: FormData) => {
      setDirty(false);
      const next = await savePlanningPreferences(prev, form);
      if (next.status === "error") setDirty(true);
      return next;
    },
    initialState,
  );
  useUnsavedGuard(dirty);
  const invalid = state.status === "error" ? state : undefined;
  const weightsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (openWeights) weightsRef.current?.scrollIntoView({ block: "start" });
  }, [openWeights]);
  return (
    <form
      action={action}
      aria-label="Planning preferences form"
      className="space-y-6 [&_input]:scroll-mb-56 [&_select]:scroll-mb-56 [&_textarea]:scroll-mb-56"
      noValidate
      onChange={readOnly ? undefined : () => setDirty(true)}
    >
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="version" value={version} />
      <fieldset disabled={pending || readOnly} className="m-0 min-w-0 space-y-6 border-0 p-0">
        <Card as="section" aria-labelledby="prefs-looking-for" className="space-y-4">
          <div className="space-y-1">
            <CardTitle id="prefs-looking-for">What you&apos;re looking for</CardTitle>
            <p className="text-body-md text-ink-muted">
              Saved venues and vendors are checked against these. Leave anything blank until you
              know it.
            </p>
          </div>
          <fieldset className="m-0 min-w-0 space-y-4 border-0 p-0">
            <legend className="sr-only">What you&apos;re looking for</legend>
            {planningTextFields.map((field) => (
              <TextAreaField
                key={field.key}
                name={field.key}
                label={field.label}
                hint={"hint" in field ? field.hint : undefined}
                maxLength={600}
                defaultValue={invalid?.values[field.key] ?? defaults[field.key] ?? ""}
                error={invalid?.errors[field.key]}
              />
            ))}
          </fieldset>
        </Card>
        <Card as="section" aria-labelledby="prefs-travel" className="space-y-4">
          <div className="space-y-1">
            <CardTitle id="prefs-travel">Airport travel</CardTitle>
            <p className="text-body-md text-ink-muted">
              How far guests would travel from a major airport, and how far it really is. Recorded
              for your plan; nothing is calculated from these yet.
            </p>
          </div>
          <fieldset className="m-0 min-w-0 space-y-4 border-0 p-0">
            <legend className="sr-only">Airport travel</legend>
            <TextField
              name="airportMinutes"
              label="Maximum travel time from a major airport (minutes)"
              hint="The longest trip you want guests to face. Venues with an airport travel time entered are checked against it."
              inputMode="numeric"
              defaultValue={
                invalid?.values.airportMinutes ?? defaults.airportMinutes?.toString() ?? ""
              }
              error={invalid?.errors.airportMinutes}
            />
            <TextField
              name="airportEstimate"
              label="Estimated travel time from the nearest major airport (minutes)"
              hint="Your own estimate of the trip to your wedding location, for your reference. Leave blank if you don't know yet."
              inputMode="numeric"
              defaultValue={invalid?.values.airportEstimate ?? airportEstimate?.toString() ?? ""}
              error={invalid?.errors.airportEstimate}
            />
          </fieldset>
        </Card>
        <div ref={weightsRef} className="scroll-mt-4">
          <Card as="section" aria-labelledby="prefs-weights" className="space-y-4">
            <CardTitle id="prefs-weights">Venue scoring weights</CardTitle>
            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className="sr-only">Venue scoring weights</legend>
              <VenueWeightsFields
                weights={
                  Object.fromEntries(
                    SCORE_KEYS.map((k) => [k, invalid?.values[k] ?? String(weights[k])]),
                  ) as Record<ScoreKey, string>
                }
                errors={invalid?.errors}
                disabled={pending || readOnly}
              />
            </fieldset>
          </Card>
        </div>
      </fieldset>
      {readOnly ? (
        <p className="text-body-md text-ink-muted">
          You can view these preferences. Ask the workspace owner to change them.
        </p>
      ) : (
        <SaveBar
          covers="every section on this page"
          dirty={dirty}
          pending={pending}
          failed={invalid !== undefined}
          saved={state.status === "ok" ? state.message : null}
          label="Save preferences"
          pendingLabel="Saving…"
          detail={
            <>
              {invalid && (
                <p role="alert" className="text-body-md text-danger">
                  {invalid.message}
                </p>
              )}
            </>
          }
        />
      )}
    </form>
  );
}
