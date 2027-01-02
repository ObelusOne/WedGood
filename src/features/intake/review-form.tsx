"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  createContext,
  useActionState,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type ReactNode,
  type Ref,
} from "react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MoreDetails } from "@/components/ui/more-details";
import { SegmentedField } from "@/components/ui/segmented-field";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import {
  categoryLabel,
  VENDOR_CATEGORIES,
  type CandidateKind,
} from "@/domain/candidates/categories";
import { formatDateOnly, isDateOnly } from "@/domain/dates/date-only";
import { estimateHeadline, estimateQuote } from "@/domain/intake/estimate";
import { formatMinorDisplay } from "@/domain/money/money";
import {
  INCLUSION_STATUSES,
  inclusionStatusLabel,
  isInclusionStatus,
  NEEDS,
  type InclusionStatus,
  type NeedKey,
} from "@/domain/inclusions/needs";
import {
  DOCUMENT_TYPES,
  emptySavedState,
  factFieldsFor,
  isDocumentType,
  planReview,
  reviewSummary,
  type DocumentType,
  type FactKey,
  type FactValue,
  type FieldPlan,
  type RawInclusion,
  type RawQuote,
  type RawQuoteLine,
  type RawSpace,
  type ReviewInput,
  type ReviewPlan,
  type ReviewRecord,
  type SavedState,
} from "@/domain/intake/review";
import {
  isAnswerKey,
  noneLabel,
  openQuestions,
  questionsText,
  stillToAsk,
  withReadingMissing,
  type AnswerKey,
  type QuestionKey,
  type AskFacts,
  type AskRow,
} from "@/domain/candidates/still-to-ask";
import { GOOD_TO_KNOW_MAX_LENGTH } from "@/domain/inclusions/good-to-know";
import { lineSummary } from "@/domain/intake/line-summary";
import type { Prefill, PrefillSource } from "@/domain/intake/prefill";
import { COST_MODES } from "@/domain/proposals/input";
import { useHighlight } from "./highlight";
import { CopyQuestionsButton } from "@/features/discover/still-to-ask-controls";
import type { IntakeRecordOption, ReviewRecordState } from "@/server/intake/queries";
import { applyIntakeReview, type ReviewActionState } from "@/server/intake/review-actions";

export type ReviewSaved = SavedState & {
  id: string;
  version: number;
  commitmentId: string | null;
  ask: ReviewRecordState["ask"];
};

type AnswerInput = { answer: string; notCharged: boolean };

// ---------------------------------------------------------------- where a value came from (INTAKE-6)

type SourcesValue = { sources: Record<string, PrefillSource>; partLabels: Record<number, string> };
const SourcesContext = createContext<SourcesValue>({ sources: {}, partLabels: {} });

function whereIn(source: PrefillSource, labels: Record<number, string>): string {
  const label = labels[source.part] ?? `part ${source.part}`;
  const lower = label.charAt(0).toLowerCase() + label.slice(1);
  return source.cell ? `${lower}, ${source.cell}` : lower;
}

/** Where a field's value came from, while it still holds what the file gave; null otherwise. */
function useFindSource() {
  const { sources, partLabels } = useContext(SourcesContext);
  return (path: string, value: string) => {
    const source = sources[path];
    if (!source || value.trim() !== source.filled.trim()) return null;
    return { source, where: whereIn(source, partLabels) };
  };
}

/** "From page 2" (shows and marks the words), "Seen on page 1, check it" or "Worked out, check it". */
function SourceNote({ found }: { found: { source: PrefillSource; where: string } }) {
  const { show } = useHighlight();
  const { source, where } = found;
  if (source.status === "seen")
    return (
      <span className="text-ink-muted">
        Seen {where.startsWith("page") ? "on" : "in"} {where}, check it.
      </span>
    );
  return (
    <>
      {source.status === "worked_out" && (
        <span className="text-ink-muted">Worked out, check it. </span>
      )}
      <button
        type="button"
        className="inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4"
        onClick={() => show({ part: source.part, quote: source.quote, cell: source.cell })}
      >
        From {where}
      </button>
    </>
  );
}

/**
 * Under a field filled from the file: where its value came from (see `SourceNote`). Its 44px target
 * reaches into the space around it (give the field above it an 8px gap) rather than adding a tall
 * line under every field.
 */
function FromFile({ path, value }: { path: string; value: string }) {
  const found = useFindSource()(path, value);
  if (!found) return null;
  return (
    <p className="-my-2 text-body-sm" data-testid="from-file">
      <SourceNote found={found} />
    </p>
  );
}

const EMPTY_LINE: RawQuoteLine = {
  description: "",
  costMode: "fixed",
  amount: "",
  quantity: "",
  minQty: "",
  ratePercent: "",
  includedIn: "",
  requirement: "required",
  percentBase: "no",
  need: "",
  evidence: "",
};
const emptyQuote = (title = ""): RawQuote => ({
  title,
  validUntil: "",
  notes: "",
  lines: [{ ...EMPTY_LINE }],
});

