"use client";

import type { ReactNode } from "react";
import { useTrayActionState, TrayFooter } from "@/components/ui/tray";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { GUEST_THEMES, GUEST_THEME_LABELS, type GuestTheme } from "@/domain/display/theme";
import { GUEST_TITLE_MAX } from "@/domain/events/guest-event";
import {
  publishSite,
  saveGuestTheme,
  saveGuestTitle,
  unpublishSite,
  type WebsiteActionState,
} from "@/server/website/actions";
import { UnsavedNotice, useSiteWorkspace } from "./site-workspace";

const idle: WebsiteActionState = { status: "idle" };

function Feedback({ state }: { state: WebsiteActionState }) {
  return (
    <div aria-live="polite" className="min-h-6">
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
      {state.status === "ok" && (
        <p className="text-body-md text-action-secondary">{state.message}</p>
      )}
    </div>
  );
}

const checkbox = "mt-1 size-5 shrink-0 accent-action-secondary";

/**
 * Publishing (RD-07A). Audience and content are reviewed one after the other, each with its own
 * confirmation, and the address and the button come last. The reviews describe the saved draft, so
 * the button waits while the editor has unsaved changes.
 */
export function PublishForm({
  workspaceId,
  version,
  suggestedSlug,
  currentSlug,
  republish,
  audience,
  content,
}: {
  workspaceId: string;
  version: number;
  suggestedSlug: string;
  currentSlug: string | null;
  republish: boolean;
  audience: ReactNode;
  content: ReactNode;
}) {
  const [state, formAction, pending] = useTrayActionState(publishSite, idle);
  const { dirty } = useSiteWorkspace();
  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const confirm = (name: "confirmAudience" | "confirm", children: ReactNode) => (
    <div className="space-y-1.5">
      <label className="flex min-h-11 items-start gap-3 text-body-md">
        <input
          type="checkbox"
          name={name}
          value="yes"
          className={checkbox}
          aria-describedby={errors[name] ? `${name}-error` : undefined}
        />
        <span>{children}</span>
      </label>
      {errors[name] && (
        <p id={`${name}-error`} role="alert" className="text-body-md text-danger">
          {errors[name]}
        </p>
      )}
    </div>
  );
  return (
    <form action={formAction} className="space-y-6" noValidate>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="version" value={version} />
      <UnsavedNotice id="publish-unsaved" />

      <section aria-labelledby="review-audience" className="space-y-3">
        <h3 id="review-audience" className="font-serif text-headline-sm">
          1. Who will see what
        </h3>
        {audience}
        {confirm(
          "confirmAudience",
          "I've checked who can see each part, including the events shown to invited guests only.",
        )}
      </section>

      <section aria-labelledby="review-content" className="space-y-3">
        <h3 id="review-content" className="font-serif text-headline-sm">
          2. What the page says
        </h3>
        {content}
        {confirm(
          "confirm",
          "I've previewed the saved draft and checked what it says. It will be public.",
        )}
      </section>

      <div className="space-y-4">
        <TextField
          label="Web address"
          hint="Your page will be at /w/ followed by this. Lowercase letters, numbers and hyphens."
          name="slug"
          required
          maxLength={40}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          defaultValue={echoed?.slug ?? currentSlug ?? suggestedSlug}
          error={errors.slug}
        />
        <Button
          type="submit"
          variant="primary"
          disabled={pending || dirty}
          aria-describedby={dirty ? "publish-unsaved" : undefined}
        >
          {pending ? "Publishing…" : republish ? "Publish changes" : "Publish website"}
        </Button>
        <Feedback state={state} />
      </div>
    </form>
  );
}

/** Taking the website down says what stops working and what is kept, then asks once. */
export function UnpublishForm({ workspaceId, version }: { workspaceId: string; version: number }) {
  const [state, formAction, pending] = useTrayActionState(unpublishSite, idle);
  const errors = state.status === "error" ? state.fieldErrors : {};
  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="version" value={version} />
      <ul className="list-disc space-y-1 pl-5 text-body-md">
        <li>The public page and the website view of invitation links stop working at once.</li>
        <li>RSVP links keep working. Your draft stays saved, and you can publish it again.</li>
      </ul>
      <div className="space-y-1.5">
        <label className="flex min-h-11 items-start gap-3 text-body-md">
          <input
            type="checkbox"
            name="confirm"
            value="yes"
            className={checkbox}
            aria-describedby={errors.confirm ? "unpublish-confirm-error" : undefined}
          />
          <span>I understand guests will no longer be able to open the website.</span>
        </label>
        {errors.confirm && (
          <p id="unpublish-confirm-error" role="alert" className="text-body-md text-danger">
            {errors.confirm}
          </p>
        )}
      </div>
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Unpublishing…" : "Unpublish website"}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

const THEME_HINTS: Record<GuestTheme, string> = {
  light: "Warm ivory, the classic look. Recommended for most weddings.",
  dark: "Deep, warm tones, lovely for an evening celebration.",
  system: "Light or dark, following each guest's phone or computer.",
};

const themeChoice =
  "flex min-h-12 cursor-pointer items-start gap-3 rounded-control border border-border-control bg-surface px-4 py-3 text-body-md text-ink has-[:checked]:border-action-primary has-[:checked]:bg-selected-subtle";

/**
 * The title at the top of the RSVP pages (ADR-057). The field starts filled with the couple's names
 * (or the wedding's name) but is its own setting: once saved, changing a partner's name elsewhere
 * does not change it. Clearing it goes back to following the names.
 */
export function GuestTitleForm({
  workspaceId,
  title,
  fallback,
}: {
  workspaceId: string;
  title: string | null;
  fallback: string;
}) {
  const [state, formAction, pending] = useTrayActionState(saveGuestTitle, idle);
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <TextField
        label="Guest page title"
        name="title"
        defaultValue={title ?? fallback}
        maxLength={GUEST_TITLE_MAX}
        autoComplete="off"
        hint="Shown at the top of your RSVP pages. It starts as your names. Change it to anything you like, or clear it to follow your names again."
        error={state.status === "error" ? state.message : undefined}
      />
      <TrayFooter>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save title"}
        </Button>
        {state.status === "ok" && (
          <p className="text-body-md text-action-secondary" aria-live="polite">
            {state.message}
          </p>
        )}
      </TrayFooter>
    </form>
  );
}

/** How the website and RSVP links look to guests (ADR-041). */
export function GuestThemeForm({ workspaceId, theme }: { workspaceId: string; theme: GuestTheme }) {
  const [state, formAction, pending] = useTrayActionState(saveGuestTheme, idle);
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <fieldset className="space-y-2">
        <legend className="sr-only">Guest page appearance</legend>
        {GUEST_THEMES.map((t) => (
          <label key={t} className={themeChoice}>
            <input
              type="radio"
              name="theme"
              value={t}
              defaultChecked={t === theme}
              aria-describedby={`guest-theme-hint-${t}`}
              className="mt-0.5 size-5 shrink-0 accent-action-secondary"
            />
            <span className="min-w-0 space-y-0.5">
              <span className="block font-semibold">{GUEST_THEME_LABELS[t]}</span>
              <span id={`guest-theme-hint-${t}`} className="block text-body-sm text-ink-muted">
                {THEME_HINTS[t]}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <TrayFooter>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save appearance"}
        </Button>
        <Feedback state={state} />
      </TrayFooter>
    </form>
  );
}
