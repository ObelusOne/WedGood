import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Hallmark } from "@/components/shell/hallmark";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink, iconButtonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Ornament } from "@/components/ui/ornament";
import { ProgressBar } from "@/components/ui/progress-bar";
import { TextField } from "@/components/ui/text-field";
import { Plus } from "lucide-react";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Design reference",
  robots: { index: false, follow: false },
};

const swatches: ReadonlyArray<{ name: string; bg: string; fg: string; use: string }> = [
  {
    name: "action-primary",
    bg: "bg-action-primary",
    fg: "text-on-action-primary",
    use: "The one main action on a screen",
  },
  {
    name: "selected",
    bg: "bg-selected",
    fg: "text-on-selected",
    use: "Selected chips and toggles",
  },
  {
    name: "selected-subtle",
    bg: "bg-selected-subtle",
    fg: "text-ink",
    use: "Selected navigation, cards and rows",
  },
  {
    name: "action-secondary",
    bg: "bg-action-secondary",
    fg: "text-on-action-secondary",
    use: "Progress, confirmed state, focus and checkboxes. Never a button",
  },
  { name: "canvas", bg: "bg-canvas", fg: "text-ink", use: "Page background" },
  { name: "surface", bg: "bg-surface", fg: "text-ink", use: "Cards" },
  { name: "surface-sunken", bg: "bg-surface-sunken", fg: "text-ink", use: "Inputs, quiet panels" },
  {
    name: "border-control",
    bg: "bg-surface border-border-control!",
    fg: "text-ink",
    use: "Edges of fields, checkboxes and outline buttons",
  },
  {
    name: "status-confirmed",
    bg: "bg-status-confirmed-bg",
    fg: "text-status-confirmed-fg",
    use: "Confirmed",
  },
  {
    name: "status-pending",
    bg: "bg-status-pending-bg",
    fg: "text-status-pending-fg",
    use: "Pending",
  },
  {
    name: "status-ceremony",
    bg: "bg-status-ceremony-bg",
    fg: "text-status-ceremony-fg",
    use: "Ceremony, VIP",
  },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = `section-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="space-y-5">
      <h2 id={id} className="text-title">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function DesignSystemPage() {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto max-w-5xl space-y-14 px-margin-mobile py-10 md:px-8"
    >
      <header className="space-y-4">
        <Hallmark />
        <h1 className="font-serif text-headline-mobile md:text-headline-lg">Design reference</h1>
        <p className="max-w-2xl text-body-lg text-ink-muted">
          Internal reference for the Vow &amp; Bloom tokens and components (docs/03-DESIGN.md,
          ADR-081). Colours come from the semantic aliases in{" "}
          <code className="font-mono text-body-sm">src/styles/tokens.css</code>.
        </p>
      </header>

      <Section title="Colour roles">
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {swatches.map((swatch) => (
            <li
              key={swatch.name}
              className={`rounded-card border border-border-hairline p-4 ${swatch.bg} ${swatch.fg}`}
            >
              <p className="text-label-lg font-semibold">{swatch.name}</p>
              <p className="text-body-sm">{swatch.use}</p>
            </li>
          ))}
        </ul>
        <p className="flex items-center gap-2 text-body-sm text-ink-muted">
          <span aria-hidden="true" className="size-4 rounded-full bg-accent-gold" />
          Antique gold is decoration only. It never carries text or meaning on its own.
        </p>
      </Section>

      <Section title="Typography">
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-baseline">
          <dt className="text-body-sm text-ink-muted">Display, serif</dt>
          <dd className="font-serif text-display-mobile md:text-display-lg">Editorial moments</dd>
          <dt className="text-body-sm text-ink-muted">Page title, serif</dt>
          <dd className="font-serif text-headline-mobile md:text-headline-lg">Guest list</dd>
          <dt className="text-body-sm text-ink-muted">Title, sans</dt>
          <dd className="text-title">Sections, cards and record names</dd>
          <dt className="text-body-sm text-ink-muted">Figure, sans</dt>
          <dd className="text-figure tabular-nums">$31,550</dd>
          <dt className="text-body-sm text-ink-muted">Body</dt>
          <dd className="text-body-md">The default interface text, 15px.</dd>
          <dt className="text-body-sm text-ink-muted">Small</dt>
          <dd className="text-body-sm text-ink-muted">Supporting lines and counts, 13px.</dd>
          <dt className="text-body-sm text-ink-muted">Label</dt>
          <dd className="text-label-lg font-semibold">Labels and buttons, in sentence case</dd>
        </dl>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-3">
          <Button>Primary (one per screen)</Button>
          <Button variant="outline">Outline (other actions)</Button>
          <Button variant="outline" aria-pressed="true">
            Selected toggle
          </Button>
          <Button variant="outline" aria-pressed="false">
            Unselected toggle
          </Button>
          <Button variant="quiet">Quiet action</Button>
          <button type="button" aria-label="Add something" className={iconButtonClasses}>
            <Plus aria-hidden="true" className="size-5" strokeWidth={1.75} />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm">Small primary</Button>
          <Button disabled>Disabled</Button>
          <ButtonLink href="/" variant="outline">
            Link styled as button
          </ButtonLink>
        </div>
      </Section>

      <Section title="Badges">
        <div className="flex flex-wrap gap-2">
          <Badge tone="confirmed">RSVP confirmed</Badge>
          <Badge tone="pending">Awaiting reply</Badge>
          <Badge tone="ceremony">Ceremony</Badge>
          <Badge tone="neutral">Not available yet</Badge>
        </div>
      </Section>

      <Section title="Form fields">
        <div className="grid gap-6 md:grid-cols-2">
          <TextField
            label="Wedding name"
            hint="You can change this later."
            placeholder="e.g. Our wedding"
          />
          <TextField
            label="Guest count"
            inputMode="numeric"
            required
            error="Enter a whole number, or leave it blank."
            defaultValue="about 120"
          />
        </div>
      </Section>

      <Section title="Cards and progress">
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="space-y-4">
            <h3 className="text-title">A card that groups</h3>
            <p className="text-body-md text-ink-muted">
              White over ivory with a hairline edge and a resting shadow. It stays still.
            </p>
            <ProgressBar label="Example" value={3} max={8} valueText="3 of 8 complete" />
          </Card>
          <Card interactive className="relative space-y-2">
            <h3 className="text-title">
              <Link href="/design-system" className="after:absolute after:inset-0">
                A card that opens
              </Link>
            </h3>
            <p className="text-body-md text-ink-muted">
              Under the pointer it lifts a step and its edge firms, so movement means it opens.
            </p>
          </Card>
        </div>
      </Section>

      <Section title="Shape and elevation">
        <ul className="grid gap-4 sm:grid-cols-3">
          {(
            [
              ["Resting card", "rounded-card shadow-ambient-sm"],
              ["Menu or popover", "rounded-card shadow-ambient-md"],
              ["Sheet or tray", "rounded-sheet shadow-ambient-lg"],
            ] as const
          ).map(([label, cls]) => (
            <li key={label} className={`border border-border-hairline bg-surface p-5 ${cls}`}>
              <p className="text-label-lg font-semibold">{label}</p>
              <p className="text-body-sm text-ink-muted">{cls}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Decoration">
        <div className="space-y-2">
          <Ornament />
          <p className="text-body-sm text-ink-muted">
            The ornament and gold belong to guest pages and printed sheets, not working screens.
          </p>
        </div>
      </Section>
    </main>
  );
}