const display = (value: FactValue | null) =>
  value === null
    ? ""
    : typeof value === "number"
      ? value.toLocaleString("en-US")
      : value.replace(/^https?:\/\//, "").replace(/\/$/, "");

function parseRecordParam(value: string, saved: ReviewSaved | null): ReviewRecord | null {
  if (value === "none") return { mode: "none" };
  if (value === "new:venue" || value === "new:vendor") return null;
  if (value.startsWith("saved:") && saved) return { mode: "saved", id: saved.id };
  return null;
}

/**
 * The review screen's form (INTAKE-3): what the file is, whose it is, and the details typed from it.
 * Nothing is saved until the summary is checked and saved. Changing whose it is reloads the page
 * with that record's saved values; everything else stays on this screen, including after a refused
 * save, so nothing typed is lost.
 */
export function ReviewForm({
  workspaceId,
  itemId,
  itemVersion,
  currency,
  recordParam,
  saved,
  records,
  initialType,
  canSave,
  documentTitle,
  weddingDate,
  prefill = null,
  partLabels = {},
  nextHref = null,
  waitingAfter = 0,
  guestCount = null,
  returnToIncluded = false,
}: {
  workspaceId: string;
  itemId: string;
  itemVersion: number;
  currency: string;
  /** `saved:<id>`, `new:venue`, `new:vendor`, `none`, or "" before it is chosen. */
  recordParam: string;
  saved: ReviewSaved | null;
  records: readonly IntakeRecordOption[];
  initialType: DocumentType | "";
  canSave: boolean;
  documentTitle: string;
  /** The wedding's date, which the Still to ask date question names; null when not set. */
  weddingDate: string | null;
  /** What a reading fills in (INTAKE-6); null when the file wasn't read. */
  prefill?: Prefill | null;
  /** Each part's label by its number, for "From page 2". */
  partLabels?: Record<number, string>;
  /** The next file waiting under To check, opened after a save that hands over to nothing else. */
  nextHref?: string | null;
  /** How many other files are waiting besides this one. */
  waitingAfter?: number;
  /** The wedding's guest count, which a quote's estimate is for; null when not set. */
  guestCount?: number | null;
  /** Opened from a record's What's included tab: a save goes back to that tab, not the next file. */
  returnToIncluded?: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [navigating, startNavigation] = useTransition();
  const guessed = prefill !== null && prefill.record.param === recordParam;
  const [type, setType] = useState<DocumentType | "">(initialType || (prefill?.type ?? ""));
  const [newName, setNewName] = useState(guessed ? prefill.record.newName : "");
  const [newCategory, setNewCategory] = useState(guessed ? prefill.record.newCategory : "");
  const [facts, setFacts] = useState<Partial<Record<FactKey, string>>>(prefill?.facts ?? {});
  const [spaces, setSpaces] = useState<RawSpace[]>(prefill?.spaces ?? []);
  const [inclusions, setInclusions] = useState<
    Partial<Record<NeedKey, { status: string; note: string }>>
  >(prefill?.inclusions ?? {});
  const [quotes, setQuotes] = useState<RawQuote[]>(
    prefill && prefill.quotes.length > 0 ? prefill.quotes : [emptyQuote()],
  );
  const [answers, setAnswers] = useState<Partial<Record<AnswerKey, AnswerInput>>>(() =>
    Object.fromEntries(
      Object.entries(prefill?.answers ?? {}).map(([k, answer]) => [
        k,
        { answer, notCharged: false },
      ]),
    ),
  );
  const [goodToKnow, setGoodToKnow] = useState<GoodToKnowLine[]>(() =>
    (prefill?.goodToKnow ?? []).map((body, i) => ({
      key: `file-${i}`,
      body,
      source: prefill?.sources[`goodToKnow.${i}`] ?? null,
    })),
  );
  const [useFile, setUseFile] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  // A read file opens as the card; "Fix something" opens the fields, "Done fixing" goes back.
  const [view, setView] = useState<"card" | "fields">(() =>
    prefill !== null && CARD_TYPES.has(initialType || prefill.type) && recordParam !== ""
      ? "card"
      : "fields",
  );
  const fixButton = useRef<HTMLButtonElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  const viewFocus = useRef<"fields" | "card" | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const summaryHeading = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const newKind: CandidateKind | null =
    recordParam === "new:venue" ? "venue" : recordParam === "new:vendor" ? "vendor" : null;
  const record: ReviewRecord | null = newKind
    ? {
        mode: "new",
        kind: newKind,
        category: newKind === "venue" ? "venue" : newCategory,
        name: newName,
      }
    : parseRecordParam(recordParam, saved);
  /** The record's name and kind, for the toast after a save ("Saved to …", "Open venue"). */
  const savedName =
    newKind !== null
      ? newName.trim() || null
      : (records.find((r) => `saved:${r.id}` === recordParam)?.name ?? null);
  const savedKind: CandidateKind | null =
    newKind ?? records.find((r) => `saved:${r.id}` === recordParam)?.kind ?? null;
  const state: SavedState | null = newKind
    ? emptySavedState(newKind, newName, newCategory || "other")
    : saved;
  const openAnswerKeys = new Set<string>(
    state
      ? stillToAsk(askFacts(state, saved?.ask ?? null, weddingDate))
          .filter((r) => r.closed === null && isAnswerKey(r.key))
          .map((r) => r.key)
      : [],
  );

  const input: ReviewInput | null =
    type && record
      ? {
          type,
          record,
          facts,
          spaces,
          inclusions: Object.entries(inclusions).map(([need, v]): RawInclusion => {
            const source = prefill?.sources[`inclusions.${need}`];
            const status = v?.status ?? "";
            return {
              need,
              status,
              note: v?.note ?? "",
              ...(source &&
                status !== "" &&
                status === source.filled && { evidence: source.quote }),
            };
          }),
          quotes,
          // Only questions still open on this record: a reading's answer never meets a saved one.
          answers: Object.entries(answers)
            .filter(([question]) => state === null || openAnswerKeys.has(question))
            .map(([question, v]) => ({
              question,
              answer: v?.answer ?? "",
              notCharged: v?.notCharged ?? false,
            })),
          goodToKnow: goodToKnow.map((g) => ({
            body: g.body,
            ...(g.source &&
              g.body.trim() === g.source.filled.trim() && { evidence: g.source.quote }),
          })),
          useFile,
        }
      : null;
  const result = input ? planReview(input, state, currency) : null;
  const plan = result?.ok ? result.plan : null;

  const [actionState, formAction, pending] = useActionState(
    async (prev: ReviewActionState, form: FormData) => {
      const next = await applyIntakeReview(prev, form);
      if (next.status === "ok") {
        // A contract or receipt goes on to its booking or payment. Anything else opens the next file
        // waiting, like an inbox, and the toast keeps a way to the record it was saved to.
        const recordHref = next.recordHref;
        // Opened from What's included: back to the tab of the record it was saved to.
        if (!next.handover && returnToIncluded && recordHref) {
          toast({ message: next.message });
          router.push(`${recordHref}?tab=included`);
          return next;
        }
        const onward = !next.handover && nextHref !== null;
        toast({
          message: onward && savedName ? `Saved to ${savedName}. The item is done.` : next.message,
          ...(onward &&
            recordHref && {
              action: {
                label: `Open ${savedKind ?? "record"}`,
                run: async () => router.push(recordHref),
              },
            }),
        });
        router.push(onward ? nextHref : next.href);
      }
      return next;
    },
    { status: "idle" } as ReviewActionState,
  );
  const serverErrors = actionState.status === "error" ? actionState.errors : {};
  const clientErrors = showErrors && result && !result.ok ? result.errors : {};
  const errors: Record<string, string> = { ...clientErrors, ...serverErrors };
  const err = (path: string) => errors[path];

  // Any edit after the summary is shown goes back to editing, so the summary always matches.
  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setConfirming(false);
      set(value);
    };

  useEffect(() => {
    if (confirming) summaryHeading.current?.focus();
  }, [confirming]);

  // A long summary scrolls inside the pinned bar; only then is it a stop for the keyboard.
  const changesRef = useRef<HTMLDivElement>(null);
  const [changesScroll, setChangesScroll] = useState(false);
  useEffect(() => {
    const el = changesRef.current;
    if (!confirming || !el) return;
    const check = () => setChangesScroll(el.scrollHeight > el.clientHeight + 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [confirming]);

  function chooseRecord(value: string) {
    const params = new URLSearchParams();
    if (value) params.set("record", value);
    if (type) params.set("type", type);
    if (returnToIncluded) params.set("from", "included");
    startNavigation(() => router.replace(`?${params.toString()}`, { scroll: false }));
  }

  function review() {
    setShowErrors(true);
    if (result?.ok) {
      setConfirming(true);
      return;
    }
    // Something to put right: it is in the fields.
    setView("fields");
    // Focus the first field with an error once it renders.
    requestAnimationFrame(() => {
      const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      field?.closest("details")?.setAttribute("open", "");
      field?.focus();
    });
  }

  const toggleUseFile = (choiceKey: string, value: string) =>
    edit(setUseFile)(
      value === "file"
        ? [...useFile.filter((k) => k !== choiceKey), choiceKey]
        : useFile.filter((k) => k !== choiceKey),
    );

  const typeHint = type ? DOCUMENT_TYPES.find((t) => t.value === type)?.hint : undefined;
  const venues = records.filter((r) => r.kind === "venue");
  const vendors = records.filter((r) => r.kind === "vendor");
  const recordError = err("record");
  const cardAvailable =
    prefill !== null && type !== "" && CARD_TYPES.has(type) && record !== null && state !== null;
  const showCard = cardAvailable && view === "card";
  useEffect(() => {
    if (viewFocus.current === "fields" && view === "fields")
      formRef.current?.querySelector<HTMLElement>("select")?.focus();
    if (viewFocus.current === "card" && view === "card") fixButton.current?.focus();
    viewFocus.current = null;
  }, [view]);
  const cardWord = state
    ? state.kind === "venue"
      ? "venue"
      : state.category && state.category !== "other"
        ? categoryLabel(state.category).toLocaleLowerCase("en-US")
        : "vendor"
    : "";
  const cardBadge =
    record?.mode === "new"
      ? { tone: "confirmed" as const, text: `New ${cardWord}` }
      : { tone: "info" as const, text: `Adds to your saved ${cardWord}` };

  // What opens after the save, said on the button and beside it (the server decides the same way).
  const handoverTo: "booking" | "payment" | null =
    record === null || record.mode === "none"
      ? null
      : type === "contract"
        ? "booking"
        : type === "receipt"
          ? saved?.commitmentId
            ? "payment"
            : "booking"
          : null;
  const saveLabel =
    handoverTo === "booking"
      ? "Save and record the booking"
      : handoverTo === "payment"
        ? "Save and record the payment"
        : nextHref && !returnToIncluded
          ? "Save and next"
          : "Save";
  const afterSave =
    handoverTo === "booking"
      ? "After saving: Record a booking, to check and confirm."
      : handoverTo === "payment"
        ? "After saving: Record a payment, to check and confirm."
        : returnToIncluded
          ? "After saving: back to What's included."
          : nextHref
            ? `After saving: the next file (${waitingAfter} more waiting).`
            : "This is the last file waiting.";

  const sourcesValue: SourcesValue = { sources: prefill?.sources ?? {}, partLabels };
  return (
    <SourcesContext.Provider value={sourcesValue}>
      <form
        ref={formRef}
        action={formAction}
        noValidate
        className="space-y-8"
        data-testid="review-form"
      >
        <input type="hidden" name="workspaceId" value={workspaceId} />
        <input type="hidden" name="itemId" value={itemId} />
        <input type="hidden" name="itemVersion" value={itemVersion} />
        <input
          type="hidden"
          name="recordVersion"
          value={record?.mode === "saved" && saved ? saved.version : ""}
        />
        <input type="hidden" name="idempotencyKey" value={key} />
        <input type="hidden" name="review" value={input ? JSON.stringify(input) : ""} />

        {showCard && prefill && record && type && (
          <ReviewCard
            type={type}
            name={savedName ?? (newKind === "venue" ? "A new venue" : "A new vendor")}
            badge={cardBadge}
            quotes={type === "quote" ? quotes.slice(0, 1) : quotes}
            plan={plan}
            facts={facts}
            factPlans={plan?.facts ?? []}
            spaces={spaces}
            spacePlans={plan?.spaces ?? []}
            inclusions={inclusions}
            inclusionPlans={plan?.inclusions ?? []}
            goodToKnow={goodToKnow}
            prefill={prefill}
            guestCount={guestCount}
            currency={currency}
            settingsHref={`/app/${workspaceId}/settings/event`}
            useFile={useFile}
            onChoose={toggleUseFile}
            fixRef={fixButton}
            onFix={() => {
              viewFocus.current = "fields";
              setView("fields");
            }}
          />
        )}
        <section aria-labelledby="review-about" className="space-y-5" hidden={showCard}>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <h2 id="review-about" className="text-title font-semibold">
              About this file
            </h2>
            {cardAvailable && (
              <Button
                ref={doneButton}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  viewFocus.current = "card";
                  setView("card");
                }}
              >
                Done fixing
              </Button>
            )}
          </div>
          <SelectField
            label="What is it?"
            value={type}
            hint={
              prefill && type === prefill.type
                ? `Read from the file: ${prefill.typeReason}`
                : typeHint
            }
            onChange={(e) => edit(setType)(isDocumentType(e.target.value) ? e.target.value : "")}
          >
            <option value="">Choose one</option>
            {DOCUMENT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Whose is it?"
            value={recordParam}
            error={recordError}
            hint={
              navigating
                ? "Loading its saved details…"
                : guessed
                  ? `Read from the file: ${prefill.record.reason}`
                  : undefined
            }
            onChange={(e) => chooseRecord(e.target.value)}
          >
            <option value="">Choose one</option>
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
            <optgroup label="Someone new">
              <option value="new:venue">A new venue</option>
              <option value="new:vendor">A new vendor</option>
            </optgroup>
            <option value="none">No one in particular</option>
          </SelectField>
          {newKind && (
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField
                label={newKind === "venue" ? "Venue name" : "Vendor name"}
                value={newName}
                maxLength={160}
                autoComplete="off"
                error={err("record.name")}
                onChange={(e) => edit(setNewName)(e.target.value)}
              />
              {newKind === "vendor" && (
                <SelectField
                  label="What kind of vendor?"
                  value={newCategory}
                  error={err("record.category")}
                  onChange={(e) => edit(setNewCategory)(e.target.value)}
                >
                  <option value="">Choose one</option>
                  {VENDOR_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </SelectField>
              )}
            </div>
          )}
        </section>

        {!type || !record ? (
          <p className="text-body-md text-ink-muted" data-testid="review-waiting">
            Answer both questions to see what you can enter from this file.
          </p>
        ) : (
          <>
            {!showCard && type === "brochure" && state && (
              <>
                <FactsSection
                  kind={state.kind}
                  plans={plan?.facts ?? []}
                  saved={state.facts}
                  values={facts}
                  errors={errors}
                  onChange={(k, v) => edit(setFacts)({ ...facts, [k]: v })}
                  useFile={useFile}
                  onChoose={toggleUseFile}
                  foldEmpty={prefill !== null && Object.values(prefill.facts).some(Boolean)}
                />
                {state.kind === "venue" && (
                  <SpacesSection
                    saved={state.spaces}
                    rows={spaces}
                    plans={plan?.spaces ?? []}
                    errors={errors}
                    onChange={edit(setSpaces)}
                    useFile={useFile}
                    onChoose={toggleUseFile}
                  />
                )}
                <IncludedSection
                  saved={state.inclusions}
                  values={inclusions}
                  plans={plan?.inclusions ?? []}
                  errors={errors}
                  onChange={(need, v) => edit(setInclusions)({ ...inclusions, [need]: v })}
                  useFile={useFile}
                  onChoose={toggleUseFile}
                />
              </>
            )}
            {!showCard && (type === "quote" || type === "package_menu") && (
              <QuotesSection
                packageMenu={type === "package_menu"}
                quotes={type === "quote" ? quotes.slice(0, 1) : quotes}
                currency={currency}
                errors={errors}
                onChange={edit(setQuotes)}
              />
            )}
            {!showCard &&
              state &&
              record.mode !== "none" &&
              (type === "brochure" || type === "quote" || type === "package_menu") && (
                <GoodToKnowEditor
                  lines={goodToKnow}
                  errors={errors}
                  onChange={edit(setGoodToKnow)}
                />
              )}
            {!showCard &&
              prefill &&
              type === prefill.type &&
              (type === "contract" || type === "receipt") &&
              (prefill.terms.length > 0 ||
                prefill.termsFlags.length > 0 ||
                (prefill.contract !== null && prefill.contract.signature !== "not_said")) && (
                <TermsFromFile
                  type={type}
                  terms={prefill.terms}
                  flags={prefill.termsFlags}
                  signature={prefill.contract?.signature ?? "not_said"}
                />
              )}
            {state && record.mode !== "none" && (
              <StillToAskSection
                name={record.mode === "new" ? newName.trim() || "them" : state.name}
                before={withReadingMissing(
                  stillToAsk(askFacts(state, saved?.ask ?? null, weddingDate)),
                  prefill?.missing ?? [],
                  state.category,
                  weddingDate,
                )}
                after={withReadingMissing(
                  stillToAsk(askFacts(state, saved?.ask ?? null, weddingDate, plan)),
                  prefill?.missing ?? ([] as QuestionKey[]),
                  state.category,
                  weddingDate,
                )}
                values={answers}
                errors={errors}
                onChange={(key, v) => edit(setAnswers)({ ...answers, [key]: v })}
              />
            )}
            {(type === "contract" || type === "receipt" || type === "other") && (
              <p className="text-body-md" data-testid="review-keep-note">
                {type === "contract"
                  ? prefill?.contract
                    ? "Saving keeps the contract with the record, then opens Record a booking with these figures filled in. Nothing is booked until you check them and confirm there."
                    : "Saving keeps the contract with the record, then opens Record a booking so you can enter the total and payments from it. Nothing is booked until you confirm there."
                  : type === "receipt"
                    ? prefill?.receipt
                      ? "Saving keeps the receipt with the record, then opens Record a payment on its booking with these details filled in. Nothing is recorded until you check them and confirm there."
                      : "Saving keeps the receipt with the record, then opens Record a payment on its booking. Nothing is recorded until you confirm there."
                    : record.mode === "none"
                      ? "Saving marks this item as done. The file stays in your private documents."
                      : "Saving keeps the file with the record and marks this item as done."}
              </p>
            )}

            {!canSave ? (
              <p className="border-t border-border-hairline pt-6 text-body-md text-ink-muted">
                Only members who manage vendors can save details from a file. You can still read it
                here.
              </p>
            ) : (
              <div
                role="region"
                aria-label="Save"
                data-sticky-bar
                data-testid="review-save-bar"
                className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 space-y-3 rounded-card border border-border-hairline bg-surface p-3 shadow-ambient-md sm:p-4 lg:bottom-4 print:hidden"
              >
                {confirming && plan ? (
                  <section
                    aria-labelledby="review-summary"
                    className="space-y-3"
                    data-testid="review-summary"
                  >
                    <h2
                      id="review-summary"
                      ref={summaryHeading}
                      tabIndex={-1}
                      className="text-title font-semibold"
                    >
                      What this save does
                    </h2>
                    <div
                      ref={changesRef}
                      {...(changesScroll && {
                        role: "region",
                        "aria-label": "The changes",
                        tabIndex: 0,
                      })}
                      className="max-h-[40vh] overflow-y-auto rounded-control"
                    >
                      <ul className="list-disc space-y-1.5 pl-5 text-body-md">
                        {reviewSummary(plan, { hasBooking: !!saved?.commitmentId }).map(
                          (line, i) => (
                            <li
                              key={i}
                              className={line.tone === "kept" ? "text-ink-muted" : undefined}
                            >
                              {line.text}
                            </li>
                          ),
                        )}
                      </ul>
                    </div>
                    <p className="text-body-sm text-ink-muted">{afterSave}</p>
                    <div className="flex flex-wrap gap-3">
                      <Button type="submit" disabled={pending}>
                        {pending ? "Saving…" : saveLabel}
                      </Button>
                      <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
                        Back to editing
                      </Button>
                    </div>
                  </section>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <div className="min-w-0 flex-1 basis-48 space-y-0.5">
                      <p className="hidden text-body-md font-semibold sm:block">
                        Nothing is saved yet.
                      </p>
                      <p className="text-body-sm text-ink-muted">{afterSave}</p>
                    </div>
                    <Button type="button" onClick={review} className="w-full sm:w-auto">
                      Review and save
                    </Button>
                  </div>
                )}
                <div aria-live="polite" className="space-y-2">
                  {actionState.status === "error" && (
                    <>
                      <p role="alert" className="text-body-md text-danger">
                        {actionState.message}
                      </p>
                      {actionState.stale && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setConfirming(false);
                            router.refresh();
                          }}
                        >
                          Compare with the latest
                        </Button>
                      )}
                    </>
                  )}
                  {showErrors && result && !result.ok && !confirming && (
                    <p className="text-body-md text-danger">{result.message}</p>
                  )}
                </div>
                <p className="sr-only">Saving from {documentTitle}.</p>
              </div>
            )}
          </>
        )}
      </form>
    </SourcesContext.Provider>
  );
}

