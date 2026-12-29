import { ChevronDown } from "lucide-react";
import Link from "next/link";
import {
  isFitSection,
  sectionHref,
  type RecordSection,
  type RecordSectionGroup,
} from "@/domain/candidates/record-sections";
import { cn } from "@/lib/cn";

/**
 * Section navigation for a venue or vendor record (RD-04A). Each section is a link with its own URL
 * (`?tab=`), so it can be shared and Back works; `back` rides along so the way to the list survives.
 *
 * - From 768px: one row of tabs (Overview, Fit, Quotes, Scorecard for venues, Notes, Files, To-dos).
 *   Fit opens its first section; while a Fit section is open, a second row names Fit's sections.
 * - Below 768px the row would clip, so a labeled chooser ("Section: Fit · Availability") lists every
 *   section, Fit's grouped under its name.
 */
export function RecordSectionsNav({
  recordPath,
  groups,
  active,
  back,
}: {
  recordPath: string;
  groups: readonly RecordSectionGroup[];
  active: string;
  back: string | null;
}) {
  const href = (id: string) => sectionHref(recordPath, id, back);
  const fit = groups.find((g) => g.kind === "fit");
  const inFit = isFitSection(active);
  const current = groups
    .flatMap((g) => (g.kind === "fit" ? g.sections : [g.section]))
    .find((s) => s.id === active);
  const tab = (id: string, label: string, isCurrent: boolean, groupCurrent = false) => (
    <Link
      href={href(id)}
      scroll={false}
      aria-current={isCurrent ? "page" : groupCurrent ? "true" : undefined}
      className={cn(
        "-mb-px inline-flex min-h-12 items-center border-b-2 px-3 text-label-lg font-semibold whitespace-nowrap",
        isCurrent || groupCurrent
          ? "border-action-emphasis text-action-emphasis"
          : "border-transparent text-ink-muted hover:border-border-control hover:text-ink",
      )}
    >
      {label}
    </Link>
  );

  return (
    <>
      <nav aria-label="Record sections" data-testid="section-tabs" className="hidden md:block">
        <ul className="flex flex-wrap gap-x-1 border-b border-border-hairline">
          {groups.map((g) =>
            g.kind === "fit" ? (
              <li key="fit">{tab(g.sections[0]!.id, g.label, false, inFit)}</li>
            ) : (
              <li key={g.section.id}>
                {tab(g.section.id, g.section.label, g.section.id === active)}
              </li>
            ),
          )}
        </ul>
        {inFit && fit && (
          <ul
            aria-label="Info sections"
            data-testid="fit-sections"
            className="mt-3 flex flex-wrap gap-2"
          >
            {fit.sections.map((s) => (
              <li key={s.id}>
                <Link
                  href={href(s.id)}
                  scroll={false}
                  aria-current={s.id === active ? "page" : undefined}
                  className={cn(
                    "inline-flex min-h-11 items-center rounded-full border px-4 text-label-lg font-semibold whitespace-nowrap",
                    s.id === active
                      ? "border-nav-selected bg-nav-selected-bg text-nav-selected"
                      : "border-border-control text-ink-muted hover:text-ink",
                  )}
                >
                  {s.label}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </nav>

      {/* Remounted per section, so the chooser is closed again after choosing. */}
      <details key={active} className="md:hidden" data-testid="section-chooser">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 rounded-control border border-border-control bg-surface px-3 text-body-md font-semibold [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 truncate">
            <span className="text-ink-muted">Section: </span>
            {inFit ? `Info · ${current?.label ?? ""}` : (current?.label ?? "")}
          </span>
          <ChevronDown aria-hidden="true" className="size-5 shrink-0" />
        </summary>
        <nav
          aria-label="Record sections"
          className="mt-1 rounded-control border border-border-hairline bg-surface p-1"
        >
          <ul className="grid gap-0.5">
            {groups.map((g) =>
              g.kind === "fit" ? (
                <li key="fit">
                  <span
                    id="fit-group-label"
                    className="block px-3 pt-2 pb-1 text-body-sm font-semibold text-ink-muted"
                  >
                    Info
                  </span>
                  <ul aria-labelledby="fit-group-label" className="grid gap-0.5">
                    {g.sections.map((s) => (
                      <li key={s.id}>
                        <ChooserLink section={s} href={href(s.id)} active={active} indent />
                      </li>
                    ))}
                  </ul>
                </li>
              ) : (
                <li key={g.section.id}>
                  <ChooserLink section={g.section} href={href(g.section.id)} active={active} />
                </li>
              ),
            )}
          </ul>
        </nav>
      </details>
    </>
  );
}

function ChooserLink({
  section,
  href,
  active,
  indent = false,
}: {
  section: RecordSection;
  href: string;
  active: string;
  indent?: boolean;
}) {
  const current = section.id === active;
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={current ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center rounded-control px-3 text-body-md",
        indent && "pl-6",
        current
          ? "bg-nav-selected-bg font-semibold text-nav-selected"
          : "text-ink hover:bg-surface-sunken",
      )}
    >
      {section.label}
    </Link>
  );
}
