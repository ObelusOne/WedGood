"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { RichNoteField } from "@/components/ui/rich-note-field";
import { SelectField } from "@/components/ui/select-field";
import { TextAreaField } from "@/components/ui/text-area-field";
import { TextField } from "@/components/ui/text-field";
import { useTrayActionState } from "@/components/ui/tray";
import { EVENT_KIND_LABELS, formatEventDate, type EventKind } from "@/domain/events/event";
import { cn } from "@/lib/cn";
import {
  SITE_SECTIONS,
  firstSectionWithErrors,
  sectionErrorCounts,
  type SiteSectionId,
} from "@/domain/website/review";
import {
  FAQ_SLOTS,
  LIMITS,
  REGISTRY_SLOTS,
  VISIBILITIES,
  VISIBILITY_LABELS,
  eventField,
  isTemplate,
  type SiteDraft,
} from "@/domain/website/site";
import { saveSite, type WebsiteActionState } from "@/server/website/actions";
import { TemplatePicker } from "./template-picker";
import { useSiteWorkspace } from "./site-workspace";

const idle: WebsiteActionState = { status: "idle" };

export type EventChoice = { id: string; name: string; kind: string; localDate: string | null };

const FORM_ID = "site-draft-form";
const link = "font-semibold text-action-emphasis underline underline-offset-4";

