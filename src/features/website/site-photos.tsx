"use client";

import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { useTrayActionState } from "@/components/ui/tray";
import {
  memberPhotoSource,
  PHOTO_LIMITS,
  PHOTO_RIGHTS,
  PHOTO_RIGHTS_LABELS,
  PHOTO_SLOT_HINTS,
  PHOTO_SLOT_LABELS,
  PHOTO_SLOTS,
  type DraftPhoto,
  type DraftPhotos,
  type PhotoSlot,
} from "@/domain/website/photo";
import { removeSitePhoto, saveSitePhoto, type WebsiteActionState } from "@/server/website/actions";

const idle: WebsiteActionState = { status: "idle" };
const ACCEPT = "image/jpeg,image/png,image/webp";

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

type SlotProps = {
  workspaceId: string;
  version: number;
  slot: PhotoSlot;
  photo: DraftPhoto | undefined;
  ready: boolean;
};

/**
 * The upload form for one slot. It is keyed by the stored photo, so after a successful save it starts
 * fresh (no stale file or rights answer), and it is submitted by hand so a refused photo keeps what
 * you typed.
 */
function UploadForm({
  workspaceId,
  version,
  slot,
  photo,
  ready,
  state,
  save,
  saving,
}: SlotProps & {
  state: WebsiteActionState;
  save: (data: FormData) => void;
  saving: boolean;
}) {
  const [, startTransition] = useTransition();
  const [chosen, setChosen] = useState<File | null>(null);
  const [tooBig, setTooBig] = useState(false);
  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const label = PHOTO_SLOT_LABELS[slot].toLowerCase();

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (tooBig) return;
    const data = new FormData(e.currentTarget);
    startTransition(() => save(data));
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate data-testid={`photo-form-${slot}`}>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="slot" value={slot} />
      <TextField
        label={photo ? "Replace the photo" : "Choose a photo"}
        name="photo"
        type="file"
        accept={ACCEPT}
        disabled={!ready}
        hint={`JPEG, PNG or WebP, up to 10 MB and at least ${PHOTO_LIMITS.minWidth} pixels wide. Location and camera details are removed when it is saved.`}
        onChange={(e) => {
          const file = e.target.files?.[0] ?? null;
          setChosen(file);
          setTooBig(file !== null && file.size > PHOTO_LIMITS.bytes);
        }}
        error={tooBig ? "That photo is larger than 10 MB. Choose a smaller one." : errors.photo}
      />
      <TextField
        label="Describe the photo"
        name="alt"
        required
        maxLength={PHOTO_LIMITS.alt}
        autoComplete="off"
        disabled={!ready}
        hint="For guests who can't see it. For example: “Alex and Sam laughing on a beach”."
        defaultValue={echoed?.alt ?? photo?.alt ?? ""}
        error={errors.alt}
      />
      {chosen !== null && (
        <fieldset
          // A new file starts with no answer: the rights are for this picture, not the last one.
          key={`${chosen.name}-${chosen.size}-${chosen.lastModified}`}
          className="space-y-2"
          aria-describedby={errors.rights ? `rights-${slot}-error` : undefined}
        >
          <legend className="text-label-lg font-semibold text-ink">
            Can you use this photo? <span className="font-normal text-ink-muted">(required)</span>
          </legend>
          {PHOTO_RIGHTS.map((r) => (
            <label key={r} className="flex min-h-11 items-start gap-3">
              <input
                type="radio"
                name="rights"
                value={r}
                className="mt-0.5 size-5 shrink-0 accent-action-secondary"
              />
              <span className="text-body-md">{PHOTO_RIGHTS_LABELS[r]}</span>
            </label>
          ))}
          {errors.rights && (
            <p id={`rights-${slot}-error`} className="text-body-sm text-danger">
              {errors.rights}
            </p>
          )}
        </fieldset>
      )}
      <Button type="submit" variant="primary" size="sm" disabled={!ready || saving || tooBig}>
        {saving ? "Saving…" : photo ? `Save ${label}` : `Add ${label}`}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

/** One photo slot (RF-04B). It saves on its own, like Appearance; a photo only goes public when you publish. */
function PhotoSlotCard(props: SlotProps) {
  const { workspaceId, version, slot, photo, ready } = props;
  // Held here, not in the form: the form starts fresh when the photo changes, but its result stays.
  const [saveState, save, saving] = useTrayActionState(saveSitePhoto, idle, { keepOpen: true });
  const [removeState, remove, removing] = useTrayActionState(removeSitePhoto, idle, {
    keepOpen: true,
  });
  const [, startTransition] = useTransition();
  const label = PHOTO_SLOT_LABELS[slot];
  const submitRemove = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => remove(data));
  };

  return (
    <section
      aria-labelledby={`photo-${slot}-title`}
      className="space-y-4 rounded-card border border-border-hairline p-4"
      data-testid={`photo-card-${slot}`}
    >
      <div className="space-y-1">
        <h4 id={`photo-${slot}-title`} className="font-serif text-headline-sm">
          {label}
        </h4>
        <p className="text-body-md text-ink-muted">{PHOTO_SLOT_HINTS[slot]}</p>
      </div>

      {photo && (
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:gap-4">
          {/* The couple's own private copy, served to signed-in members only. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={memberPhotoSource(workspaceId)(photo.id, 480)}
            alt={photo.alt}
            width={photo.width}
            height={photo.height}
            className="h-24 w-32 shrink-0 rounded-control border border-border-hairline object-cover"
          />
          <p className="min-w-0 text-body-sm text-ink-muted">
            Saved. You said:{" "}
            <span className="font-semibold text-ink">{PHOTO_RIGHTS_LABELS[photo.rights]}</span>.
          </p>
        </div>
      )}

      <UploadForm
        key={photo?.id ?? "empty"}
        {...props}
        state={saveState}
        save={save}
        saving={saving}
      />

      {photo && (
        <form onSubmit={submitRemove} className="space-y-2">
          <input type="hidden" name="workspaceId" value={workspaceId} />
          <input type="hidden" name="version" value={version} />
          <input type="hidden" name="slot" value={slot} />
          <Button type="submit" variant="outline" size="sm" disabled={!ready || removing}>
            {removing ? "Removing…" : `Remove ${label.toLowerCase()}`}
            <span className="sr-only"> from the draft</span>
          </Button>
        </form>
      )}
      {/* Outside the form, which goes away with the photo it removes. */}
      <Feedback state={removeState} />
    </section>
  );
}

/** The Photos section of the website editor. */
export function SitePhotos({
  workspaceId,
  version,
  photos,
  saved,
  storageReady,
}: {
  workspaceId: string;
  version: number;
  photos: DraftPhotos;
  /** Whether a draft exists yet; photos belong to it. */
  saved: boolean;
  /** Whether this server can store photos. */
  storageReady: boolean;
}) {
  const ready = saved && storageReady;
  return (
    <div className="space-y-4">
      {!saved && (
        <p role="status" className="text-body-md">
          Save your draft once, then add photos here.
        </p>
      )}
      {saved && !storageReady && (
        <p role="status" className="text-body-md">
          Photo uploads aren&apos;t set up on this server yet, so photos can&apos;t be added. The
          owner needs to configure private storage.
        </p>
      )}
      {PHOTO_SLOTS.map((slot) => (
        <PhotoSlotCard
          key={slot}
          workspaceId={workspaceId}
          version={version}
          slot={slot}
          photo={photos[slot]}
          ready={ready}
        />
      ))}
    </div>
  );
}
