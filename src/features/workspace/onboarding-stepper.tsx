"use client";

import { unstable_rethrow } from "next/navigation";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import { SelectField } from "@/components/ui/select-field";
import { StepHeading } from "@/components/ui/stepper";
import { TextField } from "@/components/ui/text-field";
import { useTrayActionState } from "@/components/ui/tray";
import {
  checkEventBatch,
  pickedEvents,
  startingPicks,
  type EventPick,
} from "@/domain/events/several";
import {
  describeCurrency,
  describeTimeZone,
  firstStepWithError,
  ONBOARDING_STEPS,
  PLANNING_STAGES,
  PLANNING_STAGE_LABELS,
  planningStartLine,
  readPlanningStage,
  restrictToStep,
  stepErrors,
  type OnboardingErrors,
  type OnboardingStep,
  type OnboardingValues,
  type PlanningStage,
} from "@/domain/wedding/onboarding";
import { SUPPORTED_CURRENCIES, isValidTimeZone } from "@/domain/wedding/settings";
import { EventPicker } from "@/features/events/event-picker";
import type { SettingsFormState } from "@/server/workspace/actions";

type Action = (state: SettingsFormState, form: FormData) => Promise<SettingsFormState>;

/** The browser's own time zone, or "" when it cannot say; `null` on the server, where there is none. */
const subscribeNever = () => () => {};
function readDeviceZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    return "";
  }
}
const noDeviceZone = (): null => null;

/**
 * Creating a wedding, one question at a time (RF-05A): names, the date, the place, guests and
 * budget, what they're hosting (EVT-3), where they are in planning (PATH-2), then a closing line
 * that confirms the time zone and currency and says where Create leads. The questions after the
 * names can all be skipped, and an unknown stays unknown: it is sent blank, never as zero. Nothing
 * is created until the last screen, in one request that carries the page's idempotency key and the
 * events, so trying again after a lost response returns the same wedding with one set of events.
 * The planning answer only picks the first page; it is never stored.
 *
 * The answers live here, and every one of them is also sent as a hidden field, so a screen that is
 * not showing still reaches the server. The screen's own inputs carry no `name` for that reason.
 */
