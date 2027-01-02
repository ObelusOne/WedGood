"use client";

import { Camera, FileUp, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { FormErrorFocus } from "@/components/ui/form-error-focus";
import { SegmentedField } from "@/components/ui/segmented-field";
import { SelectField } from "@/components/ui/select-field";
import { TextAreaField } from "@/components/ui/text-area-field";
import { TextField } from "@/components/ui/text-field";
import { TrayFooter, useTrayActionState } from "@/components/ui/tray";
import { formatBytes } from "@/domain/documents/validate";
import { INTAKE_ACCEPT } from "@/domain/intake/file-types";
import { intakeBatchError, MAX_PASTE_CHARS } from "@/domain/intake/paste";
import { isAndroid, isApplePhone, MAX_PHOTO_PAGES, movePage } from "@/domain/intake/phone";
import { addToCheck, type IntakeActionState } from "@/server/intake/actions";
import type { IntakeRecordOption } from "@/server/intake/queries";
import { CombineChoice, PhotoPages } from "./photo-pages";

const idle: IntakeActionState = { status: "idle" };

/**
 * "Add from a file or message" (ADR-082, INTAKE-1): several files dropped or chosen, a photo on a
 * phone, or pasted text with an optional From and Subject. Each becomes a To check item. Nothing
 * is read. The record is fixed when opened from a venue or vendor; otherwise the person picks a
 * saved one, a new venue or vendor, or decides later.
 */
export function AddFromFileForm({
  workspaceId,
  records,
  fixedRecord,
  uploadsAvailable,
  reviewFrom,
}: {
  workspaceId: string;
  uploadsAvailable: boolean;
  /**
   * Opened from a record's What's included tab: the first file added opens its review, which
   * returns to the tab after its save (ADR-082 amendment). Others wait in To check.
   */
  reviewFrom?: "included";
} & (
  | { records: readonly IntakeRecordOption[]; fixedRecord?: never }
  | { fixedRecord: { id: string; name: string }; records?: never }
)) {
  const router = useRouter();
  const [keyBase] = useState(() => crypto.randomUUID());
  const [sent, setSent] = useState(0);
  // Photos taken one after another are kept here, in page order, and survive a failed try.
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [state, formAction, pending] = useTrayActionState(async (prev, form: FormData) => {
    form.delete("photos");
    for (const photo of photos) form.append("photos", photo.file);
    const next = await addToCheck(prev, form);
    if (next.status === "ok") {
      setSent((n) => n + 1);
      setPhotos([]);
      const first = next.itemIds?.[0];
      if (reviewFrom && first)
        router.push(`/app/${workspaceId}/discover/to-check/${first}?from=${reviewFrom}`);
    }
    return next;
  }, idle);
  const echoed = state.status === "error" ? state.values : undefined;
  const errors = state.status === "error" ? state.fieldErrors : {};
  const [mode, setMode] = useState(echoed?.mode === "paste" ? "paste" : "files");

  if (!uploadsAvailable) {
    return (
      <p className="text-body-md">
        Private file uploads aren&apos;t set up on this server yet, so nothing can be added. The
        owner needs to configure private storage.
      </p>
    );
  }

  return (
    <form action={formAction} className="space-y-5" noValidate key={sent}>
      <FormErrorFocus />
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="idempotencyKey" value={`${keyBase}-${sent}`} />
      <SegmentedField
        label="What are you adding?"
        name="mode"
        defaultValue={mode}
        onChange={setMode}
        options={[
          { value: "files", label: "Files or photos" },
          { value: "paste", label: "Pasted text" },
        ]}
      />

      {/* Both stay mounted so switching back keeps what was chosen; the server reads only `mode`. */}
      <div hidden={mode !== "files"}>
        <FilePicker
          error={errors.files}
          photos={photos}
          setPhotos={setPhotos}
          workspaceId={workspaceId}
        />
      </div>
      <div hidden={mode !== "paste"}>
        <div className="space-y-4">
          <TextAreaField
            label="Message or text"
            name="text"
            rows={8}
            required
            hint={`Paste an email, a Google Doc or any text, up to ${MAX_PASTE_CHARS.toLocaleString("en")} characters.`}
            defaultValue={echoed?.text ?? ""}
            error={errors.text}
          />
          <TextField
            label="From (optional)"
            name="sender"
            autoComplete="off"
            hint="Who sent it, such as Rosa at Willow Barn."
            defaultValue={echoed?.sender ?? ""}
            error={errors.sender}
          />
          <TextField
            label="Subject (optional)"
            name="subject"
            autoComplete="off"
            defaultValue={echoed?.subject ?? ""}
            error={errors.subject}
          />
        </div>
      </div>

      {fixedRecord ? (
        <>
          <input type="hidden" name="record" value={`saved:${fixedRecord.id}`} />
          <p className="text-body-md">
            For <span className="font-semibold">{fixedRecord.name}</span>. It also shows in its
            Files.
          </p>
        </>
      ) : (
        <RecordSelect records={records ?? []} value={echoed?.record ?? ""} error={errors.record} />
      )}

      <p className="text-body-sm text-ink-muted">
        Kept privately with your documents and listed under To check. Mark it done there once its
        details are in.
      </p>
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
      <TrayFooter>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Adding…" : "Add to To check"}
        </Button>
      </TrayFooter>
    </form>
  );
}

function RecordSelect({
  records,
  value,
  error,
}: {
  records: readonly IntakeRecordOption[];
  value: string;
  error: string | undefined;
}) {
  const venues = records.filter((r) => r.kind === "venue");
  const vendors = records.filter((r) => r.kind === "vendor");
  return (
    <SelectField
      label="Whose is it?"
      name="record"
      defaultValue={value}
      hint="You can choose later."
      error={error}
    >
      <option value="">Decide later</option>
      <optgroup label="Someone new">
        <option value="new:venue">A new venue</option>
        <option value="new:vendor">A new vendor</option>
      </optgroup>
      {venues.length > 0 && (
        <optgroup label="Saved venues">
          {venues.map((r) => (
            <option key={r.id} value={`saved:${r.id}`}>
              {r.name}
            </option>
          ))}
        </optgroup>
      )}
      {vendors.length > 0 && (
        <optgroup label="Saved vendors">
          {vendors.map((r) => (
            <option key={r.id} value={`saved:${r.id}`}>
              {r.name}
            </option>
          ))}
        </optgroup>
      )}
    </SelectField>
  );
}

type Picked = { name: string; size: number };
type Photo = { id: string; file: File };

/** A phone photo is drawn again at most this many pixels on its longer side before it is sent. */
const PHOTO_SEND_PIXELS = 2400;

/**
 * Phone cameras take photos of several megabytes, so only two or three would fit one 10 MB batch.
 * Each photo is drawn again in the browser, upright and smaller, before it is sent; the server
 * checks and draws it again anyway. If the browser can't, the original is sent as it is.
 */
async function shrinkPhoto(file: File, page: number): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, PHOTO_SEND_PIXELS / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return file;
    }
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `Photo ${page}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/**
 * A drop zone around a native multi-file input (the keyboard and screen-reader path), and on
 * touch screens a camera button that adds one photo at a time. Two or more photos can be kept as
 * one document (INTAKE-9), in the order shown, changed with Move up and Move down. Dropped files
 * replace the chosen ones.
 */
function FilePicker({
  error,
  photos,
  setPhotos,
  workspaceId,
}: {
  error: string | undefined;
  photos: Photo[];
  setPhotos: (update: (current: Photo[]) => Photo[]) => void;
  workspaceId: string;
}) {
  const hintId = useId();
  const errorId = useId();
  const listId = useId();
  const files = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [combine, setCombine] = useState(true);
  const all = [...picked, ...photos.map(({ file }) => ({ name: file.name, size: file.size }))];
  const early = all.length > 0 ? intakeBatchError(all) : null;
  const shown = early ?? error;
  const asPages = combine && photos.length >= 2;

  const read = (input: HTMLInputElement | null): Picked[] =>
    Array.from(input?.files ?? []).map(({ name, size }) => ({ name, size }));
  const sync = () => setPicked(read(files.current));

  // React resets the form after each submit, which empties the file input; the list follows.
  // Photos are kept in state, so a failed try doesn't lose pages already taken.
  useEffect(() => {
    const form = files.current?.form;
    if (!form) return;
    const cleared = () => setPicked([]);
    form.addEventListener("reset", cleared);
    return () => form.removeEventListener("reset", cleared);
  }, []);

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragging(false);
    if (!files.current || e.dataTransfer.files.length === 0) return;
    files.current.files = e.dataTransfer.files;
    sync();
  }

  async function onPhoto() {
    const input = camera.current;
    const taken = Array.from(input?.files ?? []);
    if (input) input.value = "";
    if (taken.length === 0) return;
    setPreparing(true);
    const start = photos.length;
    const shrunk = await Promise.all(taken.map((file, i) => shrinkPhoto(file, start + i + 1)));
    setPhotos((current) => [
      ...current,
      ...shrunk.map((file) => ({ id: crypto.randomUUID(), file })),
    ]);
    setPreparing(false);
  }

  function clear() {
    if (files.current) files.current.value = "";
    sync();
    setPhotos(() => []);
    files.current?.focus();
  }

  function move(id: string, by: -1 | 1) {
    setPhotos((current) =>
      movePage(
        current,
        current.findIndex((p) => p.id === id),
        by,
      ),
    );
  }

  function remove(index: number) {
    setPhotos((current) => current.filter((_, i) => i !== index));
    camera.current?.focus();
  }

  return (
    <div className="space-y-3">
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        data-dragging={dragging || undefined}
        className="flex cursor-pointer flex-col items-center justify-center gap-3 rounded-card border-2 border-dashed border-border-control bg-surface px-4 py-8 text-center transition-colors hover:border-action-secondary has-focus-visible:border-focus has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus data-dragging:border-action-secondary data-dragging:bg-action-secondary-subtle"
      >
        <FileUp aria-hidden="true" className="size-8 text-action-secondary" strokeWidth={1.25} />
        <span className="text-title text-ink">
          <span className="hidden pointer-fine:inline">Drop files here</span>
          <span className="pointer-fine:hidden">Add files</span>
        </span>
        <span aria-hidden="true" className={buttonClasses({ variant: "outline", size: "sm" })}>
          Choose files
        </span>
        <span id={hintId} className="max-w-sm text-body-sm text-ink-muted">
          Brochures, quotes, menus, contracts or receipts: PDF, Word, Excel, CSV, text or photos. Up
          to 10 files and 10 MB at a time.
        </span>
        <input
          ref={files}
          type="file"
          name="files"
          multiple
          accept={INTAKE_ACCEPT}
          aria-label="Choose files"
          aria-describedby={[hintId, shown ? errorId : null].filter(Boolean).join(" ")}
          aria-invalid={shown ? true : undefined}
          className="sr-only"
          onChange={sync}
        />
      </label>
      <div className="space-y-2 pointer-fine:hidden">
        <label
          className={`${buttonClasses({ variant: "outline" })} w-full gap-2 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus`}
        >
          <Camera aria-hidden="true" className="size-5" />
          {photos.length === 0 ? "Take a photo" : "Take another photo"}
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            disabled={preparing || photos.length >= MAX_PHOTO_PAGES}
            data-testid="intake-camera"
            onChange={onPhoto}
          />
        </label>
        <p className="text-body-sm text-ink-muted">
          For a printed brochure, take a photo of each page. They can be kept as one document.
        </p>
        <PhoneShareHint workspaceId={workspaceId} />
      </div>
      <p aria-live="polite" className="sr-only">
        {preparing ? "Preparing the photo…" : ""}
      </p>
      {picked.length > 0 && (
        <ul id={listId} aria-label="Chosen files" className="record-list">
          {picked.map((file, index) => (
            <li
              key={`${file.name}-${index}`}
              className="flex items-baseline justify-between gap-3 px-3 py-2 text-body-md"
            >
              <span className="min-w-0 wrap-anywhere">{file.name || "File"}</span>
              <span className="shrink-0 text-body-sm text-ink-muted">{formatBytes(file.size)}</span>
            </li>
          ))}
        </ul>
      )}
      {photos.length > 0 && (
        <div className="space-y-2">
          <PhotoPages
            items={photos.map(({ id, file }) => ({ id, name: file.name, size: file.size }))}
            asPages={asPages}
            onMove={move}
            onRemove={remove}
          />
          {photos.length >= 2 && <CombineChoice checked={combine} onChange={setCombine} />}
        </div>
      )}
      {all.length > 0 && (
        <Button type="button" variant="quiet" size="sm" onClick={clear} className="gap-1.5">
          <X aria-hidden="true" className="size-4" />
          Clear the files
        </Button>
      )}
      {shown && (
        <p id={errorId} role="alert" className="text-body-md text-danger">
          {shown}
        </p>
      )}
    </div>
  );
}

/**
 * Sharing from another app (INTAKE-9): Android's installed app appears in the Share menu; an
 * iPhone can't share into a web app, so it is pointed to forwarding instead. Shown after mount,
 * since only the browser knows which phone it is.
 */
function PhoneShareHint({ workspaceId }: { workspaceId: string }) {
  const [phone, setPhone] = useState<"iphone" | "android" | null>(null);
  useEffect(() => {
    const ua = navigator.userAgent;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the browser
    setPhone(
      isApplePhone(ua, navigator.maxTouchPoints) ? "iphone" : isAndroid(ua) ? "android" : null,
    );
  }, []);
  if (phone === "iphone") {
    return (
      <p className="text-body-sm text-ink-muted" data-testid="intake-iphone-hint">
        On iPhone, apps can&apos;t share straight into this one. To send an email or its
        attachments, forward it to your wedding&apos;s address.{" "}
        <Link
          href={`/app/${workspaceId}/settings/forwarding`}
          className="font-semibold text-ink underline underline-offset-2"
        >
          Set up forwarding
        </Link>
      </p>
    );
  }
  if (phone === "android") {
    return (
      <p className="text-body-sm text-ink-muted" data-testid="intake-android-hint">
        On Android, install this app from your browser&apos;s menu. It then appears in the Share
        menu of your photos, files and email.
      </p>
    );
  }
  return null;
}
