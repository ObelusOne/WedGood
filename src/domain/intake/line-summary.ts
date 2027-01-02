import { NEEDS } from "@/domain/inclusions/needs";
import { formatMinorDisplay } from "@/domain/money/money";
import { parseMajorToMinor } from "@/domain/wedding/settings";
import type { RawQuoteLine } from "./review";

/**
 * A cost on the review screen as one short line (To check, ADR-082): what it is for, its figure as
 * the file gives it, and the details set on it. A closed cost shows this in place of its fields, so
 * a reading is checked by reading, and edited only where it's wrong. A blank amount is said as not
 * given, never as zero.
 */
export type LineSummary = {
  /** What it is for, or "Cost 2" before that is known. */
  title: string;
  /** "$145 per guest, minimum 120 guests", "22% of Dinner", "Included in Dinner", … */
  figure: string;
  /** Only what differs from a plain required cost: "Optional add-on", "Percentages apply", "Covers food". */
  tags: string[];
  /** Nothing entered yet: a new cost, which opens for typing. */
  blank: boolean;
};

const text = (v: string | undefined) => (v ?? "").trim();

/** An amount as typed, formatted when it reads as money; as typed when it doesn't (the check says why). */
function money(raw: string, currency: string): string | null {
  if (raw === "") return null;
  const minor = parseMajorToMinor(raw, currency);
  return typeof minor === "number" ? formatMinorDisplay(minor, currency) : raw;
}

const count = (raw: string) => {
  const n = Number(raw.replace(/,/g, ""));
  return Number.isFinite(n) && raw !== "" ? n.toLocaleString("en-US") : raw;
};

const isPriced = (l: RawQuoteLine) => {
  const mode = l.costMode || "fixed";
  return mode === "fixed" || mode === "per_guest" || mode === "quantity";
};

const names = (list: string[]) =>
  list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;

/**
 * `lines` are all the costs of the same quote, `line` the one at `index`: a percentage names the
 * costs it is charged on (the required ones marked for percentages, wherever they are, as the
 * comparison counts them), and an included cost the one above it that covers it.
 */
export function lineSummary(
  line: RawQuoteLine,
  index: number,
  lines: readonly RawQuoteLine[],
  currency: string,
): LineSummary {
  const mode = line.costMode || "fixed";
  const description = text(line.description);
  const amount = money(text(line.amount), currency);
  const quantity = text(line.quantity);
  const minQty = text(line.minQty);
  const rate = text(line.ratePercent);
  const priced = isPriced(line);

  let figure: string;
  switch (mode) {
    case "per_guest":
      figure = [
        amount ? `${amount} per guest` : "Per guest, amount not given",
        minQty ? `minimum ${count(minQty)} guests` : null,
      ]
        .filter(Boolean)
        .join(", ");
      break;
    case "quantity":
      figure = amount
        ? quantity
          ? `${amount} × ${count(quantity)}`
          : `${amount} each`
        : "Price × quantity, amount not given";
      break;
    case "percent": {
      const bases = lines
        .map((l, i) => ({ l, i }))
        .filter(({ l }) => isPriced(l) && l.percentBase === "yes" && l.requirement !== "optional")
        .map(({ l, i }) => text(l.description) || `Cost ${i + 1}`);
      const percent = rate ? `${rate.replace(/%$/, "")}%` : "Percentage not given";
      figure =
        bases.length > 0
          ? `${percent} of ${names(bases)}`
          : `${percent}, with no cost marked for percentages to apply to`;
      break;
    }
    case "included": {
      const parent = lines.slice(0, index)[Number.parseInt(line.includedIn ?? "", 10)];
      const name = parent ? text(parent.description) : "";
      figure = name ? `Included in ${name}` : "Included in another cost";
      break;
    }
    default:
      figure = amount ?? "Amount not given";
  }

  const need = NEEDS.find((n) => n.key === line.need)?.label;
  const tags = [
    line.requirement === "optional" ? "Optional add-on" : null,
    priced && line.percentBase === "yes" ? "Percentages apply" : null,
    need ? `Covers ${need.toLocaleLowerCase("en-US")}` : null,
  ].filter((t): t is string => t !== null);

  return {
    title: description || `Cost ${index + 1}`,
    figure,
    tags,
    blank: description === "" && !amount && quantity === "" && minQty === "" && rate === "",
  };
}
