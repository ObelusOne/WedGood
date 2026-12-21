"use client";

import { CircleAlert } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { TextAreaField } from "@/components/ui/text-area-field";
import { TextField } from "@/components/ui/text-field";
import { FORM_LIMITS, type AnswersDraft, type FormQuestion } from "@/domain/guests/rsvp-form";
import { formatDateOnly, isDateOnly } from "@/domain/dates/date-only";
import {
  ACCESS_CHIP,
  composeNeeds,
  DIETARY_CHIPS,
  foodRoom,
  hasNeeds,
  otherRoom,
  parseNeeds,
} from "@/domain/guests/rsvp-needs";
import {
  DETAILS_MAX,
  STAY_ELSEWHERE,
  STAY_NOT_STAYING,
  type DetailsDraft,
  type ReviewLine,
  type RsvpHotelFacts,
} from "@/domain/guests/rsvp-steps";
import { cn } from "@/lib/cn";

/** Shared pieces of the guest RSVP steppers (single-event UX-03 and party link UX-06). */

export const choiceCard =
  "flex min-h-12 cursor-pointer items-center gap-3 rounded-control border border-border-control bg-surface px-4 py-2 text-body-md text-ink has-[:checked]:border-action-primary has-[:checked]:bg-selected-subtle has-[:checked]:font-semibold";

export const choiceInput = "size-5 shrink-0 accent-action-secondary";

export const ATTENDANCE_ERROR_ID = "rsvp-attendance-error";

export function StepForm({
  onSubmit,
  children,
}: {
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
}) {
  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      {children}
    </form>
  );
}

/**
 * The step's actions (RF-03A): one full-width main button that says what comes next, with Back as a
 * quiet link above it. On a phone the pair stays at the bottom of the screen, clear of the safe
 * area; from 640px it sits in the page.
 */
export function StepButtons({
  label,
  onBack,
  pending = false,
}: {
  label: string;
  onBack?: (() => void) | undefined;
  pending?: boolean;
}) {
  return (
    <div className="sticky bottom-0 z-10 -mx-4 space-y-1 border-t border-border-hairline bg-canvas px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:static sm:mx-0 sm:border-t-0 sm:bg-transparent sm:px-0 sm:pt-0 sm:pb-0">
      {onBack && (
        <div>
          <Button variant="quiet" size="sm" className="-ml-2" disabled={pending} onClick={onBack}>
            Back
          </Button>
        </div>
      )}
      <Button type="submit" disabled={pending} className="w-full">
        {label}
      </Button>
    </div>
  );
}

export function ErrorMessage({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-body-md text-danger">
      {message}
    </p>
  );
}

/** One person in the dietary and access step. */
export type NeedsPerson = {
  key: string;
  name: string;
  isPlusOne?: boolean;
  /** Said something before; the text is never available here. */
  saved: boolean;
  value: DetailsDraft;
  /** A line under the name, such as the events they are attending. */
  context?: string;
};

const chipClass =
  "inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border-control bg-surface px-4 py-2 text-label-lg text-ink has-[:checked]:border-selected has-[:checked]:bg-selected has-[:checked]:font-semibold has-[:checked]:text-on-selected has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus";

