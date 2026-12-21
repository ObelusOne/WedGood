import type { ComponentProps } from "react";
import { plainNote } from "@/domain/notes/rich-notes";
import { TextAreaField } from "./text-area-field";

type NoteFieldProps = Omit<ComponentProps<typeof TextAreaField>, "defaultValue" | "value"> & {
  /** The saved note. One written with formatting is shown as its plain text. */
  defaultValue?: string | undefined;
};

/**
 * A short note as plain text (D10): dietary needs, cost notes, guest and household notes, and
 * seating, shuttle and lodging notes. A note saved earlier with bold, italics or lists opens as
 * its text, line breaks kept, and is saved as plain text when the form is saved, so nothing is lost
 * but the formatting. Long notes (vendors, tasks, quotes, comments) stay `RichNoteField`.
 */
export function NoteField({ defaultValue = "", ...props }: NoteFieldProps) {
  return <TextAreaField defaultValue={plainNote(defaultValue)} {...props} />;
}
