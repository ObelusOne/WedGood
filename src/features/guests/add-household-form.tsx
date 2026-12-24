"use client";

import { Plus } from "lucide-react";
import { startTransition, useState } from "react";
import { Button } from "@/components/ui/button";
import { NoteField } from "@/components/ui/note-field";
import { SegmentedField } from "@/components/ui/segmented-field";
import { TextAreaField } from "@/components/ui/text-area-field";
import { TextField } from "@/components/ui/text-field";
import { useTrayActionState } from "@/components/ui/tray";
import { addHousehold, type GuestBulkState } from "@/server/guests/bulk";

const idle: GuestBulkState = { status: "idle" };
const MAX_PEOPLE = 20;

/**
 * "Add a household" from the guest list's Add new menu (ADR-071): the household's name, mailing
 * address and notes, and its people (a name and adult or child each). Everything saves together
 * or not at all; contact details and private notes are added per guest afterwards.
 */
export function AddHouseholdForm({ workspaceId }: { workspaceId: string }) {
  const [state, formAction, pending] = useTrayActionState(addHousehold, idle);
  const [rows, setRows] = useState(() => [crypto.randomUUID()]);
  // One key per tray: a retry after a lost response never creates the household twice.
  const [key] = useState(() => crypto.randomUUID());
  const errors = state.status === "error" ? (state.fieldErrors ?? {}) : {};

  return (
    <form
      // onSubmit, not action: an action resets the fields, which would lose them on an error.
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        form.set(
          "people",
          JSON.stringify(
            rows.map((r) => ({
              fullName: String(form.get(`${r}.fullName`) ?? ""),
              ageGroup: String(form.get(`${r}.ageGroup`) ?? ""),
            })),
          ),
        );
        startTransition(() => formAction(form));
      }}
      className="space-y-5"
      noValidate
    >
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="idempotencyKey" value={key} />
      <TextField
        label="Household name"
        name="name"
        required
        maxLength={120}
        autoComplete="off"
        hint="For example, The Parkers."
        error={errors.name}
      />
      <fieldset className="min-w-0 space-y-4">
        <legend className="text-label-lg font-semibold text-ink">People in this household</legend>
        {rows.map((r, i) => (
          <div
            key={r}
            className="space-y-3 rounded-card border border-border-hairline bg-surface-sunken p-4"
            data-testid="household-person"
          >
            <TextField
              label={`Person ${i + 1} name`}
              name={`${r}.fullName`}
              required
              maxLength={120}
              autoComplete="off"
              error={errors[`people.${i}`]}
            />
            <SegmentedField
              label={`Person ${i + 1}: adult or child`}
              name={`${r}.ageGroup`}
              defaultValue=""
              options={[
                { value: "", label: "Not set" },
                { value: "adult", label: "Adult" },
                { value: "child", label: "Child" },
              ]}
            />
            {rows.length > 1 && (
              <Button
                variant="quiet"
                size="sm"
                disabled={pending}
                onClick={() => setRows((current) => current.filter((x) => x !== r))}
                aria-label={`Remove person ${i + 1}`}
              >
                Remove
              </Button>
            )}
          </div>
        ))}
        {rows.length < MAX_PEOPLE && (
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => setRows((current) => [...current, crypto.randomUUID()])}
          >
            <Plus aria-hidden="true" className="size-5" /> Add another person
          </Button>
        )}
      </fieldset>
      <TextAreaField
        label="Mailing address (optional)"
        name="address"
        maxLength={300}
        rows={2}
        hint="Private. Used for invitations by post."
        error={errors.address}
      />
      <NoteField
        label="Household notes (optional)"
        name="notes"
        maxLength={500}
        error={errors.notes}
      />
      {state.status === "error" && (
        <p role="alert" className="rounded-control bg-danger-bg p-3 text-body-sm text-on-danger-bg">
          {state.message}
        </p>
      )}
      <div>
        <Button type="submit" disabled={pending}>
          {pending
            ? "Saving…"
            : rows.length === 1
              ? "Add household"
              : `Add household of ${rows.length}`}
        </Button>
      </div>
    </form>
  );
}