/** Food chips, a wheelchair chip, and two plain notes for one person (RF-03B). */
function NeedsChips({
  person,
  onChange,
  invalid,
}: {
  person: NeedsPerson;
  onChange: (patch: DetailsDraft) => void;
  invalid: boolean;
}) {
  const needs = parseNeeds(person.value);
  // What is typed is kept as typed; reading it back from the draft would trim a trailing space.
  const [food, setFood] = useState(needs.food);
  const [other, setOther] = useState(needs.other);
  const write = (next: Partial<typeof needs>) =>
    onChange(composeNeeds({ ...needs, food, other, ...next }));
  const toggleDietary = (chip: (typeof DIETARY_CHIPS)[number]) => {
    const on = needs.dietary.includes(chip);
    write({
      dietary: DIETARY_CHIPS.filter((c) => (c === chip ? !on : needs.dietary.includes(c))),
    });
  };
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1 text-label-lg font-semibold">
        {person.name}
        {person.isPlusOne ? " (plus-one)" : ""}
      </legend>
      {person.context && <p className="text-body-sm text-ink-muted">{person.context}</p>}
      <div className="flex flex-wrap gap-2">
        {DIETARY_CHIPS.map((chip) => (
          <label key={chip} className={chipClass}>
            <input
              type="checkbox"
              className="sr-only"
              checked={needs.dietary.includes(chip)}
              onChange={() => toggleDietary(chip)}
            />
            {chip}
          </label>
        ))}
        <label className={chipClass}>
          <input
            type="checkbox"
            className="sr-only"
            checked={needs.wheelchair}
            onChange={() => write({ wheelchair: !needs.wheelchair })}
          />
          {ACCESS_CHIP}
        </label>
      </div>
      <TextAreaField
        label={`Food and allergy notes for ${person.name}`}
        hint="Any allergy or food need the chips don't cover."
        value={food}
        maxLength={foodRoom(needs, DETAILS_MAX)}
        error={invalid ? "Shorten this note before continuing." : undefined}
        onChange={(e) => {
          const text = e.currentTarget.value;
          setFood(text);
          onChange(composeNeeds({ ...needs, food: text, other }));
        }}
      />
      <TextAreaField
        label={`Other notes for ${person.name}`}
        hint="An access need, or anything else the couple should plan for."
        value={other}
        maxLength={otherRoom(needs, DETAILS_MAX)}
        error={invalid ? "Shorten this note before continuing." : undefined}
        onChange={(e) => {
          const text = e.currentTarget.value;
          setOther(text);
          onChange(composeNeeds({ ...needs, food, other: text }));
        }}
      />
    </fieldset>
  );
}

/**
 * The dietary and access step (RF-03B, UX-07): one question first, then chips for each person who
 * says yes. Typed text stays in the browser until Send. A person who already answered sees that it
 * is saved, never what they wrote: the link does not read answers back (decision Q2), so whoever
 * opens a shared link next cannot either.
 */
export function NeedsStep({
  people,
  onChange,
  invalid = false,
}: {
  people: readonly NeedsPerson[];
  onChange: (personKey: string, patch: DetailsDraft) => void;
  invalid?: boolean;
}) {
  // One radio group per instance: a party link can show this for several events on one page.
  const groupName = useId();
  const several = people.length > 1;
  const [yes, setYes] = useState(() => people.some((p) => hasNeeds(p.value)));
  const anySaved = people.some((p) => p.saved);
  const choose = (value: boolean) => {
    setYes(value);
    if (!value) for (const p of people) onChange(p.key, { dietary: "", accessibility: "" });
  };
  return (
    <div className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="mb-1 text-label-lg font-semibold">
          {several ? "Does anyone have dietary or access needs?" : "Any dietary or access needs?"}
        </legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              [false, "No"],
              [true, "Yes"],
            ] as const
          ).map(([value, label]) => (
            <label key={label} className={choiceCard}>
              <input
                type="radio"
                name={groupName}
                checked={yes === value}
                onChange={() => choose(value)}
                className={choiceInput}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {anySaved && (
        <p className="text-body-sm text-ink-muted">
          Notes for the couple are saved and aren&apos;t shown here. Choose Yes and add something to
          replace them.
        </p>
      )}
      {yes &&
        people.map((p) => (
          <NeedsChips
            key={p.key}
            person={p}
            invalid={invalid}
            onChange={(patch) => onChange(p.key, patch)}
          />
        ))}
    </div>
  );
}

/** Said once at the top of the details step, in plain words, before anything is asked. */
export function DetailsPrivacyNote() {
  return (
    <p className="text-body-md text-ink-muted">
      Optional. Only the couple can read this, not other guests. Once you send it, it isn&apos;t
      shown again on this page, even to you.
    </p>
  );
}

