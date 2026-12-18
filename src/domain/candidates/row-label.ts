/**
 * Names for a list's row controls (favorite, select) when two saved records share a name (RD-04B).
 * "Select Rose Hall" twice can't be told apart by a screen reader or a voice command, so a
 * repeated name gains what the row already shows beside it: "Rose Hall (Napa)". When that detail
 * is missing or repeated too, the position among the same names is used: "Rose Hall (2 of 3)".
 * Names that are unique keep the plain name. Pure, so the rules are tested directly.
 */
export function rowLabels(
  rows: readonly { id: string; name: string; detail: string | null }[],
): Map<string, string> {
  const key = (name: string) => name.trim().toLocaleLowerCase("en-US");
  const byName = new Map<string, { id: string; name: string; detail: string | null }[]>();
  for (const row of rows) byName.set(key(row.name), [...(byName.get(key(row.name)) ?? []), row]);

  const labels = new Map<string, string>();
  for (const same of byName.values()) {
    if (same.length === 1) {
      labels.set(same[0]!.id, same[0]!.name);
      continue;
    }
    const details = same.map((r) => r.detail?.trim() || null);
    same.forEach((row, i) => {
      const detail = details[i];
      const unique = detail !== null && details.filter((d) => d === detail).length === 1;
      labels.set(row.id, `${row.name} (${unique ? detail : `${i + 1} of ${same.length}`})`);
    });
  }
  return labels;
}
