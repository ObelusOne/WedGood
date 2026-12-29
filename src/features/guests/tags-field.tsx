"use client";

import { CircleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { SearchSelect } from "@/components/ui/search-select";
import { addTag, removeTag } from "@/domain/guests/tags";

/**
 * A guest's tags in Edit guest (ADR-077 amendment): the tags as chips, each with a remove button,
 * and "Add a tag", a search over the tags the wedding already uses that also takes a new one. The
 * tags are sent as one comma-separated field, `name`, as the text field before it, so the save is
 * unchanged; `addTag` keeps the guest list's limits. Each change announces itself as a form input,
 * so the tray knows there is something to save and the section's summary follows.
 */
export function TagsField({
  name,
  initial,
  suggestions,
  error,
}: {
  name: string;
  initial: readonly string[];
  /** Tags used across the wedding, offered first. */
  suggestions: readonly string[];
  error?: string | undefined;
}) {
  const id = useId();
  const [tags, setTags] = useState<string[]>([...initial]);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const hidden = useRef<HTMLInputElement>(null);
  const changed = useRef(false);
  const chips = useRef<HTMLUListElement>(null);

  // Tell the form (and the tray's unsaved-changes check) once the field holds the new tags.
  useEffect(() => {
    if (!changed.current) return;
    changed.current = false;
    hidden.current?.dispatchEvent(new Event("input", { bubbles: true }));
  }, [tags]);

  function add(input: string) {
    const next = addTag(tags, input);
    if (!next.ok) {
      setProblem(next.error);
      return;
    }
    setProblem(null);
    if (next.tags.length === tags.length) {
      setSaid(`Already tagged ${input.trim()}.`);
      return;
    }
    changed.current = true;
    setTags(next.tags);
    setSaid(`Added the tag ${next.tags.at(-1)}.`);
  }

  function remove(tag: string, index: number) {
    changed.current = true;
    const next = removeTag(tags, tag);
    setTags(next);
    setProblem(null);
    setSaid(`Removed the tag ${tag}.`);
    // Focus moves to the chip that takes its place, or to Add a tag when none is left.
    window.requestAnimationFrame(() => {
      const buttons = chips.current?.querySelectorAll<HTMLButtonElement>("button");
      const target = buttons?.[Math.min(index, (buttons?.length ?? 1) - 1)];
      if (target) target.focus();
      else document.getElementById(`${id}-add`)?.querySelector("button")?.focus();
    });
  }

  const shown = problem ?? error;
  const options = suggestions
    .filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase()))
    .map((s) => ({ value: s, label: s }));
  return (
    <div className="space-y-3">
      <input ref={hidden} type="hidden" name={name} value={tags.join(", ")} />
      {tags.length === 0 ? (
        <p className="text-body-sm text-ink-muted">No tags yet.</p>
      ) : (
        <ul ref={chips} className="flex flex-wrap gap-2" aria-label="Tags">
          {tags.map((tag, i) => (
            <li
              key={tag}
              className="inline-flex min-h-11 items-center gap-1 rounded-full border border-border-hairline bg-surface-sunken py-1 pr-1 pl-3 text-body-sm"
            >
              <span className="wrap-anywhere">{tag}</span>
              <button
                type="button"
                onClick={() => remove(tag, i)}
                aria-label={`Remove tag ${tag}`}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-selected-subtle hover:text-ink"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div id={`${id}-add`} data-tags-add="">
        <SearchSelect
          label="Add a tag"
          options={options}
          value=""
          onChange={add}
          onCreate={add}
          createLabel={(q) => `Add new tag “${q}”`}
          placeholder="Choose or type a tag"
          searchPlaceholder="Search or type a new tag…"
          hint="Up to 10 tags of 30 characters, such as Family or College friends."
        />
      </div>
      {shown && (
        <p role="alert" className="flex items-start gap-1.5 text-body-sm text-danger">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {shown}
        </p>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </div>
  );
}
