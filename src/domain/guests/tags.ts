/**
 * A guest's tags as the Edit guest tag picker changes them. The limits are the guest list's own
 * (`GUEST_LIMITS`, checked again by `validateGuest` and the database): up to 10 tags of 30
 * characters, no list separators, no repeat ignoring case. Pure.
 */
import { GUEST_LIMITS, cleanLine } from "./import";

export type TagChange = { ok: true; tags: string[] } | { ok: false; error: string };

/** Adds one tag. A tag already there (ignoring case) changes nothing. */
export function addTag(tags: readonly string[], input: string): TagChange {
  const tag = cleanLine(input);
  if (tag === "") return { ok: false, error: "Type a tag first." };
  if (/[;,|]/.test(tag)) return { ok: false, error: "Use one tag at a time, without commas." };
  if (tag.length > GUEST_LIMITS.tag) {
    return { ok: false, error: `Use ${GUEST_LIMITS.tag} characters or fewer.` };
  }
  if (tags.some((t) => t.toLowerCase() === tag.toLowerCase())) return { ok: true, tags: [...tags] };
  if (tags.length >= GUEST_LIMITS.tags) {
    return { ok: false, error: `A guest can have up to ${GUEST_LIMITS.tags} tags.` };
  }
  return { ok: true, tags: [...tags, tag] };
}

/** Removes one tag, ignoring case. */
export function removeTag(tags: readonly string[], tag: string): string[] {
  return tags.filter((t) => t.toLowerCase() !== tag.toLowerCase());
}