// ---------------------------------------------------------------- the card (ADR-082 amendment)

/** Types a read file opens as a card for; anything else opens the fields directly. */
const CARD_TYPES: ReadonlySet<DocumentType> = new Set([
  "brochure",
  "quote",
  "package_menu",
  "contract",
  "receipt",
]);

const shortDate = (iso: string) => (isDateOnly(iso) ? formatDateOnly(iso) : iso);

/** A titled part of the card. */
function CardPart({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-2 border-t border-border-hairline pt-4">
      <h3 id={id} className="text-label-lg font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A value with where the file says it, inline. */
function Sourced({ path, value, children }: { path: string; value: string; children: ReactNode }) {
  const found = useFindSource()(path, value);
  return (
    <p className="flex flex-wrap items-center gap-x-3 text-body-md">
      <span className="min-w-0 wrap-anywhere">{children}</span>
      {found && (
        <span className="-my-2.5 text-body-sm">
          <SourceNote found={found} />
        </span>
      )}
    </p>
  );
}

/** What a status means for the couple, when the file adds no note (the tab's own hints). */
const INCLUSION_PLAIN: Record<InclusionStatus, string> = {
  included: "Comes with them at no extra cost",
  extra: "They offer it for an added price",
  must_use: "You have to use theirs, not bring your own",
  not_offered: "You'd need someone else",
};

const INCLUSION_TONES: Record<InclusionStatus, BadgeTone> = {
  included: "confirmed",
  extra: "pending",
  must_use: "info",
  not_offered: "neutral",
};

/**
 * A read file as a card (ADR-082 amendment): what it means for the wedding first (an estimate for
 * its guests, whether it fits, what's included and what's good to know), each with where the file
 * says it; "Fix something" opens the fields. Built from the same entries the fields hold, so the card
 * and the save always agree. Values that differ from the record's saved ones are choices here too.
 */
function ReviewCard({
  type,
  name,
  badge,
  quotes,
  plan,
  facts,
  factPlans,
  spaces,
  spacePlans,
  inclusions,
  inclusionPlans,
  goodToKnow,
  prefill,
  guestCount,
  currency,
  settingsHref,
  useFile,
  onChoose,
  fixRef,
  onFix,
}: {
  type: DocumentType;
  name: string;
  badge: { tone: BadgeTone; text: string };
  quotes: RawQuote[];
  plan: ReviewPlan | null;
  facts: Partial<Record<FactKey, string>>;
  factPlans: ReviewPlan["facts"];
  spaces: RawSpace[];
  spacePlans: ReviewPlan["spaces"];
  inclusions: Partial<Record<NeedKey, { status: string; note: string }>>;
  inclusionPlans: ReviewPlan["inclusions"];
  goodToKnow: GoodToKnowLine[];
  prefill: Prefill;
  guestCount: number | null;
  currency: string;
  settingsHref: string;
  useFile: readonly string[];
  onChoose: (key: string, value: string) => void;
  fixRef: Ref<HTMLButtonElement>;
  onFix: () => void;
}) {
  const findSource = useFindSource();
  const quotePlans = plan?.quotes ?? [];
  const what =
    type === "quote"
      ? [
          quotes[0]?.title.trim() || "A quote",
          quotes[0]?.validUntil ? `good until ${shortDate(quotes[0].validUntil)}` : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : type === "package_menu"
        ? [
            `${quotes.length} ${quotes.length === 1 ? "package" : "packages"}`,
            quotes[0]?.validUntil ? `good until ${shortDate(quotes[0].validUntil)}` : null,
          ]
            .filter(Boolean)
            .join(" · ")
        : type === "brochure"
          ? "A brochure"
          : type === "contract"
            ? "A contract"
            : "A receipt";
  const forGuests =
    guestCount !== null ? `for your ${guestCount.toLocaleString("en-US")} guests` : "";
  const estimate =
    type === "quote" && quotePlans[0]
      ? estimateQuote(quotePlans[0].lines, guestCount, currency)
      : null;
  // The raw line a planned line came from, for its source (blank lines are skipped by the plan).
  const rawIndex = (description: string, taken: Set<number>) => {
    const i = (quotes[0]?.lines ?? []).findIndex(
      (l, j) => !taken.has(j) && (l.description ?? "").trim() === description,
    );
    if (i >= 0) taken.add(i);
    return i;
  };
  const seated = facts.seatedCapacity?.trim() ?? "";
  const most = facts.maxGuests?.trim() ?? "";
  const capacity = Number(seated || most);
  const fit =
    guestCount !== null && Number.isFinite(capacity) && capacity > 0
      ? capacity >= guestCount
        ? { tone: "confirmed" as const, text: `Fits your ${guestCount.toLocaleString("en-US")}` }
        : {
            tone: "pending" as const,
            text: `Fewer than your ${guestCount.toLocaleString("en-US")}`,
          }
      : null;
  const factConflicts = factPlans.filter(
    (f) => f.plan.outcome === "conflict" || f.plan.outcome === "replace",
  );
  const filledNeeds = NEEDS.filter((n) => (inclusions[n.key]?.status ?? "") !== "");
  const contact = (
    ["contactWebsite", "generalEmail", "contactName", "contactEmail"] as const
  ).filter((k) => (facts[k] ?? "").trim() !== "");
  const lines = goodToKnow.filter((g) => g.body.trim() !== "");
  return (
    <article
      aria-labelledby="review-card"
      className="space-y-4 rounded-card border border-border-hairline bg-surface p-4 sm:p-5"
      data-testid="review-card"
    >
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <Badge tone={badge.tone}>{badge.text}</Badge>
          <Button ref={fixRef} type="button" variant="outline" size="sm" onClick={onFix}>
            Fix something
          </Button>
        </div>
        <h2 id="review-card" className="text-title font-semibold wrap-anywhere">
          {name}
        </h2>
        <p className="text-body-sm text-ink-muted wrap-anywhere">{what}</p>
      </div>

      {estimate && (
        <section
          aria-labelledby="review-estimate"
          className="space-y-3 rounded-card bg-surface-sunken p-4"
          data-testid="review-estimate"
        >
          <div className="space-y-1">
            <h3 id="review-estimate" className="text-figure">
              {estimateHeadline(estimate, currency)}{" "}
              {forGuests && <span className="text-body-md font-normal">{forGuests}</span>}
            </h3>
            <p className="text-body-sm text-ink-muted">
              An estimate from the file, not a booking.
              {!estimate.complete && " Some costs aren't known yet, so it's at least this."}
              {estimate.optionalMinor > 0 &&
                ` Optional add-ons come to ${formatMinorDisplay(estimate.optionalMinor, currency)} more.`}
            </p>
            {guestCount === null && (
              <p className="text-body-sm">
                <a
                  href={settingsHref}
                  className="font-semibold text-action-emphasis underline underline-offset-4"
                >
                  Add your guest count
                </a>{" "}
                to see per-guest costs for your wedding.
              </p>
            )}
          </div>
          <MoreDetails label="How it adds up" summary="" className="bg-surface">
            <ul className="divide-y divide-border-hairline" data-testid="review-adds-up">
              {(() => {
                const taken = new Set<number>();
                return estimate.lines.map((l, i) => {
                  const at = rawIndex(l.description, taken);
                  const raw = at >= 0 ? quotes[0]!.lines[at]! : null;
                  const source =
                    raw &&
                    (["amount", "ratePercent", "minQty", "quantity", "description"] as const)
                      .map((f) => findSource(`quotes.0.lines.${at}.${f}`, raw[f] ?? ""))
                      .find((s) => s !== null);
                  return (
                    <li key={i} className="flex flex-wrap items-start justify-between gap-x-4 py-2">
                      <div className="min-w-0">
                        <p className="text-body-md font-semibold wrap-anywhere">
                          {l.description}
                          {!l.required && (
                            <span className="font-normal text-ink-muted"> (optional)</span>
                          )}
                        </p>
                        <p className="flex flex-wrap items-center gap-x-3 text-body-sm text-ink-muted">
                          {l.how && <span>{l.how}</span>}
                          {source && (
                            <span className="-my-2.5">
                              <SourceNote found={source} />
                            </span>
                          )}
                        </p>
                      </div>
                      <p className="text-body-md font-semibold">
                        {l.amountMinor === null
                          ? "Not known yet"
                          : formatMinorDisplay(l.amountMinor, currency)}
                      </p>
                    </li>
                  );
                });
              })()}
            </ul>
          </MoreDetails>
        </section>
      )}

      {type === "package_menu" && quotePlans.length > 0 && (
        <section aria-labelledby="review-packages" className="space-y-2">
          <h3 id="review-packages" className="text-label-lg font-semibold">
            {quotePlans.length} {quotePlans.length === 1 ? "package" : "packages"}
            {forGuests ? `, ${forGuests}` : ""}
          </h3>
          <ul className="grid gap-3 sm:grid-cols-2" data-testid="review-packages">
            {quotePlans.map((q, i) => {
              const e = estimateQuote(q.lines, guestCount, currency);
              const perGuest =
                q.lines.length === 1 && q.lines[0]!.costMode === "per_guest" ? q.lines[0]! : null;
              return (
                <li key={i} className="space-y-1 rounded-card bg-surface-sunken p-4">
                  <p className="text-label-lg font-semibold wrap-anywhere">{q.title}</p>
                  <p className="text-title">{estimateHeadline(e, currency)}</p>
                  {perGuest && perGuest.amountMinor !== null && (
                    <p className="text-body-sm text-ink-muted">
                      {formatMinorDisplay(perGuest.amountMinor, currency)} a guest
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-body-sm text-ink-muted">
            Each package is its own quote to compare; they are never added together.
          </p>
        </section>
      )}

      {type === "brochure" && (seated || most || facts.pricingDisplay?.trim()) && (
        <dl
          className="divide-y divide-border-hairline border-t border-border-hairline"
          data-testid="review-glance"
        >
          {(seated || most) && (
            <div className="grid gap-x-4 gap-y-0.5 py-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
              <dt className="text-body-sm text-ink-muted">Fits</dt>
              <dd className="space-y-0.5">
                <Sourced
                  path={seated ? "facts.seatedCapacity" : "facts.maxGuests"}
                  value={seated || most}
                >
                  <span className="font-semibold">
                    {seated ? `${seated} seated` : `Up to ${most} guests`}
                    {seated && most ? `, up to ${most} guests` : ""}
                  </span>
                </Sourced>
                {fit && (
                  <Badge sentence tone={fit.tone}>
                    {fit.text}
                  </Badge>
                )}
              </dd>
            </div>
          )}
          {facts.pricingDisplay?.trim() && (
            <div className="grid gap-x-4 gap-y-0.5 py-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
              <dt className="text-body-sm text-ink-muted">Price shown</dt>
              <dd>
                <Sourced path="facts.pricingDisplay" value={facts.pricingDisplay}>
                  <span className="font-semibold">{facts.pricingDisplay}</span>
                </Sourced>
              </dd>
            </div>
          )}
        </dl>
      )}

      {factConflicts.length > 0 && (
        <div className="space-y-3" data-testid="review-card-conflicts">
          {factConflicts.map((f) => (
            <ConflictChoice
              key={f.key}
              choiceKey={`fact:${f.key}`}
              label={f.label}
              plan={f.plan}
              useFile={useFile}
              onChoose={onChoose}
            />
          ))}
        </div>
      )}

      {type === "brochure" && spaces.some((s) => s.name.trim() !== "") && (
        <CardPart id="review-card-spaces" title="Spaces">
          <ul className="space-y-1">
            {spaces.map((s, i) =>
              s.name.trim() === "" ? null : (
                <li key={i}>
                  <Sourced path={`spaces.${i}.name`} value={s.name}>
                    <span className="font-semibold">{s.name}</span>
                    {[s.seated && `${s.seated} seated`, s.standing && `${s.standing} standing`]
                      .filter(Boolean)
                      .join(", ")
                      .replace(/^/, s.seated || s.standing ? ": " : "")}
                  </Sourced>
                  {spacePlans
                    .filter((p) => p.index === i && p.match)
                    .flatMap((p) => [
                      <ConflictChoice
                        key="seated"
                        choiceKey={`space:${p.match!.id}:seated`}
                        label={`${p.match!.name} seated`}
                        plan={p.seated}
                        useFile={useFile}
                        onChoose={onChoose}
                      />,
                      <ConflictChoice
                        key="standing"
                        choiceKey={`space:${p.match!.id}:standing`}
                        label={`${p.match!.name} standing`}
                        plan={p.standing}
                        useFile={useFile}
                        onChoose={onChoose}
                      />,
                    ])}
                </li>
              ),
            )}
          </ul>
        </CardPart>
      )}

      {((type === "brochure" && filledNeeds.length > 0) || lines.length > 0) && (
        <CardPart id="review-card-included" title="What's included">
          {type === "brochure" && filledNeeds.length > 0 && (
            <ul className="space-y-2" data-testid="review-card-needs">
              {filledNeeds.map((n) => {
                const v = inclusions[n.key]!;
                const status = v.status as InclusionStatus;
                const p = inclusionPlans.find((x) => x.need === n.key);
                const choiceKey = `need:${n.key}`;
                return (
                  <li key={n.key} className="space-y-1">
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-body-md font-semibold">{n.label}</span>
                      {isInclusionStatus(status) && (
                        <Badge tone={INCLUSION_TONES[status]}>{inclusionStatusLabel(status)}</Badge>
                      )}
                    </p>
                    <Sourced path={`inclusions.${n.key}`} value={v.status}>
                      {v.note.trim()
                        ? v.note
                        : isInclusionStatus(status)
                          ? INCLUSION_PLAIN[status]
                          : n.hint}
                    </Sourced>
                    {p?.saved && (p.outcome === "conflict" || p.outcome === "replace") && (
                      <SegmentedField
                        key={`${choiceKey}-${useFile.includes(choiceKey)}`}
                        label={`${n.label}: saved ${inclusionStatusLabel(p.saved.status)}, the file says ${inclusionStatusLabel(p.status)}`}
                        name={`card-choice-${choiceKey}`}
                        defaultValue={useFile.includes(choiceKey) ? "file" : "saved"}
                        className="rounded-control bg-surface-sunken p-3"
                        options={[
                          { value: "saved", label: "Keep saved" },
                          { value: "file", label: "Use the file's" },
                        ]}
                        onChange={(value) => onChoose(choiceKey, value)}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {lines.length > 0 && (
            <div className="space-y-1 pt-1" data-testid="review-card-good-to-know">
              <h4 className="text-label-lg font-semibold">Good to know</h4>
              <ul className="space-y-1">
                {lines.map((g) => {
                  const found =
                    g.source && g.body.trim() === g.source.filled.trim()
                      ? findSource(`goodToKnow.${g.key.replace("file-", "")}`, g.body)
                      : null;
                  return (
                    <li key={g.key} className="flex flex-wrap items-center gap-x-3 text-body-md">
                      <span className="min-w-0 wrap-anywhere">{g.body}</span>
                      {found && (
                        <span className="-my-2.5 text-body-sm">
                          <SourceNote found={found} />
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </CardPart>
      )}

      {type === "brochure" && contact.length > 0 && (
        <CardPart id="review-card-contact" title="Contact">
          <ul className="space-y-1">
            {contact.map((k) => (
              <li key={k}>
                <Sourced path={`facts.${k}`} value={facts[k] ?? ""}>
                  {(facts[k] ?? "").replace(/^https?:\/\//, "")}
                </Sourced>
              </li>
            ))}
          </ul>
        </CardPart>
      )}

      {(type === "contract" || type === "receipt") &&
        type === prefill.type &&
        (prefill.terms.length > 0 ||
          prefill.termsFlags.length > 0 ||
          (prefill.contract !== null && prefill.contract.signature !== "not_said")) && (
          <TermsFromFile
            type={type}
            terms={prefill.terms}
            flags={prefill.termsFlags}
            signature={prefill.contract?.signature ?? "not_said"}
          />
        )}
    </article>
  );
}

// ---------------------------------------------------------------- Good to know (ADR-082 amendment)

/** A Good to know line being entered; `source` is the file's, while the words are still the file's. */
type GoodToKnowLine = { key: string; body: string; source: PrefillSource | null };

/**
 * Rules and limits from the file (a curfew, no confetti), saved to the record's Good to know. Who
 * provides food, drinks or rentals is set under What's included instead.
 */
function GoodToKnowEditor({
  lines,
  errors,
  onChange,
}: {
  lines: GoodToKnowLine[];
  errors: Record<string, string>;
  onChange: (lines: GoodToKnowLine[]) => void;
}) {
  const findSource = useFindSource();
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusKey) document.querySelector<HTMLElement>(`[data-good-to-know="${focusKey}"]`)?.focus();
  }, [focusKey]);
  return (
    <section
      aria-labelledby="review-good-to-know"
      className="space-y-3"
      data-testid="review-good-to-know"
    >
      <div className="space-y-1">
        <h2 id="review-good-to-know" className="text-title font-semibold">
          Good to know
        </h2>
        <p className="text-body-sm text-ink-muted">
          Rules and limits, such as a curfew or no confetti. Saved to the record&apos;s What&apos;s
          included.
        </p>
      </div>
      {errors.goodToKnow && <p className="text-body-md text-danger">{errors.goodToKnow}</p>}
      {lines.length > 0 && (
        <ul className="space-y-3">
          {lines.map((line, i) => {
            const found =
              line.source && line.body.trim() === line.source.filled.trim()
                ? findSource(`goodToKnow.${line.key.replace("file-", "")}`, line.body)
                : null;
            return (
              <li key={line.key} className="space-y-2">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <TextField
                      label={`Good to know ${i + 1}`}
                      data-good-to-know={line.key}
                      value={line.body}
                      maxLength={GOOD_TO_KNOW_MAX_LENGTH}
                      autoComplete="off"
                      error={errors[`goodToKnow.${i}`]}
                      onChange={(e) =>
                        onChange(
                          lines.map((l) =>
                            l.key === line.key ? { ...l, body: e.target.value } : l,
                          ),
                        )
                      }
                    />
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove good to know ${i + 1}`}
                    onClick={() => {
                      onChange(lines.filter((l) => l.key !== line.key));
                      addRef.current?.focus();
                    }}
                    className="mt-7 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-surface-sunken hover:text-ink"
                  >
                    <Trash2 aria-hidden="true" className="size-5" />
                  </button>
                </div>
                {found && (
                  <p className="-my-2 text-body-sm" data-testid="from-file">
                    <SourceNote found={found} />
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Button
        ref={addRef}
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          const key = `added-${Date.now()}`;
          onChange([...lines, { key, body: "", source: null }]);
          setFocusKey(key);
        }}
      >
        <Plus aria-hidden="true" className="size-4" />
        Add something good to know
      </Button>
    </section>
  );
}

// ---------------------------------------------------------------- Still to ask (INTAKE-4)

/**
 * What Still to ask reads: the saved record, and with a plan, what this save would add to it (the
 * facts it writes, new spaces, the quotes' lines and the answers typed here).
 */
function askFacts(
  state: SavedState,
  ask: ReviewSaved["ask"] | null,
  weddingDate: string | null,
  plan?: ReviewPlan | null,
): AskFacts {
  const fact = (key: "seatedCapacity" | "maxGuests"): number | null => {
    const p = plan?.facts.find((f) => f.key === key)?.plan;
    const value =
      p && (p.outcome === "fill" || p.outcome === "replace") ? p.proposed : state.facts[key];
    return typeof value === "number" ? value : null;
  };
  const sizes = [
    ...state.spaces.flatMap((s) => [s.seated, s.standing]),
    ...(plan?.spaces ?? []).flatMap((s) => [s.seated.proposed, s.standing.proposed]),
  ].filter((n): n is number => n !== null && n > 0);
  return {
    category: state.category,
    seatedCapacity: fact("seatedCapacity"),
    maxGuests: fact("maxGuests"),
    spaceCapacity: sizes.length > 0 ? Math.max(...sizes) : null,
    weddingDate,
    availableDates: ask?.availableDates ?? [],
    availability: ask?.availability ?? null,
    quoteLines: [
      ...(ask?.quoteLines ?? []),
      ...(plan?.quotes ?? []).flatMap((q) =>
        q.lines.map((l) => ({
          description: l.description,
          costMode: l.costMode,
          minQty: l.minQty,
        })),
      ),
    ],
    answers: [...state.answers, ...(plan?.answers ?? []).filter((a) => a.outcome === "fill")],
  };
}

function StillToAskSection({
  name,
  before,
  after,
  values,
  errors,
  onChange,
}: {
  name: string;
  /** The questions as the saved record leaves them. */
  before: AskRow[];
  /** The same questions once this save is made. */
  after: AskRow[];
  values: Partial<Record<AnswerKey, AnswerInput>>;
  errors: Record<string, string>;
  onChange: (key: AnswerKey, value: AnswerInput) => void;
}) {
  const open = openQuestions(after);
  const byFile = after.filter(
    (r) => r.closed !== null && before.find((b) => b.key === r.key)?.closed === null,
  );
  // Inputs for the questions nothing saved answers yet; capacity and the date have their own fields.
  const answerable = before.filter(
    (r): r is AskRow & { key: AnswerKey } => r.closed === null && isAnswerKey(r.key),
  );
  const hasError = answerable.some((r) => errors[`answers.${r.key}`]);
  // Secondary to saving, so it folds to one line: how many questions are left, and what this file
  // answers (kept up to date as the form changes). Open, it lists them, with Copy and the answers.
  return (
    <section aria-labelledby="review-ask" className="space-y-3" data-testid="review-still-to-ask">
      <h2 id="review-ask" className="text-title font-semibold">
        Still to ask
      </h2>
      <MoreDetails
        label={
          open.length > 0
            ? `${open.length} ${open.length === 1 ? "question" : "questions"} for ${name}`
            : `Nothing left to ask ${name}`
        }
        summary={
          byFile.length > 0 ? `Answered by this file: ${byFile.map((r) => r.label).join(", ")}` : ""
        }
        defaultOpen={hasError}
        key={hasError ? "error" : "ok"}
      >
        <div className="space-y-4">
          <p className="text-body-sm text-ink-muted">
            What a comparison still needs. Copy the questions into your reply; nothing is sent from
            here.
          </p>
          {open.length > 0 && (
            <ol className="list-decimal space-y-1 pl-5 text-body-md" data-testid="review-ask-open">
              {open.map((r) => (
                <li key={r.key}>{r.ask}</li>
              ))}
            </ol>
          )}
          {open.length > 0 && (
            <CopyQuestionsButton text={questionsText(after)} count={open.length} />
          )}
          {answerable.length > 0 && (
            <div className="space-y-4 border-t border-border-hairline pt-4">
              <h3 className="text-label-lg font-semibold">Answers in this file</h3>
              {answerable.map((r) => {
                const v = values[r.key] ?? { answer: "", notCharged: false };
                const none = noneLabel(r.key);
                return (
                  <div key={r.key} className="space-y-2">
                    <TextField
                      label={r.label}
                      value={v.notCharged ? "" : v.answer}
                      disabled={v.notCharged}
                      maxLength={300}
                      autoComplete="off"
                      hint={r.ask}
                      error={errors[`answers.${r.key}`]}
                      onChange={(e) => onChange(r.key, { ...v, answer: e.target.value })}
                    />
                    {!v.notCharged && <FromFile path={`answers.${r.key}`} value={v.answer} />}
                    {none && (
                      <AnswerNoneBox
                        label={none}
                        checked={v.notCharged}
                        onChange={(checked) => onChange(r.key, { answer: "", notCharged: checked })}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </MoreDetails>
    </section>
  );
}

function AnswerNoneBox({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-h-11 items-center gap-3 text-body-md">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-5 shrink-0 accent-action-secondary"
      />
      <span>{label}</span>
    </label>
  );
}

// ---------------------------------------------------------------- a contract's or receipt's figures

/**
 * A contract's or receipt's figures read from the file (INTAKE-7), each with where it is. Read
 * only: they fill Record a booking or Record a payment after the save, where they are checked and
 * confirmed. A signature is described as something on the file, never as signed.
 */
function TermsFromFile({
  type,
  terms,
  flags,
  signature,
}: {
  type: "contract" | "receipt";
  terms: Prefill["terms"];
  flags: string[];
  signature: "seen" | "empty" | "not_said";
}) {
  return (
    <section aria-labelledby="review-terms" className="space-y-3" data-testid="review-terms">
      <h2 id="review-terms" className="text-title font-semibold">
        {type === "contract" ? "From the contract" : "From the receipt"}
      </h2>
      {terms.length > 0 && (
        <dl className="divide-y divide-border-hairline">
          {terms.map((t) => (
            <div key={`${t.label}:${t.path}`} className="py-2">
              <dt className="text-label-md font-semibold text-ink-muted">{t.label}</dt>
              <dd className="text-body-md wrap-anywhere">
                {t.value}
                {t.path !== "" && <FromFile path={t.path} value={t.value} />}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {flags.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-body-md" data-testid="review-terms-flags">
          {flags.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
      {signature === "seen" && (
        <p className="text-body-md">
          A signature appears on the file. That describes the file only; nothing is marked signed or
          booked.
        </p>
      )}
      {signature === "empty" && (
        <p className="text-body-md">The file’s signature line looks empty.</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- conflicts

/** Shown beside a field whose value differs from the saved one: keep it, or use the file's. */
function ConflictChoice({
  choiceKey,
  label,
  plan,
  format = display,
  useFile,
  onChoose,
}: {
  choiceKey: string;
  label: string;
  plan: FieldPlan<FactValue> | undefined;
  format?: (v: FactValue | null) => string;
  useFile: readonly string[];
  onChoose: (key: string, value: string) => void;
}) {
  if (!plan || (plan.outcome !== "conflict" && plan.outcome !== "replace")) return null;
  const chosen = useFile.includes(choiceKey) ? "file" : "saved";
  return (
    <SegmentedField
      key={`${choiceKey}-${chosen}`}
      label={`${label}: saved ${format(plan.saved)}, the file says ${format(plan.proposed)}`}
      name={`choice-${choiceKey}`}
      defaultValue={chosen}
      className="rounded-control bg-surface-sunken p-3"
      options={[
        { value: "saved", label: `Keep ${format(plan.saved)}` },
        { value: "file", label: `Use ${format(plan.proposed)}` },
      ]}
      onChange={(v) => onChoose(choiceKey, v)}
    />
  );
}

/** A blank field with nothing saved says nothing: most of a form is, and the hint repeated. */
function fieldHint(
  plan: FieldPlan<FactValue> | undefined,
  saved: FactValue | null,
): string | undefined {
  if (plan?.outcome === "same") return "Same as saved.";
  if (plan?.outcome === "fill") return "Fills an empty field.";
  if (saved !== null) return `Saved: ${display(saved)}`;
  return undefined;
}

// ---------------------------------------------------------------- facts

function FactsSection({
  kind,
  plans,
  saved,
  values,
  errors,
  onChange,
  useFile,
  onChoose,
  foldEmpty,
}: {
  kind: CandidateKind;
  plans: { key: FactKey; plan: FieldPlan<FactValue> }[];
  saved: SavedState["facts"];
  values: Partial<Record<FactKey, string>>;
  errors: Record<string, string>;
  onChange: (key: FactKey, value: string) => void;
  useFile: readonly string[];
  onChoose: (key: string, value: string) => void;
  /** A reading filled some facts: those show to be checked, and the empty ones fold away. */
  foldEmpty: boolean;
}) {
  // Decided once, so a fact doesn't jump between the groups while it is typed.
  const [shown] = useState(() =>
    factFieldsFor(kind)
      .filter((f) => !foldEmpty || (values[f.key] ?? "") !== "")
      .map((f) => f.key),
  );
  const findSource = useFindSource();
  const field = (f: ReturnType<typeof factFieldsFor>[number]) => {
    const plan = plans.find((p) => p.key === f.key)?.plan;
    // "From page 1" already says a filled value came from the file.
    const fromFile =
      plan?.outcome === "fill" && findSource(`facts.${f.key}`, values[f.key] ?? "") !== null;
    return (
      <div key={f.key} className="min-w-0 space-y-2">
        <TextField
          label={f.label}
          name={`fact-${f.key}`}
          value={values[f.key] ?? ""}
          inputMode={f.kind === "count" ? "numeric" : f.kind === "email" ? "email" : undefined}
          autoComplete="off"
          hint={fromFile ? undefined : fieldHint(plan, saved[f.key])}
          error={errors[`facts.${f.key}`]}
          onChange={(e) => onChange(f.key, e.target.value)}
        />
        <FromFile path={`facts.${f.key}`} value={values[f.key] ?? ""} />
        <ConflictChoice
          choiceKey={`fact:${f.key}`}
          label={f.label}
          plan={plan}
          useFile={useFile}
          onChoose={onChoose}
        />
      </div>
    );
  };
  const fields = factFieldsFor(kind);
  const rest = fields.filter((f) => !shown.includes(f.key));
  const restErrors = rest.some((f) => errors[`facts.${f.key}`]);
  return (
    <section aria-labelledby="review-facts" className="space-y-5">
      <h2 id="review-facts" className="text-title font-semibold">
        {kind === "venue" ? "Venue facts" : "Vendor facts"}
      </h2>
      {shown.length > 0 && (
        <div className="grid gap-5 sm:grid-cols-2">
          {fields.filter((f) => shown.includes(f.key)).map(field)}
        </div>
      )}
      {rest.length > 0 && (
        <MoreDetails label="Other facts" defaultOpen={restErrors} key={restErrors ? "error" : "ok"}>
          <div className="grid gap-5 sm:grid-cols-2">{rest.map(field)}</div>
        </MoreDetails>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- spaces

function SpacesSection({
  saved,
  rows,
  plans,
  errors,
  onChange,
  useFile,
  onChoose,
}: {
  saved: SavedState["spaces"];
  rows: RawSpace[];
  plans: {
    index: number;
    match: SavedState["spaces"][number] | null;
    seated: FieldPlan<number>;
    standing: FieldPlan<number>;
  }[];
  errors: Record<string, string>;
  onChange: (rows: RawSpace[]) => void;
  useFile: readonly string[];
  onChoose: (key: string, value: string) => void;
}) {
  const set = (i: number, patch: Partial<RawSpace>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <section aria-labelledby="review-spaces" className="space-y-4">
      <h2 id="review-spaces" className="text-title font-semibold">
        Spaces
      </h2>
      {saved.length > 0 && (
        <p className="text-body-sm text-ink-muted">
          Saved: {saved.map((s) => s.name).join(", ")}. A space with the same name fills its empty
          sizes.
        </p>
      )}
      {errors.spaces && <p className="text-body-md text-danger">{errors.spaces}</p>}
      {rows.length > 0 && (
        <ol className="divide-y divide-border-hairline">
          {rows.map((row, i) => {
            const p = plans.find((x) => x.index === i);
            return (
              <li key={i} className="space-y-2 py-3 first:pt-0">
                <div className="flex items-start gap-2">
                  <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
                    <div className="col-span-2 min-w-0 sm:col-span-1">
                      <TextField
                        label={`Space ${i + 1} name`}
                        value={row.name}
                        maxLength={80}
                        autoComplete="off"
                        error={errors[`spaces.${i}.name`]}
                        hint={p?.match ? `Matches the saved ${p.match.name}.` : undefined}
                        onChange={(e) => set(i, { name: e.target.value })}
                      />
                    </div>
                    <TextField
                      label="Seated"
                      value={row.seated}
                      inputMode="numeric"
                      autoComplete="off"
                      error={errors[`spaces.${i}.seated`]}
                      onChange={(e) => set(i, { seated: e.target.value })}
                    />
                    <TextField
                      label="Standing"
                      value={row.standing}
                      inputMode="numeric"
                      autoComplete="off"
                      error={errors[`spaces.${i}.standing`]}
                      onChange={(e) => set(i, { standing: e.target.value })}
                    />
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove space ${i + 1}`}
                    onClick={() => onChange(rows.filter((_, j) => j !== i))}
                    className="mt-7 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-surface-sunken hover:text-ink"
                  >
                    <Trash2 aria-hidden="true" className="size-5" />
                  </button>
                </div>
                <FromFile path={`spaces.${i}.name`} value={row.name} />
                {p?.match && (
                  <>
                    <ConflictChoice
                      choiceKey={`space:${p.match.id}:seated`}
                      label={`${p.match.name} seated`}
                      plan={p.seated}
                      useFile={useFile}
                      onChoose={onChoose}
                    />
                    <ConflictChoice
                      choiceKey={`space:${p.match.id}:standing`}
                      label={`${p.match.name} standing`}
                      plan={p.standing}
                      useFile={useFile}
                      onChoose={onChoose}
                    />
                  </>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onChange([...rows, { name: "", seated: "", standing: "" }])}
      >
        <Plus aria-hidden="true" className="size-4" />
        Add a space
      </Button>
    </section>
  );
}

// ---------------------------------------------------------------- What's included

function IncludedSection({
  saved,
  values,
  plans,
  errors,
  onChange,
  useFile,
  onChoose,
}: {
  saved: SavedState["inclusions"];
  values: Partial<Record<NeedKey, { status: string; note: string }>>;
  plans: {
    need: NeedKey;
    outcome: string;
    saved: SavedState["inclusions"][number] | null;
    status: string;
  }[];
  errors: Record<string, string>;
  onChange: (need: NeedKey, value: { status: string; note: string }) => void;
  useFile: readonly string[];
  onChoose: (key: string, value: string) => void;
}) {
  // What the file filled (a reading, or typed before) shows open, to be checked; the other needs
  // fold away. Decided once, so a need doesn't jump between the groups while it is being set.
  const [open] = useState(() =>
    NEEDS.filter((n) => (values[n.key]?.status ?? "") !== "").map((n) => n.key),
  );
  const field = (n: (typeof NEEDS)[number]) => (
    <NeedField
      key={n.key}
      need={n}
      value={values[n.key] ?? { status: "", note: "" }}
      prior={saved.find((x) => x.need === n.key) ?? null}
      plan={plans.find((x) => x.need === n.key) ?? null}
      error={errors[`inclusions.${n.key}`]}
      onChange={(v) => onChange(n.key, v)}
      useFile={useFile}
      onChoose={onChoose}
    />
  );
  const rest = NEEDS.filter((n) => !open.includes(n.key));
  const otherErrors = rest.some((n) => errors[`inclusions.${n.key}`]);
  return (
    <section aria-labelledby="review-included" className="space-y-4">
      <h2 id="review-included" className="text-title font-semibold">
        What&apos;s included
      </h2>
      {open.length > 0 && (
        <div className="grid gap-5 sm:grid-cols-2" data-testid="review-included-filled">
          {NEEDS.filter((n) => open.includes(n.key)).map(field)}
        </div>
      )}
      {rest.length > 0 && (
        <MoreDetails
          label={open.length > 0 ? "Other needs" : "Enter what's included"}
          defaultOpen={otherErrors}
          key={otherErrors ? "error" : "ok"}
        >
          <div className="grid gap-5 sm:grid-cols-2">{rest.map(field)}</div>
        </MoreDetails>
      )}
    </section>
  );
}

/** One need: its status, a note in the file's words (on request), and a conflict's choice. */
function NeedField({
  need: n,
  value: v,
  prior,
  plan: p,
  error,
  onChange,
  useFile,
  onChoose,
}: {
  need: (typeof NEEDS)[number];
  value: { status: string; note: string };
  prior: SavedState["inclusions"][number] | null;
  plan: { outcome: string } | null;
  error: string | undefined;
  onChange: (value: { status: string; note: string }) => void;
  useFile: readonly string[];
  onChoose: (key: string, value: string) => void;
}) {
  const [noting, setNoting] = useState(false);
  const noteRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (noting) noteRef.current?.focus();
  }, [noting]);
  const choiceKey = `need:${n.key}`;
  return (
    <div className="min-w-0 space-y-3">
      <SelectField
        label={n.label}
        value={v.status}
        hint={
          prior
            ? `Saved: ${inclusionStatusLabel(prior.status)}${prior.note ? ` (${prior.note})` : ""}`
            : undefined
        }
        error={error}
        onChange={(e) => onChange({ ...v, status: e.target.value })}
      >
        <option value="">Not in the file</option>
        {INCLUSION_STATUSES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </SelectField>
      <FromFile path={`inclusions.${n.key}`} value={v.status} />
      {v.status !== "" &&
        (v.note !== "" || noting ? (
          <div className="pt-2">
            <TextField
              ref={noteRef}
              label={`${n.label} note`}
              value={v.note}
              maxLength={300}
              autoComplete="off"
              onChange={(e) => onChange({ ...v, note: e.target.value })}
            />
          </div>
        ) : (
          <p className="-my-2 text-body-sm">
            <button
              type="button"
              className="inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4"
              aria-label={`Add a note for ${n.label}`}
              onClick={() => setNoting(true)}
            >
              Add a note
            </button>
          </p>
        ))}
      {p && prior && (p.outcome === "conflict" || p.outcome === "replace") && (
        <SegmentedField
          key={`${choiceKey}-${useFile.includes(choiceKey)}`}
          label={`${n.label}: saved ${inclusionStatusLabel(prior.status)}, the file says ${
            INCLUSION_STATUSES.find((s) => s.value === v.status)?.label ?? v.status
          }`}
          name={`choice-${choiceKey}`}
          defaultValue={useFile.includes(choiceKey) ? "file" : "saved"}
          className="rounded-control bg-surface-sunken p-3"
          options={[
            { value: "saved", label: "Keep saved" },
            { value: "file", label: "Use the file's" },
          ]}
          onChange={(value) => onChoose(choiceKey, value)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- quotes

/** A cost's place on the screen, for which costs are open: "<quote>:<line>". */
const rowKey = (q: number, l: number) => `${q}:${l}`;
const rowAt = (key: string) => key.split(":").map(Number) as [number, number];

function QuotesSection({
  packageMenu,
  quotes,
  currency,
  errors,
  onChange,
}: {
  packageMenu: boolean;
  quotes: RawQuote[];
  currency: string;
  errors: Record<string, string>;
  onChange: (quotes: RawQuote[]) => void;
}) {
  // A cost the file filled shows as one line to check; a new or empty one opens for typing.
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        quotes.flatMap((quote, q) =>
          quote.lines.flatMap((line, l) =>
            lineSummary(line, l, quote.lines, currency).blank ? [rowKey(q, l)] : [],
          ),
        ),
      ),
  );
  const [focusRow, setFocusRow] = useState<string | null>(null);
  const addButtons = useRef<(HTMLButtonElement | null)[]>([]);

  // A cost with an error opens, and stays open while it is put right.
  const errorRows = quotes
    .flatMap((quote, q) =>
      quote.lines.flatMap((_, l) =>
        Object.keys(errors).some((k) => k.startsWith(`quotes.${q}.lines.${l}.`))
          ? [rowKey(q, l)]
          : [],
      ),
    )
    .join(",");
  const [seenErrors, setSeenErrors] = useState("");
  if (errorRows !== seenErrors) {
    setSeenErrors(errorRows);
    const missing = errorRows.split(",").filter((k) => k !== "" && !openRows.has(k));
    if (missing.length > 0) setOpenRows(new Set([...openRows, ...missing]));
  }

  const setOpen = (key: string, open: boolean) =>
    setOpenRows((prev) => {
      const next = new Set(prev);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  const setQuote = (q: number, patch: Partial<RawQuote>) =>
    onChange(quotes.map((x, i) => (i === q ? { ...x, ...patch } : x)));
  // Removing a cost or a package moves the ones after it up a place, open or not.
  const shift = (keep: (q: number, l: number) => [number, number] | null) =>
    setOpenRows(
      (prev) =>
        new Set(
          [...prev].flatMap((k) => {
            const at = keep(...rowAt(k));
            return at ? [rowKey(...at)] : [];
          }),
        ),
    );
  function addLine(q: number, lines: RawQuoteLine[]) {
    const key = rowKey(q, lines.length);
    setOpen(key, true);
    setFocusRow(key);
    setQuote(q, { lines: [...lines, { ...EMPTY_LINE }] });
  }
  function removeLine(q: number, l: number, lines: RawQuoteLine[]) {
    shift((kq, kl) => (kq !== q ? [kq, kl] : kl === l ? null : [kq, kl > l ? kl - 1 : kl]));
    setQuote(q, { lines: lines.filter((_, i) => i !== l) });
    addButtons.current[q]?.focus();
  }
  function removeQuote(q: number) {
    shift((kq, kl) => (kq === q ? null : [kq > q ? kq - 1 : kq, kl]));
    onChange(quotes.filter((_, i) => i !== q));
  }
  function addQuote() {
    setOpen(rowKey(quotes.length, 0), true);
    onChange([...quotes, emptyQuote()]);
  }

  return (
    <section aria-labelledby="review-quotes" className="space-y-5">
      <div className="space-y-1">
        <h2 id="review-quotes" className="text-title font-semibold">
          {packageMenu ? "Packages" : "Quote"}
        </h2>
        <p className="text-body-sm text-ink-muted">
          {packageMenu
            ? "Each package becomes its own quote to compare; they are never added together. A blank amount stays unknown, never zero."
            : "A blank amount stays unknown, never zero."}
        </p>
      </div>
      {errors.quotes && <p className="text-body-md text-danger">{errors.quotes}</p>}
      {quotes.map((quote, q) => {
        const Group = packageMenu ? "fieldset" : "div";
        return (
          <Group
            key={q}
            className={cn(
              "min-w-0 space-y-4",
              packageMenu && "rounded-card border border-border-hairline p-4",
            )}
          >
            {packageMenu && (
              <legend className="px-1 text-label-lg font-semibold">Package {q + 1}</legend>
            )}
            <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
              <div className="min-w-0 space-y-2">
                <TextField
                  label={packageMenu ? "Package name" : "Quote name"}
                  value={quote.title}
                  maxLength={160}
                  autoComplete="off"
                  placeholder={packageMenu ? "e.g. Silver package" : "e.g. Saturday quote"}
                  error={errors[`quotes.${q}.title`]}
                  onChange={(e) => setQuote(q, { title: e.target.value })}
                />
                <FromFile path={`quotes.${q}.title`} value={quote.title} />
              </div>
              <TextField
                label="Valid until"
                type="date"
                value={quote.validUntil}
                error={errors[`quotes.${q}.validUntil`]}
                onChange={(e) => setQuote(q, { validUntil: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <h3 className="text-label-lg font-semibold">Costs</h3>
              {errors[`quotes.${q}.lines`] && (
                <p className="text-body-md text-danger">{errors[`quotes.${q}.lines`]}</p>
              )}
              <ol className="divide-y divide-border-hairline" data-testid="review-costs">
                {quote.lines.map((line, l) => (
                  <CostRow
                    key={l}
                    index={l}
                    line={line}
                    lines={quote.lines}
                    currency={currency}
                    sourcePath={`quotes.${q}.lines.${l}`}
                    errorAt={(field) => errors[`quotes.${q}.lines.${l}.${field}`]}
                    open={openRows.has(rowKey(q, l))}
                    autoFocus={focusRow === rowKey(q, l)}
                    onOpen={() => setOpen(rowKey(q, l), true)}
                    onClose={() => setOpen(rowKey(q, l), false)}
                    onChange={(next) =>
                      setQuote(q, { lines: quote.lines.map((x, i) => (i === l ? next : x)) })
                    }
                    onRemove={() => removeLine(q, l, quote.lines)}
                  />
                ))}
              </ol>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button
                ref={(el) => {
                  addButtons.current[q] = el;
                }}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => addLine(q, quote.lines)}
              >
                <Plus aria-hidden="true" className="size-4" />
                Add a cost
              </Button>
              {packageMenu && quotes.length > 1 && (
                <Button type="button" variant="quiet" size="sm" onClick={() => removeQuote(q)}>
                  Remove package {q + 1}
                </Button>
              )}
            </div>
          </Group>
        );
      })}
      {packageMenu && (
        <Button type="button" variant="outline" size="sm" onClick={addQuote}>
          <Plus aria-hidden="true" className="size-4" />
          Add a package
        </Button>
      )}
    </section>
  );
}

/**
 * One cost. Closed, it reads as a line ("Dinner", "$145 per guest, minimum 120 guests") with where
 * the file says it, and Edit opens its fields in place; Done closes them again. A cost with an
 * error is kept open by the section.
 */
function CostRow({
  index,
  line,
  lines,
  currency,
  sourcePath,
  errorAt,
  open: openRow,
  autoFocus,
  onOpen,
  onClose,
  onChange,
  onRemove,
}: {
  index: number;
  line: RawQuoteLine;
  /** Every cost of the same quote, this one included. */
  lines: RawQuoteLine[];
  currency: string;
  sourcePath: string;
  errorAt: (field: string) => string | undefined;
  open: boolean;
  /** Just added: its first field takes the focus. */
  autoFocus: boolean;
  onOpen: () => void;
  onClose: () => void;
  onChange: (line: RawQuoteLine) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const rowRef = useRef<HTMLLIElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<"fields" | "edit" | null>(autoFocus ? "fields" : null);
  const findSource = useFindSource();
  const hasError = LINE_FIELDS.some((f) => errorAt(f));
  const open = openRow || hasError;
  useEffect(() => {
    if (focusNext.current === "fields" && open)
      rowRef.current?.querySelector<HTMLElement>("input, select")?.focus();
    if (focusNext.current === "edit" && !open) editRef.current?.focus();
    focusNext.current = null;
  }, [open]);

  const summary = lineSummary(line, index, lines, currency);
  const mode = line.costMode ?? "fixed";
  const priced = mode === "fixed" || mode === "per_guest" || mode === "quantity";
  const set = (patch: Partial<RawQuoteLine>) => onChange({ ...line, ...patch });
  const parents = lines
    .slice(0, index)
    .map((l, i) => ({ l, i }))
    .filter(
      ({ l }) =>
        (l.costMode ?? "fixed") !== "included" &&
        l.costMode !== "percent" &&
        (l.description ?? "").trim() !== "",
    );

  if (!open) {
    // The figure's source first, then the name's.
    const found = (["amount", "ratePercent", "minQty", "quantity", "description"] as const)
      .map((f) => findSource(`${sourcePath}.${f}`, line[f] ?? ""))
      .find((s) => s !== null);
    return (
      <li
        ref={rowRef}
        aria-labelledby={`${id}-name`}
        className="flex items-start gap-3 py-3"
        data-testid="review-cost"
      >
        <div className="min-w-0 flex-1">
          <p id={`${id}-name`} className="text-body-md font-semibold wrap-anywhere">
            {summary.title}
          </p>
          <p className="text-body-md wrap-anywhere">{summary.figure}</p>
          {(summary.tags.length > 0 || found) && (
            // With the link, its 44px target may reach over the figure's text (nothing to press
            // there) rather than push the row taller.
            <p className={cn("text-body-sm text-ink-muted", found && "-my-2.5")}>
              {summary.tags.join(" · ")}
              {summary.tags.length > 0 && found && " · "}
              {found && <SourceNote found={found} />}
            </p>
          )}
        </div>
        <Button
          ref={editRef}
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Edit cost ${index + 1}, ${summary.title}`}
          onClick={() => {
            focusNext.current = "fields";
            onOpen();
          }}
        >
          <Pencil aria-hidden="true" className="size-4" />
          Edit
        </Button>
      </li>
    );
  }

  // The fold's summary says what the details are, defaults included, so a closed fold still shows
  // whether percentages apply to the cost.
  const needLabel = NEEDS.find((n) => n.key === line.need)?.label;
  const details = [
    line.requirement === "optional" ? "Optional add-on" : "Required",
    priced ? (line.percentBase === "yes" ? "Percentages apply" : "No percentages") : null,
    needLabel ? `Covers ${needLabel.toLocaleLowerCase()}` : null,
    (line.evidence ?? "").trim() ? "Source noted" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const foldError = Boolean(errorAt("evidence"));
  return (
    <li
      ref={rowRef}
      aria-labelledby={`${id}-name`}
      className="space-y-4 py-4"
      data-testid="review-cost"
    >
      <p id={`${id}-name`} className="text-label-lg font-semibold">
        Cost {index + 1}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="What is it for?"
          value={line.description ?? ""}
          maxLength={200}
          autoComplete="off"
          placeholder="e.g. Dinner service"
          error={errorAt("description")}
          onChange={(e) => set({ description: e.target.value })}
        />
        <SelectField
          label="How is it priced?"
          value={mode}
          error={errorAt("costMode")}
          onChange={(e) => set({ costMode: e.target.value })}
        >
          {COST_MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </SelectField>
        {priced && (
          <div className="min-w-0 space-y-2">
            <TextField
              label={
                mode === "per_guest"
                  ? `Per guest (${currency})`
                  : mode === "quantity"
                    ? `For one (${currency})`
                    : `Amount (${currency})`
              }
              value={line.amount ?? ""}
              inputMode="decimal"
              autoComplete="off"
              error={errorAt("amount")}
              onChange={(e) => set({ amount: e.target.value })}
            />
            <FromFile path={`${sourcePath}.amount`} value={line.amount ?? ""} />
          </div>
        )}
        {mode === "quantity" && (
          <div className="min-w-0 space-y-2">
            <TextField
              label="How many?"
              value={line.quantity ?? ""}
              inputMode="numeric"
              autoComplete="off"
              error={errorAt("quantity")}
              onChange={(e) => set({ quantity: e.target.value })}
            />
            <FromFile path={`${sourcePath}.quantity`} value={line.quantity ?? ""} />
          </div>
        )}
        {mode === "per_guest" && (
          <div className="min-w-0 space-y-2">
            <TextField
              label="Minimum guests charged"
              value={line.minQty ?? ""}
              inputMode="numeric"
              autoComplete="off"
              error={errorAt("minQty")}
              onChange={(e) => set({ minQty: e.target.value })}
            />
            <FromFile path={`${sourcePath}.minQty`} value={line.minQty ?? ""} />
          </div>
        )}
        {mode === "percent" && (
          <div className="min-w-0 space-y-2">
            <TextField
              label="Percentage"
              value={line.ratePercent ?? ""}
              inputMode="decimal"
              autoComplete="off"
              suffix="%"
              error={errorAt("ratePercent")}
              onChange={(e) => set({ ratePercent: e.target.value })}
            />
            <FromFile path={`${sourcePath}.ratePercent`} value={line.ratePercent ?? ""} />
          </div>
        )}
        {mode === "included" && (
          <SelectField
            label="Covered by"
            value={line.includedIn ?? ""}
            error={errorAt("includedIn")}
            hint={
              parents.length === 0 ? "Add the cost that covers this above it first." : undefined
            }
            onChange={(e) => set({ includedIn: e.target.value })}
          >
            <option value="">Choose a cost</option>
            {parents.map(({ l, i }) => (
              <option key={i} value={String(i)}>
                {l.description}
              </option>
            ))}
          </SelectField>
        )}
      </div>
      <MoreDetails
        label="More about this cost"
        summary={details}
        defaultOpen={foldError}
        key={foldError ? "error" : "ok"}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {priced && (
            <SelectField
              label="Do percentages apply to it?"
              value={line.percentBase ?? "no"}
              onChange={(e) => set({ percentBase: e.target.value })}
            >
              <option value="no">No</option>
              <option value="yes">Yes, service charge or tax applies</option>
            </SelectField>
          )}
          <SelectField
            label="Required?"
            value={line.requirement ?? "required"}
            onChange={(e) => set({ requirement: e.target.value })}
          >
            <option value="required">Required</option>
            <option value="optional">Optional add-on</option>
          </SelectField>
          <SelectField
            label="What does it cover?"
            value={line.need ?? ""}
            onChange={(e) => set({ need: e.target.value })}
          >
            <option value="">Not a specific need</option>
            {NEEDS.map((n) => (
              <option key={n.key} value={n.key}>
                {n.label}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Where in the file?"
            value={line.evidence ?? ""}
            maxLength={500}
            autoComplete="off"
            placeholder="e.g. Page 2"
            hint="Optional. Kept with the cost."
            error={errorAt("evidence")}
            onChange={(e) => set({ evidence: e.target.value })}
          />
        </div>
      </MoreDetails>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            focusNext.current = "edit";
            onClose();
          }}
        >
          Done
        </Button>
        <Button
          type="button"
          variant="quiet"
          size="sm"
          aria-label={`Remove cost ${index + 1}`}
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" className="size-4" />
          Remove
        </Button>
      </div>
    </li>
  );
}

const LINE_FIELDS = [
  "description",
  "costMode",
  "amount",
  "quantity",
  "minQty",
  "ratePercent",
  "includedIn",
  "evidence",
] as const;
