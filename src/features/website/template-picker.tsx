import { Ornament } from "@/components/ui/ornament";
import { TEMPLATES, TEMPLATE_LABELS, type SiteTemplate } from "@/domain/website/site";
import { cn } from "@/lib/cn";
import { SITE_LOOK } from "./site-look";

const NAMES: Record<SiteTemplate, string> = {
  classic: "Classic",
  garden: "Garden",
  modern: "Modern",
};

/** The part of a template's label after its name: "centred, serif and calm". */
const blurb = (t: SiteTemplate) => TEMPLATE_LABELS[t].replace(/^[^:]+:\s*/, "");

/**
 * A small picture of one template, drawn with the same type, spacing and ornament as the page
 * (`SITE_LOOK`) at a third of the size. It is a picture only: hidden from assistive technology,
 * with the template's name and description beside it.
 */
function Thumbnail({ template, title }: { template: SiteTemplate; title: string }) {
  const look = SITE_LOOK[template];
  return (
    <div
      aria-hidden="true"
      className="relative h-36 w-full overflow-hidden rounded-control border border-border-hairline bg-canvas"
    >
      {/* Drawn at 360px wide and scaled down, so it is the real layout in miniature. */}
      <div className="pointer-events-none absolute top-0 left-0 w-[360px] origin-top-left scale-[0.5] space-y-6 p-4 min-[420px]:scale-[0.6]">
        <div className={cn("flex flex-col gap-2", look.hero)}>
          {look.ornament && <Ornament />}
          <p className={cn("break-words text-ink", look.title)}>{title}</p>
          <p className="text-label-lg font-semibold text-ink">
            Saturday, June 12 · Somewhere lovely
          </p>
        </div>
        <div className={cn("rounded-card border border-border-hairline bg-surface p-4", look.card)}>
          <p className="text-label-lg font-semibold text-action-emphasis">Saturday · 4 pm</p>
          <p className="font-serif text-headline-sm text-ink">Ceremony</p>
        </div>
      </div>
    </div>
  );
}

/**
 * The template choice: three thumbnails in a radio group, submitted as `template`. Real radios,
 * so the arrow keys, a screen reader and the form all work without scripts.
 */
export function TemplatePicker({
  defaultValue,
  title,
  error,
}: {
  defaultValue: SiteTemplate;
  /** The couple's own title for the thumbnails, or a stand-in. */
  title: string;
  error?: string | undefined;
}) {
  const sample = title.trim() === "" ? "Your names" : title.trim().slice(0, 30);
  return (
    <fieldset className="space-y-2">
      <legend className="text-label-lg font-semibold">Template</legend>
      <div className="grid gap-3 sm:grid-cols-3">
        {TEMPLATES.map((t) => (
          <label key={t} className="group block cursor-pointer">
            <input
              type="radio"
              name="template"
              value={t}
              defaultChecked={t === defaultValue}
              className="peer sr-only"
              aria-describedby={`template-${t}-blurb`}
            />
            <span className="block space-y-2 rounded-card border border-border-control bg-surface p-3 peer-checked:border-selected peer-checked:bg-selected-subtle peer-checked:ring-2 peer-checked:ring-selected peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus">
              <Thumbnail template={t} title={sample} />
              <span className="block text-label-lg font-semibold">{NAMES[t]}</span>
              <span id={`template-${t}-blurb`} className="block text-body-sm text-ink-muted">
                {blurb(t)}
              </span>
            </span>
          </label>
        ))}
      </div>
      {error && <p className="text-body-sm text-danger">{error}</p>}
    </fieldset>
  );
}
