"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { SearchSelect, type SearchOption } from "@/components/ui/search-select";
import { TextField } from "@/components/ui/text-field";
import { TextAreaField } from "@/components/ui/text-area-field";
import { NoteField } from "@/components/ui/note-field";
import {
  loadHouseholdForEdit,
  saveHousehold,
  type HouseholdEditData,
} from "@/server/guests/actions";

const BLOCKED = "household-editor-blocked";

/**
 * Keep guest saves from discarding an open household edit: the guest is not saved, focus moves to
 * the household's own Save, and the picker says why.
 */
export function guardHouseholdEditor(event: FormEvent<HTMLFormElement>) {
  const editor = event.currentTarget.querySelector<HTMLElement>("[data-household-editor]");
  if (editor) {
    event.preventDefault();
    event.stopPropagation();
    editor.dispatchEvent(new Event(BLOCKED));
    editor.querySelector<HTMLButtonElement>("[data-household-save]:not([disabled])")?.focus();
  }
}

export function HouseholdPicker({
  workspaceId,
  householdNames,
  defaultValue = "",
  error,
  hint,
  onSelectionChange,
}: {
  workspaceId: string;
  householdNames: readonly string[];
  defaultValue?: string;
  error?: string | undefined;
  hint: string;
  /** The chosen household name (trimmed) and whether it already exists, whenever either changes. */
  onSelectionChange?: (name: string, exists: boolean) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const [selection, setSelection] = useState(defaultValue);
  const [names, setNames] = useState<readonly string[]>(householdNames);
  // New names chosen with "Add new household", not saved yet: listed, but not "existing".
  const [drafts, setDrafts] = useState<readonly string[]>(() =>
    defaultValue && !householdNames.some((n) => n.toLowerCase() === defaultValue.toLowerCase())
      ? [defaultValue]
      : [],
  );
  const [editor, setEditor] = useState<{
    household: HouseholdEditData | null;
    name: string;
    address: string;
    notes: string;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const normalized = selection.replace(/\s+/g, " ").trim();
  useEffect(() => {
    if (restoreFocus.current && !editor && !pending) {
      trigger.current?.focus();
      restoreFocus.current = false;
    }
  }, [editor, pending]);
  const existing = names.some((name) => name.toLowerCase() === normalized.toLowerCase());
  const options: SearchOption[] = [
    { value: "", label: "No household" },
    ...[...names].sort((a, b) => a.localeCompare(b)).map((name) => ({ value: name, label: name })),
    ...drafts
      .filter((d) => !names.some((n) => n.toLowerCase() === d.toLowerCase()))
      .map((name) => ({ value: name, label: name, detail: "New" })),
  ];
  const reportRef = useRef(onSelectionChange);
  useEffect(() => {
    reportRef.current = onSelectionChange;
  });
  useEffect(() => {
    reportRef.current?.(normalized, existing);
  }, [normalized, existing]);
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const explain = () =>
      setMessage("Save or cancel the household information first. The guest hasn't been saved.");
    node.addEventListener(BLOCKED, explain);
    return () => node.removeEventListener(BLOCKED, explain);
  }, []);

  async function open() {
    setPending(true);
    setMessage("");
    setErrors({});
    try {
      const result = await loadHouseholdForEdit(workspaceId, normalized);
      if (result.status === "error") setMessage(result.message);
      else {
        const h = result.household;
        setEditor({
          household: h,
          name: h?.name ?? normalized,
          address: h?.address ?? "",
          notes: h?.notes ?? "",
        });
      }
    } catch {
      setMessage("Could not load this household. Try again.");
    }
    setPending(false);
  }

  async function save() {
    if (!editor || pending) return;
    setPending(true);
    setMessage("");
    setErrors({});
    const form = new FormData();
    form.set("workspaceId", workspaceId);
    if (editor.household) {
      form.set("householdId", editor.household.id);
      form.set("version", String(editor.household.version));
    }
    form.set("name", editor.name);
    form.set("address", editor.address);
    form.set("notes", editor.notes);
    try {
      const result = await saveHousehold({ status: "idle" }, form);
      if (result.status === "error") {
        setErrors(result.fieldErrors);
        setMessage(result.message);
      } else if (result.status === "ok") {
        const name = editor.name.replace(/\s+/g, " ").trim();
        setNames((current) => [...current.filter((n) => n !== editor.household?.name), name]);
        setDrafts((current) => current.filter((n) => n.toLowerCase() !== name.toLowerCase()));
        setSelection(name);
        setEditor(null);
        setMessage("Household saved.");
        restoreFocus.current = true;
      }
    } catch {
      setMessage(
        "Could not confirm the household was saved. Reload household information before retrying.",
      );
    }
    setPending(false);
  }

  return (
    <div
      ref={root}
      className="space-y-2"
      data-household-editor={editor || pending ? "" : undefined}
    >
      {/* Always in view (ADR-071): search the households, or add a new one from the same list. */}
      <SearchSelect
        label="Household (optional)"
        name="household"
        options={options}
        value={selection}
        onChange={(value) => {
          setSelection(value);
          setEditor(null);
          setMessage("");
        }}
        onCreate={(query) => {
          const name = query.replace(/\s+/g, " ").trim().slice(0, 120);
          if (!name) return;
          const known = [...names, ...drafts].find((n) => n.toLowerCase() === name.toLowerCase());
          if (!known) setDrafts((current) => [...current, name]);
          setSelection(known ?? name);
          setEditor(null);
          setMessage(known ? "" : `${name} is new. It is created when you save.`);
        }}
        createLabel={(q) => `Add new household “${q}”`}
        placeholder="No household"
        searchPlaceholder="Search or type a new name…"
        disabled={pending || Boolean(editor)}
        hint={hint}
        error={error}
      />
      {normalized && (
        <button
          ref={trigger}
          type="button"
          className="inline-flex min-h-11 items-center text-body-sm font-semibold text-action-emphasis underline underline-offset-4 disabled:opacity-55"
          onClick={open}
          disabled={pending || Boolean(editor)}
          aria-expanded={Boolean(editor)}
          aria-controls={`${id}-editor`}
        >
          {pending && !editor
            ? "Loading household…"
            : existing
              ? "Edit household"
              : "Add household information"}
        </button>
      )}
      {editor && (
        <fieldset
          id={`${id}-editor`}
          disabled={pending}
          className="min-w-0 space-y-4 rounded-card border border-border-hairline p-4"
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
              event.preventDefault();
              void save();
            }
          }}
        >
          <legend className="px-2 text-label-lg font-semibold">Household information</legend>
          <p className="text-body-sm text-ink-muted">
            Changes apply to everyone in this household. Save household information separately
            before saving guests.
          </p>
          <TextField
            label="Household name"
            autoFocus
            value={editor.name}
            onChange={(e) => setEditor({ ...editor, name: e.target.value })}
            required
            maxLength={120}
            error={errors.name}
          />
          <TextAreaField
            label="Mailing address"
            value={editor.address}
            onChange={(e) => setEditor({ ...editor, address: e.target.value })}
            maxLength={300}
            rows={2}
            hint="Private. Used for invitations by post."
            error={errors.address}
          />
          <NoteField
            label="Household notes"
            defaultValue={editor.notes}
            onChange={(e) => {
              const notes = e.currentTarget.value;
              setEditor((current) => (current ? { ...current, notes } : null));
            }}
            maxLength={500}
            error={errors.notes}
          />
          <div className="flex flex-wrap gap-2">
            <Button onClick={save} disabled={pending} data-household-save="">
              {pending ? "Saving household…" : "Save household"}
            </Button>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => {
                setEditor(null);
                setErrors({});
                setMessage("");
                restoreFocus.current = true;
              }}
            >
              Cancel
            </Button>
          </div>
        </fieldset>
      )}
      <p
        role={Object.keys(errors).length ? "alert" : "status"}
        className="text-body-sm text-ink-muted"
      >
        {message}
      </p>
    </div>
  );
}