function Panel({
  id,
  active,
  title,
  intro,
  children,
}: {
  id: SiteSectionId;
  active: SiteSectionId;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={`site-panel-${id}`}
      aria-labelledby={`site-panel-${id}-title`}
      hidden={active !== id}
      className="space-y-4"
    >
      <div className="space-y-1">
        <h3
          id={`site-panel-${id}-title`}
          tabIndex={-1}
          className="font-serif text-headline-sm focus-visible:outline-offset-4"
        >
          {title}
        </h3>
        {intro && <p className="text-body-md text-ink-muted">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * The guest website editor (RD-07A). One form holds one saved draft; the sections only choose what is
 * on screen, so every section's fields are always part of the same save and switching sections never
 * loses anything typed. Appearance saves on its own (it applies at once), so it sits outside the form.
 */
export function SiteEditor({
  workspaceId,
  version,
  draft,
  events,
  lodging = null,
  previewHref,
  saved,
  dateNotice = null,
  initialSection = "basics",
  appearance,
  photos,
}: {
  workspaceId: string;
  version: number;
  draft: SiteDraft;
  events: EventChoice[];
  /** UX-17: present when lodging is on; how many hotels are marked for guests. */
  lodging?: { shown: number } | null;
  /** The private preview of the saved draft; null until a first draft exists. */
  previewHref: string | null;
  /** Whether a draft has ever been saved. */
  saved: boolean;
  /** Where to fix a website date that differs from the wedding date, when it does. */
  dateNotice?: { href: string } | null;
  initialSection?: SiteSectionId;
  appearance: ReactNode;
  /** The Photos section (RF-04B). It saves on its own, so it sits outside the draft's form. */
  photos: ReactNode;
}) {
  const { request, dirty, setDirty } = useSiteWorkspace();
  const [active, setActive] = useState<SiteSectionId>(initialSection);
  // The publication review can ask for a section ("Change who sees events").
  const [handled, setHandled] = useState(request);
  if (request !== handled) {
    setHandled(request);
    if (request) setActive(request.section);
  }
  const [, startTransition] = useTransition();
  const [savedThisVisit, setSavedThisVisit] = useState(false);
  const [state, formAction, pending] = useTrayActionState(
    async (prev: WebsiteActionState, form: FormData) => {
      // Anything typed while this save is in flight keeps the draft marked unsaved.
      setDirty(false);
      const next = await saveSite(prev, form);
      if (next.status === "ok") setSavedThisVisit(true);
      else setDirty(true);
      return next;
    },
    idle,
  );
  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const val = (name: string, fallback: string | undefined) => echoed?.[name] ?? fallback ?? "";
  const counts = sectionErrorCounts(errors);
  const problemCount = Object.values(counts).reduce((a, b) => a + b, 0);

  // A failed save opens the first section with a problem in the same render, so the focus move that
  // follows lands on a visible field.
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state.status === "error") {
      const first = firstSectionWithErrors(state.fieldErrors);
      if (first) setActive(first);
    }
  }

  // Closing or reloading with unsaved work asks first. (In-app navigation keeps the unsaved notice.)
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Keep the current section's tab in view on a phone, where the row scrolls sideways.
  const row = useRef<HTMLUListElement>(null);
  const interacted = useRef(false);
  useEffect(() => {
    if (!interacted.current) return;
    row.current
      ?.querySelector<HTMLElement>("[aria-current='true']")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  const choose = (id: SiteSectionId) => {
    interacted.current = true;
    setActive(id);
  };

  // Submitted by hand rather than as a form action: React clears an action form's fields when the
  // action ends, which put each event's "Who can see it" back to its first-render value after a save
  // and made the next save hide events. The page keeps exactly what was typed.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => formAction(data));
  };

  const statusText = pending
    ? "Saving…"
    : dirty
      ? "Unsaved changes."
      : savedThisVisit
        ? "Draft saved."
        : saved
          ? "Draft saved earlier."
          : "Not saved yet.";

  return (
    <div className="space-y-4">
      <nav aria-label="Website sections">
        <ul
          ref={row}
          className="flex flex-nowrap gap-x-1 overflow-x-auto overscroll-x-contain border-b border-border-hairline"
        >
          {SITE_SECTIONS.map((s) => {
            const current = s.id === active;
            const n = counts[s.id];
            return (
              <li key={s.id} className="shrink-0">
                <button
                  type="button"
                  aria-current={current ? "true" : undefined}
                  aria-controls={`site-panel-${s.id}`}
                  onClick={() => choose(s.id)}
                  className={cn(
                    "-mb-px inline-flex min-h-12 items-center gap-1.5 border-b-2 px-3 text-label-lg font-semibold whitespace-nowrap focus-visible:outline-offset-[-3px]",
                    current
                      ? "border-action-emphasis text-action-emphasis"
                      : "border-transparent text-ink-muted hover:border-border-control hover:text-ink",
                  )}
                >
                  {s.label}
                  {n > 0 && (
                    <span className="rounded-full bg-status-danger-bg px-2 text-label-md text-status-danger-fg">
                      <span className="sr-only">, </span>
                      {n}
                      <span className="sr-only"> {n === 1 ? "problem" : "problems"}</span>
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <form
        id={FORM_ID}
        onSubmit={submit}
        onInput={() => setDirty(true)}
        onChange={() => setDirty(true)}
        className="space-y-6"
        noValidate
        data-testid="site-form"
      >
        <input type="hidden" name="workspaceId" value={workspaceId} />
        <input type="hidden" name="version" value={version} />

        {state.status === "error" && (
          <div role="alert" className="space-y-2 rounded-card border border-danger p-4">
            <p className="font-semibold text-danger">{state.message}</p>
            {problemCount > 0 && (
              <p className="text-body-md">
                {problemCount === 1 ? "1 problem" : `${problemCount} problems`} in:{" "}
                {SITE_SECTIONS.filter((s) => counts[s.id] > 0).map((s, i) => (
                  <span key={s.id}>
                    {i > 0 && ", "}
                    <button
                      type="button"
                      onClick={() => choose(s.id)}
                      className={`${link} inline-flex min-h-11 items-center`}
                    >
                      {s.label} ({counts[s.id]})
                    </button>
                  </span>
                ))}
              </p>
            )}
          </div>
        )}

        <Panel id="basics" active={active} title="Basics">
          {dateNotice && (
            <p role="status" className="text-body-md">
              The date on this page differs from the one in{" "}
              <Link href={dateNotice.href} className={link}>
                Wedding details
              </Link>
              . Update it here if guests should see the new date.
            </p>
          )}
          <TextField
            label="Title"
            name="title"
            required
            maxLength={LIMITS.title}
            autoComplete="off"
            defaultValue={val("title", draft.title)}
            error={errors.title}
          />
          <TextField
            label="Tagline"
            name="tagline"
            maxLength={LIMITS.tagline}
            autoComplete="off"
            defaultValue={val("tagline", draft.tagline)}
            error={errors.tagline}
          />
          <TextField
            label="Date to show"
            hint="Leave blank to keep the date off the website."
            name="date"
            type="date"
            defaultValue={val("date", draft.date)}
            error={errors.date}
          />
          <TextField
            label="Place to show"
            hint="A city or venue name. Add an address only if you want everyone to have it."
            name="location"
            maxLength={LIMITS.location}
            autoComplete="off"
            defaultValue={val("location", draft.location)}
            error={errors.location}
          />
          <TemplatePicker
            defaultValue={isTemplate(echoed?.template) ? echoed.template : draft.template}
            title={val("title", draft.title)}
            error={errors.template}
          />
        </Panel>

        <Panel
          id="events"
          active={active}
          title="Events"
          intro="Choose which events appear and who can see them. Guests only ever see events they are allowed to, and only the details written here."
        >
          {events.length === 0 && (
            <p className="text-body-md">
              You haven&apos;t added any events yet. Add them under Guests, then Events and
              invitations.
            </p>
          )}
          {events.map((e) => {
            const existing = draft.events.find((x) => x.eventId === e.id);
            const date = formatEventDate(e.localDate);
            const kind = (e.kind in EVENT_KIND_LABELS ? e.kind : "other") as EventKind;
            return (
              <div
                key={e.id}
                role="group"
                aria-label={e.name}
                className="space-y-3 rounded-card border border-border-hairline p-4"
              >
                <p className="font-semibold break-words">{e.name}</p>
                <p className="text-body-sm text-ink-muted">
                  {EVENT_KIND_LABELS[kind]}
                  {date ? ` · ${date}` : ""}
                </p>
                <SelectField
                  label="Who can see it"
                  name={eventField(e.id, "visibility")}
                  defaultValue={val(
                    eventField(e.id, "visibility"),
                    existing?.visibility ?? "hidden",
                  )}
                  error={errors[`event_${e.id}`]}
                >
                  {VISIBILITIES.map((v) => (
                    <option key={v} value={v}>
                      {VISIBILITY_LABELS[v]}
                    </option>
                  ))}
                </SelectField>
                <TextField
                  label="Time"
                  name={eventField(e.id, "when")}
                  maxLength={LIMITS.eventWhen}
                  autoComplete="off"
                  defaultValue={val(eventField(e.id, "when"), existing?.when)}
                />
                <TextField
                  label="Where"
                  name={eventField(e.id, "where")}
                  maxLength={LIMITS.eventWhere}
                  autoComplete="off"
                  defaultValue={val(eventField(e.id, "where"), existing?.where)}
                />
                <RichNoteField
                  label="Notes"
                  hint="For example dress code or parking."
                  name={eventField(e.id, "notes")}
                  maxLength={LIMITS.eventNotes}
                  defaultValue={val(eventField(e.id, "notes"), existing?.notes)}
                />
              </div>
            );
          })}
        </Panel>

        <Panel
          id="travel"
          active={active}
          title="Travel"
          intro="How guests get there and where they can stay."
        >
          <TextAreaField
            label="Travel and stay"
            name="travel"
            rows={5}
            maxLength={LIMITS.travel}
            defaultValue={val("travel", draft.travel)}
            error={errors.travel}
          />
          {lodging && (
            <label className="flex min-h-11 items-start gap-3 text-body-md">
              <input
                type="checkbox"
                name="hotels"
                defaultChecked={echoed ? echoed.hotels === "on" : draft.hotels === true}
                className="mt-1 size-5 shrink-0 accent-action-secondary"
              />
              <span>
                Show the hotels you marked for guests
                <span className="block text-body-sm text-ink-muted">
                  {lodging.shown === 0
                    ? "No hotels are marked for guests yet. Mark them in Lodging."
                    : `${lodging.shown} ${lodging.shown === 1 ? "hotel" : "hotels"} marked for guests in Lodging. Names, addresses, booking details and book-by dates are shown; rooms held and bookings never are.`}
                </span>
              </span>
            </label>
          )}
        </Panel>

        <Panel id="story" active={active} title="Story" intro="Plain text only.">
          <TextAreaField
            label="Our story"
            name="story"
            rows={8}
            maxLength={LIMITS.story}
            defaultValue={val("story", draft.story)}
            error={errors.story}
          />
        </Panel>

        <Panel
          id="faqs"
          active={active}
          title="FAQs"
          intro="Questions guests often ask. Leave a row empty to leave it out."
        >
          {Array.from({ length: FAQ_SLOTS }, (_, i) => (
            <div key={i} className="space-y-3 rounded-card border border-border-hairline p-4">
              <TextField
                label={`Question ${i + 1}`}
                name={`faq_q_${i}`}
                maxLength={LIMITS.faqQuestion}
                autoComplete="off"
                defaultValue={val(`faq_q_${i}`, draft.faq[i]?.q)}
                error={errors[`faq_${i}`]}
              />
              <TextAreaField
                label={`Answer ${i + 1}`}
                name={`faq_a_${i}`}
                rows={2}
                maxLength={LIMITS.faqAnswer}
                defaultValue={val(`faq_a_${i}`, draft.faq[i]?.a)}
              />
            </div>
          ))}
        </Panel>

        <Panel
          id="registry"
          active={active}
          title="Registry"
          intro="Links open in a new tab and must start with https://. We never open them for you."
        >
          {Array.from({ length: REGISTRY_SLOTS }, (_, i) => (
            <div key={i} className="space-y-3 rounded-card border border-border-hairline p-4">
              <TextField
                label={`Registry name ${i + 1}`}
                name={`reg_label_${i}`}
                maxLength={LIMITS.registryLabel}
                autoComplete="off"
                defaultValue={val(`reg_label_${i}`, draft.registry[i]?.label)}
                error={errors[`reg_${i}`]}
              />
              <TextField
                label={`Registry link ${i + 1}`}
                name={`reg_url_${i}`}
                type="url"
                inputMode="url"
                maxLength={LIMITS.url}
                autoComplete="off"
                defaultValue={val(`reg_url_${i}`, draft.registry[i]?.url)}
              />
            </div>
          ))}
        </Panel>
      </form>

      {/* Always in reach: a sibling of the form (not a child), so it can stay pinned to the bottom of
          the screen for the whole editor. Its Save button belongs to the form by id. */}
      <div
        role="region"
        aria-label="Draft actions"
        data-testid="draft-bar"
        data-sticky-bar
        className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 rounded-card border border-border-hairline bg-surface p-3 shadow-ambient-sm sm:p-4 lg:bottom-4"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1 basis-40" aria-live="polite">
            <p className="text-body-md font-semibold" data-testid="draft-status">
              {statusText}
            </p>
            {(dirty || !previewHref) && (
              <p className="text-body-sm text-ink-muted">
                {previewHref
                  ? "Preview shows your last saved draft."
                  : "Preview opens after the first save."}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" form={FORM_ID} variant="primary" size="sm" disabled={pending}>
              {pending ? "Saving…" : "Save draft"}
            </Button>
            {previewHref ? (
              <Link
                href={previewHref}
                {...(dirty && { target: "_blank", rel: "noopener" })}
                className={buttonClasses({ variant: "outline", size: "sm" })}
              >
                Preview
                {dirty && <span className="sr-only"> (opens in a new tab)</span>}
              </Link>
            ) : (
              <Button type="button" variant="outline" size="sm" disabled>
                Preview
              </Button>
            )}
          </div>
        </div>
      </div>

      <section
        id="site-panel-photos"
        aria-labelledby="site-panel-photos-title"
        hidden={active !== "photos"}
        className="space-y-4"
      >
        <div className="space-y-1">
          <h3
            id="site-panel-photos-title"
            tabIndex={-1}
            className="font-serif text-headline-sm focus-visible:outline-offset-4"
          >
            Photos
          </h3>
          <p className="text-body-md text-ink-muted">
            A cover photo and, if you like, one for your story. Each saves on its own, stays private
            until you publish, and needs a description and your word that you can use it.
          </p>
        </div>
        {photos}
      </section>

      <section
        id="site-panel-appearance"
        aria-labelledby="site-panel-appearance-title"
        hidden={active !== "appearance"}
        className="space-y-4"
      >
        <div className="space-y-1">
          <h3
            id="site-panel-appearance-title"
            tabIndex={-1}
            className="font-serif text-headline-sm focus-visible:outline-offset-4"
          >
            Appearance for guests
          </h3>
          <p className="text-body-md text-ink-muted">
            The title and look of your RSVP links and website. Saved on its own: it applies straight
            away, without publishing again, and isn&apos;t part of the draft above.
          </p>
        </div>
        {appearance}
      </section>
    </div>
  );
}