export function OnboardingStepper({
  action,
  timeZones,
  idempotencyKey,
  firstScreenNote,
}: {
  action: Action;
  timeZones: readonly string[];
  idempotencyKey: string;
  /** Shown under the first question only, such as where an invited helper should go instead. */
  firstScreenNote?: ReactNode;
}) {
  const [state, formAction, pending] = useTrayActionState(keepFormOnLostResponse(action), {
    status: "idle",
  } as SettingsFormState);
  const [step, setStep] = useState<OnboardingStep>("names");
  const [values, setValues] = useState<OnboardingValues>({
    partnerOneName: "",
    partnerTwoName: "",
    date: "",
    location: "",
    targetGuestCount: "",
    targetBudget: "",
    timezone: "",
    baseCurrency: "USD",
  });
  const [errors, setErrors] = useState<OnboardingErrors>({});
  const [picks, setPicks] = useState<EventPick[]>(() => startingPicks());
  const [eventsError, setEventsError] = useState<string | undefined>();
  const [stage, setStage] = useState<PlanningStage | "">("");
  const [focusKey, setFocusKey] = useState(0);
  const [changing, setChanging] = useState(false);

  // The device's zone is the starting answer; with none we can use, the person picks one.
  const device = useSyncExternalStore(subscribeNever, readDeviceZone, noDeviceZone);
  const deviceUsable = device !== null && timeZones.includes(device) && isValidTimeZone(device);
  const timezone = values.timezone || (deviceUsable ? device : "");
  const mustChoose = device !== null && !deviceUsable && !values.timezone;
  const showPickers = changing || mustChoose;
  const all: OnboardingValues = { ...values, timezone };
  const events = pickedEvents(picks);

  // A refused create sends the person back to the screen that holds the problem.
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    if (state.status === "error") {
      const target = firstStepWithError(state.fieldErrors);
      if (target) {
        setStep(target);
        setErrors(restrictToStep(target, state.fieldErrors));
        if (target === "finish") setChanging(true);
      } else if (state.eventsError) {
        setStep("events");
        setEventsError(state.eventsError);
        setFocusKey((n) => n + 1);
      }
    }
  }

  // The screen that holds a refused answer is on screen once this commits; put focus on the answer.
  useEffect(() => {
    if (state.status !== "error" || !firstStepWithError(state.fieldErrors)) return;
    const frame = requestAnimationFrame(() =>
      document.querySelector<HTMLElement>("form [aria-invalid='true']")?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [state]);

  const set = (field: keyof OnboardingValues) => (value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => {
      if (prev[field] === undefined) return prev;
      const rest = { ...prev };
      delete rest[field];
      return rest;
    });
  };

  function go(next: OnboardingStep) {
    setStep(next);
    setErrors({});
    setEventsError(undefined);
    setFocusKey((n) => n + 1);
  }

  function forward() {
    if (step === "events") {
      const checked = checkEventBatch(events);
      if (!checked.ok) {
        setEventsError(checked.error);
        return;
      }
    }
    const found = stepErrors(step, all);
    if (Object.keys(found).length > 0) {
      setErrors(found);
      // The invalid field is in the DOM once this render lands.
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>("form [aria-invalid='true']")?.focus(),
      );
      return;
    }
    const at = ONBOARDING_STEPS.indexOf(step);
    const next = ONBOARDING_STEPS[at + 1];
    if (next) go(next);
  }

  /** "Not sure yet": the screen's answers stay unknown, and the next question comes up. */
  function skip(...fields: (keyof OnboardingValues)[]) {
    setValues((prev) => ({ ...prev, ...Object.fromEntries(fields.map((f) => [f, ""])) }));
    const next = ONBOARDING_STEPS[ONBOARDING_STEPS.indexOf(step) + 1];
    if (next) go(next);
  }

  /** "Not sure yet" on the events screen: none is created; typed names stay as chips, turned off. */
  function skipEvents() {
    setPicks((prev) => prev.map((p) => ({ ...p, on: false })));
    skip();
  }

  function back() {
    const previous = ONBOARDING_STEPS[ONBOARDING_STEPS.indexOf(step) - 1];
    if (previous) go(previous);
  }

  // Enter moves on, like Continue, until the last screen, where it is left to the Create button.
  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Enter" || step === "finish") return;
    if (!(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    forward();
  }

  const failure =
    state.status === "error" && !firstStepWithError(state.fieldErrors) && !state.eventsError;
  const chosenStage = readPlanningStage(stage);

  return (
    <form action={formAction} noValidate onKeyDown={onKeyDown} className="space-y-6">
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      {(
        [
          "partnerOneName",
          "partnerTwoName",
          "date",
          "location",
          "targetGuestCount",
          "targetBudget",
          "baseCurrency",
        ] as const
      ).map((field) => (
        <input key={field} type="hidden" name={field} value={values[field] ?? ""} />
      ))}
      <input type="hidden" name="timezone" value={timezone} />
      <input type="hidden" name="events" value={JSON.stringify(events)} />
      <input type="hidden" name="stage" value={stage} />

      <fieldset disabled={pending} className="m-0 min-w-0 space-y-6 border-0 p-0">
        {step === "names" && (
          <Screen>
            <StepHeading
              title="Your names"
              prompt="Just yours is enough to start."
              focusKey={focusKey}
            />
            <TextField
              label="Your name"
              maxLength={80}
              autoComplete="off"
              value={values.partnerOneName ?? ""}
              onChange={(e) => set("partnerOneName")(e.target.value)}
              error={errors.partnerOneName}
            />
            <TextField
              label="Your partner's name"
              maxLength={80}
              autoComplete="off"
              value={values.partnerTwoName ?? ""}
              onChange={(e) => set("partnerTwoName")(e.target.value)}
              error={errors.partnerTwoName}
            />
            <Buttons onContinue={forward} />
            {firstScreenNote}
          </Screen>
        )}

        {step === "date" && (
          <Screen>
            <StepHeading
              title="The date"
              prompt="Have a date in mind? It's okay if you're still deciding."
              focusKey={focusKey}
            />
            <TextField
              label="Wedding date"
              type="date"
              value={values.date ?? ""}
              onChange={(e) => set("date")(e.target.value)}
              error={errors.date}
            />
            <Buttons onContinue={forward} onBack={back} onSkip={() => skip("date")} />
          </Screen>
        )}

        {step === "place" && (
          <Screen>
            <StepHeading
              title="The place"
              prompt="Where will it be? A city or region is plenty."
              focusKey={focusKey}
            />
            <TextField
              label="Location"
              maxLength={200}
              autoComplete="off"
              value={values.location ?? ""}
              onChange={(e) => set("location")(e.target.value)}
              error={errors.location}
            />
            <Buttons onContinue={forward} onBack={back} onSkip={() => skip("location")} />
          </Screen>
        )}

        {step === "plans" && (
          <Screen>
            <StepHeading
              title="Guests and budget"
              prompt="Rough numbers are fine. Set them now, or come back when you're ready."
              focusKey={focusKey}
            />
            <TextField
              label="Guest count target"
              inputMode="numeric"
              autoComplete="off"
              value={values.targetGuestCount ?? ""}
              onChange={(e) => set("targetGuestCount")(e.target.value)}
              error={errors.targetGuestCount}
            />
            <TextField
              label="Budget target"
              inputMode="decimal"
              autoComplete="off"
              value={values.targetBudget ?? ""}
              onChange={(e) => set("targetBudget")(e.target.value)}
              error={errors.targetBudget}
            />
            <Buttons
              onContinue={forward}
              onBack={back}
              onSkip={() => skip("targetGuestCount", "targetBudget")}
            />
          </Screen>
        )}

        {step === "events" && (
          <Screen>
            <StepHeading
              title="What are you hosting?"
              prompt="Choose each event you're planning, or add your own. Dates can wait."
              focusKey={focusKey}
            />
            <EventPicker
              picks={picks}
              onChange={(next) => {
                setPicks(next);
                setEventsError(undefined);
              }}
              error={eventsError}
            />
            <Buttons onContinue={forward} onBack={back} onSkip={skipEvents} />
          </Screen>
        )}

        {step === "stage" && (
          <Screen>
            <StepHeading
              title="Where are you in planning?"
              prompt="We'll start you in the right place. Everything else stays open."
              focusKey={focusKey}
            />
            <fieldset className="mx-0 min-w-0 space-y-2 border-0 p-0">
              <legend className="sr-only">Where are you in planning?</legend>
              {PLANNING_STAGES.map((option) => (
                <label
                  key={option}
                  className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control border border-border-control bg-surface p-3 has-checked:border-action-primary has-checked:bg-selected-subtle has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus"
                >
                  <input
                    type="radio"
                    // Grouped for the arrow keys; the answer is sent by the hidden "stage" field.
                    name="stage-choice"
                    value={option}
                    checked={stage === option}
                    onChange={() => setStage(option)}
                    className="mt-0.5 size-5 shrink-0 accent-action-secondary"
                  />
                  <span className="min-w-0">
                    <span className="block text-body-md font-semibold">
                      {PLANNING_STAGE_LABELS[option].label}
                    </span>
                    <span className="block text-body-sm text-ink-muted">
                      {PLANNING_STAGE_LABELS[option].detail}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            <Buttons onContinue={forward} onBack={back} />
          </Screen>
        )}

        {step === "finish" && (
          <Screen>
            <StepHeading
              title="Ready to start"
              prompt="You can add or change anything later in Settings."
              focusKey={focusKey}
            />
            {events.length > 0 && (
              <p className="text-body-lg wrap-anywhere" data-testid="events-summary">
                Your events: {events.map((e) => e.name).join(", ")}
              </p>
            )}
            {timezone && (
              <p
                className="flex flex-wrap items-center gap-x-2 text-body-lg"
                data-testid="zone-summary"
              >
                <span>
                  {describeTimeZone(timezone)} · {describeCurrency(values.baseCurrency ?? "USD")}
                </span>
                {!showPickers && (
                  <Button
                    variant="quiet"
                    size="sm"
                    className="-ml-2"
                    aria-label="Change time zone or currency"
                    onClick={() => setChanging(true)}
                  >
                    Change
                  </Button>
                )}
              </p>
            )}
            {mustChoose && (
              <p className="text-body-md text-ink-muted">
                We couldn&apos;t tell your time zone from this device. Search for the one where the
                wedding will be.
              </p>
            )}
            {showPickers && (
              <div className="space-y-4" data-testid="zone-pickers">
                <SearchSelect
                  label="Time zone"
                  required
                  placeholder="Choose a time zone…"
                  searchPlaceholder="Search, such as Pacific or Paris"
                  hint="Where the wedding takes place. Dates and times follow it."
                  options={timeZones.map((zone) => ({
                    value: zone,
                    label: zone.replaceAll("_", " "),
                    keywords: describeTimeZone(zone),
                  }))}
                  value={timezone}
                  onChange={set("timezone")}
                  error={errors.timezone}
                />
                <SelectField
                  label="Currency"
                  hint="Budgets, quotes and payments are kept in this currency."
                  value={values.baseCurrency ?? "USD"}
                  onChange={(e) => set("baseCurrency")(e.target.value)}
                  error={errors.baseCurrency}
                >
                  {SUPPORTED_CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {code} · {describeCurrency(code)}
                    </option>
                  ))}
                </SelectField>
                {changing && !mustChoose && (
                  <Button
                    variant="quiet"
                    size="sm"
                    className="-ml-2"
                    onClick={() => setChanging(false)}
                  >
                    Done
                  </Button>
                )}
              </div>
            )}
            <p className="text-body-md text-ink-muted" data-testid="start-line">
              {planningStartLine(chosenStage)}
            </p>
            <div aria-live="polite" className="min-h-6">
              {failure && state.status === "error" && (
                <p role="alert" className="text-body-md text-danger">
                  {state.message}
                </p>
              )}
            </div>
            <div className="space-y-1">
              <Button
                type="submit"
                disabled={pending}
                className="w-full"
                onClick={(event) => {
                  const found = stepErrors("finish", all);
                  if (Object.keys(found).length === 0) return;
                  event.preventDefault();
                  setErrors(found);
                  setChanging(true);
                }}
              >
                {pending ? "Creating…" : "Create workspace"}
              </Button>
              <Button variant="quiet" size="sm" className="-ml-2" onClick={back}>
                Back
              </Button>
            </div>
          </Screen>
        )}
      </fieldset>
    </form>
  );
}

function Screen({ children }: { children: ReactNode }) {
  return <div className="space-y-4">{children}</div>;
}

/** Continue, then (where a question can wait) Not sure yet, then Back. */
function Buttons({
  onContinue,
  onSkip,
  onBack,
}: {
  onContinue: () => void;
  onSkip?: () => void;
  onBack?: () => void;
}) {
  return (
    <div className="space-y-2 pt-2">
      <Button className="w-full" onClick={onContinue}>
        Continue
      </Button>
      {onSkip && (
        <Button variant="outline" className="w-full" onClick={onSkip}>
          Not sure yet
        </Button>
      )}
      {onBack && (
        <div>
          <Button variant="quiet" size="sm" className="-ml-2" onClick={onBack}>
            Back
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * When the request or its response is lost, keep the form and everything typed instead of failing
 * the page. The page's idempotency key stays the same, so trying again returns the wedding the lost
 * request may already have created rather than making a second one. Redirects and other Next.js
 * control flow pass through.
 */
function keepFormOnLostResponse(action: Action): Action {
  return async (state, form) => {
    try {
      return await action(state, form);
    } catch (error) {
      unstable_rethrow(error);
      return {
        status: "error",
        message:
          "We couldn't reach the server, so we can't tell whether your workspace was created. Your details are still here. Try again: it won't create a second one.",
        fieldErrors: {},
        values: {},
      };
    }
  };
}