export function Summary({ lines }: { lines: ReviewLine[] }) {
  return (
    <ul className="divide-y divide-border-hairline rounded-card border border-border-hairline bg-surface">
      {lines.map((l) => (
        <li
          key={l.key}
          className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3"
        >
          <span className="font-semibold text-ink">{l.name}</span>
          <span
            className={cn(
              "text-body-md",
              l.answer === "No answer yet" ? "text-ink-muted" : "text-ink",
            )}
          >
            {l.answer}
            {l.meal ? ` · ${l.meal}` : ""}
          </span>
          {l.notes && <span className="w-full text-body-sm text-ink-muted">{l.notes}</span>}
          {l.answers && <span className="w-full text-body-sm text-ink-muted">{l.answers}</span>}
          {l.stay && <span className="w-full text-body-sm text-ink-muted">{l.stay}</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * The couple's own questions for one person (UX-11). Used by both guest steppers and by the
 * builder's preview, so the couple sees exactly what guests see. A stored answer is never shown
 * (a party link is shared by a household); the person is told it is saved and can replace it.
 * `invalidKey` marks the one question the last Next found unanswered.
 */
export function QuestionFields({
  questions,
  idPrefix,
  value,
  answered,
  invalidKey,
  invalidMessage,
  onChange,
}: {
  questions: readonly FormQuestion[];
  /** Unique per person (and event, on a party link): radio groups need distinct names. */
  idPrefix: string;
  value: AnswersDraft | undefined;
  answered: readonly string[];
  invalidKey?: string | null;
  invalidMessage?: string | null;
  onChange: (key: string, v: string) => void;
}) {
  return (
    <div className="space-y-5">
      {questions.map((q) => {
        const saved = answered.includes(q.key);
        const error =
          invalidKey === q.key ? (invalidMessage ?? "Answer this question.") : undefined;
        const savedNote = saved
          ? "Your answer is saved and isn't shown here. Answer again to replace it."
          : null;
        const hint = [q.help, savedNote].filter(Boolean).join(" ") || undefined;
        const target = `${idPrefix}:${q.key}`;
        if (q.type === "text") {
          return (
            <TextField
              key={q.key}
              label={q.label}
              hint={hint}
              error={error}
              required={q.required && !saved}
              value={value?.[q.key] ?? ""}
              maxLength={FORM_LIMITS.answer}
              data-question-target={target}
              onChange={(e) => onChange(q.key, e.currentTarget.value)}
            />
          );
        }
        const choices =
          q.type === "yes_no"
            ? [
                { key: "yes", label: "Yes" },
                { key: "no", label: "No" },
              ]
            : q.options;
        const hintId = hint ? `${target}-hint` : undefined;
        const errorId = error ? `${target}-error` : undefined;
        return (
          <fieldset
            key={q.key}
            className="space-y-2"
            aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
            aria-invalid={error ? true : undefined}
          >
            <legend className="mb-1 text-label-lg font-semibold text-ink">
              {q.label}
              {q.required && !saved && (
                <span className="font-normal text-ink-muted"> (required)</span>
              )}
            </legend>
            {hint && (
              <p id={hintId} className="text-body-sm text-ink-muted">
                {hint}
              </p>
            )}
            {error && (
              <p id={errorId} className="flex items-start gap-1.5 text-body-sm text-danger">
                <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                {error}
              </p>
            )}
            <div className={q.type === "yes_no" ? "grid gap-2 sm:grid-cols-2" : "grid gap-2"}>
              {choices.map((c, i) => (
                <label key={c.key} className={choiceCard}>
                  <input
                    type="radio"
                    name={`q-${target}`}
                    value={c.key}
                    checked={(value?.[q.key] ?? "") === c.key}
                    onChange={() => onChange(q.key, c.key)}
                    className={choiceInput}
                    {...(i === 0 && { "data-question-target": target })}
                  />
                  <span>{c.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

/**
 * "Where are you staying?" (UX-17 lodging): one optional answer for everyone attending in this
 * reply. Hotels are the ones the couple marked for guests; the guest can also say elsewhere, not
 * overnight, or leave it unanswered.
 */
export function StayFields({
  hotels,
  value,
  onChange,
}: {
  hotels: readonly RsvpHotelFacts[];
  value: string;
  onChange: (value: string) => void;
}) {
  const options: [string, string, string | null][] = [
    ...hotels.map((h): [string, string, string | null] => [
      `hotel:${h.id}`,
      h.name,
      h.bookBy && isDateOnly(h.bookBy)
        ? `Book by ${formatDateOnly(h.bookBy)} for the group rate`
        : null,
    ]),
    [STAY_ELSEWHERE, "Somewhere else", null],
    [STAY_NOT_STAYING, "Not staying overnight", null],
    ["", "Not sure yet", null],
  ];
  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-body-md text-ink-muted">
        Optional. This helps the couple plan rooms and transport. Booking is still up to you.
      </legend>
      <div className="grid gap-2">
        {options.map(([v, label, hint]) => (
          <label key={v || "unsure"} className={choiceCard}>
            <input
              type="radio"
              name="stay-choice"
              value={v}
              checked={value === v}
              onChange={() => onChange(v)}
              className={choiceInput}
            />
            <span>
              {label}
              {hint && (
                <span className="block text-body-sm font-normal text-ink-muted">{hint}</span>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
