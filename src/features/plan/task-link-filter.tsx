import { SelectFilter } from "@/components/ui/select-filter";
import { LINK_GROUPS, type LinkOption } from "@/domain/tasks/links";

/**
 * "Related to" filter for the checklist: applies as soon as a choice is made. Other query values
 * (the chosen view and sort) are kept, since they apply to any subset.
 */
export function TaskLinkFilter({
  path,
  query,
  options,
  value,
}: {
  path: string;
  query: Record<string, string | string[] | undefined>;
  /** Records that have to-dos, with the count in the label. */
  options: readonly LinkOption[];
  value: string;
}) {
  return (
    <SelectFilter path={path} query={query} name="about" label="Related to" value={value}>
      <option value="">All tasks</option>
      {value !== "" && !options.some((o) => o.value === value) && (
        <option value={value}>Current filter</option>
      )}
      {LINK_GROUPS.map((group) => {
        const inGroup = options.filter((o) => o.group === group);
        return inGroup.length === 0 ? null : (
          <optgroup key={group} label={group}>
            {inGroup.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </optgroup>
        );
      })}
    </SelectFilter>
  );
}
