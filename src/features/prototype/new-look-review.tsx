"use client";

import { Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PageHeader } from "@/components/shell/page-template";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { MoreDetails } from "@/components/ui/more-details";
import { SegmentedField } from "@/components/ui/segmented-field";
import { TextField } from "@/components/ui/text-field";
import { categoryLabel } from "@/domain/candidates/categories";
import { inclusionStatusLabel, type InclusionStatus } from "@/domain/inclusions/needs";
import { currencySymbol, formatMinorDisplay } from "@/domain/money/money";
import { parseMajorToMinor } from "@/domain/wedding/settings";
import { cn } from "@/lib/cn";
import { estimate, estimateHeadline, type Estimate } from "./estimate";
import { FilePanel, type MarkTarget } from "./file-panel";
import { GuidedForm } from "./guided-form";
import { CardSection, SavedPanel, SeeWhere, StillToAskFold } from "./pieces";
import { SAMPLE_WEDDING, type Sample, type SampleCost } from "./samples";

const { guests, currency } = SAMPLE_WEDDING;
const money = (minor: number) => formatMinorDisplay(minor, currency);

/** A cost as typed while fixing: text, so a half-typed amount isn't lost. */
type CostDraft = {
  id: string;
  description: string;
  mode: SampleCost["mode"];
  amount: string;
  count: string;
  rate: string;
  percentBase: boolean;
  where?: string | undefined;
};

const toDraft = (c: SampleCost): CostDraft => ({
  id: c.id,
  description: c.description,
  mode: c.mode,
  amount: c.amountMinor === null ? "" : String(c.amountMinor / 100),
  count: String(c.mode === "per_guest" ? (c.minQty ?? "") : (c.quantity ?? "")),
  rate: c.rateBp === undefined ? "" : String(c.rateBp / 100),
  percentBase: c.percentBase ?? false,
  where: c.where,
});

const whole = (raw: string) => (/^\d{1,5}$/.test(raw.trim()) ? Number(raw.trim()) : undefined);

function fromDraft(d: CostDraft): SampleCost {
  const amount = parseMajorToMinor(d.amount, currency);
  const rate = Number(d.rate.replace(/%$/, ""));
  const count = whole(d.count);
  return {
    id: d.id,
    description: d.description.trim() || "A cost",
    mode: d.mode,
    amountMinor: typeof amount === "number" ? amount : null,
    ...(d.mode === "per_guest" && count !== undefined && { minQty: count }),
    ...(d.mode === "quantity" && count !== undefined && { quantity: count }),
    ...(d.mode === "percent" &&
      d.rate.trim() !== "" &&
      Number.isFinite(rate) && { rateBp: Math.round(rate * 100) }),
    percentBase: d.percentBase,
    ...(d.where !== undefined && { where: d.where }),
  };
}

/** "venue", "caterer", "photographer": what the record is, in the card's badge. */
const kindWord = (s: Sample) => categoryLabel(s.record.category).toLocaleLowerCase("en-US");

/** The What's included tab's own status colours (features/inclusions/included-tab.tsx). */
const STATUS_TONES: Record<InclusionStatus, BadgeTone> = {
  included: "confirmed",
  extra: "pending",
  must_use: "info",
  not_offered: "neutral",
};

/**
 * The "New look" review (prototype): the file as a card that answers the couple's questions first
 * (what it costs for their guests, whether it fits, what's included, what to know), each with "See
 * where", and one Save. "Fix something" opens what can be wrong in place. Nothing is saved.
 */
export function NewLookReview({
  sample,
  nextHref,
  nextName,
  listHref,
}: {
  sample: Sample;
  nextHref: string;
  nextName: string;
  listHref: string;
}) {
  const [mode, setMode] = useState<"check" | "fix" | "saved">("check");
  const [name, setName] = useState(sample.record.name);
  const [drafts, setDrafts] = useState<CostDraft[]>(() => (sample.costs ?? []).map(toDraft));
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (sample.packages ?? []).map((p) => [p.id, String((p.costs[0]?.amountMinor ?? 0) / 100)]),
    ),
  );
  const [toKnow, setToKnow] = useState(sample.toKnow);
  const [newToKnow, setNewToKnow] = useState("");
  const [useFile, setUseFile] = useState(false);
  const [target, setTarget] = useState<MarkTarget>(null);
  const [fileOpen, setFileOpen] = useState(false);
  const [focusCost, setFocusCost] = useState<string | null>(null);
  const fixButton = useRef<HTMLButtonElement>(null);
  const fixArea = useRef<HTMLDivElement>(null);
  const focusAfter = useRef<"fix" | "button" | null>(null);

  useEffect(() => {
    if (focusAfter.current === "fix" && mode === "fix")
      fixArea.current?.querySelector<HTMLElement>("input")?.focus();
    if (focusAfter.current === "button" && mode === "check") fixButton.current?.focus();
    focusAfter.current = null;
  }, [mode]);
  useEffect(() => {
    if (focusCost) document.querySelector<HTMLElement>(`[data-cost="${focusCost}"]`)?.focus();
  }, [focusCost]);

  const show = (where: string) => {
    setFileOpen(true);
    setTarget((t) => ({ where, seq: (t?.seq ?? 0) + 1 }));
  };
  const displayName = name.trim() || sample.record.name;
  const costs = drafts.map(fromDraft);
  const est = costs.length > 0 ? estimate(costs, guests, currency) : null;
  const packages = (sample.packages ?? []).map((p) => {
    const price = parseMajorToMinor(prices[p.id] ?? "", currency);
    const costsFor = p.costs.map((c) => ({
      ...c,
      amountMinor: typeof price === "number" ? price : null,
    }));
    return {
      ...p,
      price: typeof price === "number" ? price : null,
      est: estimate(costsFor, guests, currency),
    };
  });
  const handover = sample.handover ?? null;
  const saveLabel =
    handover === "booking"
      ? "Save and record the booking"
      : handover === "payment"
        ? "Save and record the payment"
        : sample.record.saved
          ? `Save to this ${sample.record.kind}`
          : `Save to your ${sample.record.kind}s`;

  const header = (
    <PageHeader
      title={displayName || sample.file.name}
      detail={displayName ? `${sample.kindLabel} · ${sample.file.name}` : sample.kindLabel}
      meta={<PrototypeNote />}
      action={
        <ButtonLink href={nextHref} variant="outline" size="sm">
          Next file
        </ButtonLink>
      }
    />
  );

  if (!sample.read)
    return (
      <div className="space-y-5 md:space-y-6">
        {header}
        <GuidedForm sample={sample} nextHref={nextHref} nextName={nextName} listHref={listHref} />
      </div>
    );

  if (mode === "saved")
    return (
      <div className="space-y-5 md:space-y-6">
        {header}
        <div className="max-w-[45rem]">
          <SavedPanel
            title={
              handover === "booking"
                ? "Record a booking would open next"
                : handover === "payment"
                  ? "Record a payment would open next"
                  : sample.record.saved
                    ? `${displayName} would be updated`
                    : `${displayName} would be in your ${sample.record.kind}s`
            }
            nextHref={nextHref}
            nextName={nextName}
            listHref={listHref}
            onBack={() => setMode("check")}
          >
            {handover ? (
              <p>{handoverLine(sample, displayName)}</p>
            ) : (
              <p>{savedLine(sample, displayName, est, packages.length, toKnow.length, useFile)}</p>
            )}
            {!handover && (sample.included.length > 0 || toKnow.length > 0) && (
              <RecordPreview name={displayName} included={sample.included} toKnow={toKnow} />
            )}
            {sample.stillToAsk.length > 0 && (
              <p>
                Its {sample.stillToAsk.length} things to ask would wait in Still to ask, ready to
                copy into your reply.
              </p>
            )}
          </SavedPanel>
        </div>
      </div>
    );

  const fixing = mode === "fix";
  return (
    <div className="space-y-5 md:space-y-6">
      {header}
      <div className="lg:grid lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-start lg:gap-8">
        <div className="min-w-0 space-y-4">
          <article
            aria-labelledby="new-look-card"
            className="space-y-5 rounded-card border border-border-hairline bg-surface p-4 sm:p-5"
            data-testid="new-look-card"
          >
            <div className="space-y-1.5">
              {/* Like a card's Edit: one place, beside what it changes, on every screen size. */}
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <Badge tone={sample.record.saved ? "info" : "confirmed"}>
                  {sample.record.saved
                    ? `Adds to your saved ${kindWord(sample)}`
                    : `New ${kindWord(sample)}`}
                </Badge>
                {!handover && (
                  <Button
                    ref={fixButton}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      focusAfter.current = fixing ? "button" : "fix";
                      setMode(fixing ? "check" : "fix");
                    }}
                  >
                    {fixing ? "Done fixing" : "Fix something"}
                  </Button>
                )}
              </div>
              <h2 id="new-look-card" className="text-title font-semibold">
                {sample.what}
              </h2>
              {fixing && (
                <div ref={fixArea} className="pt-2">
                  <TextField
                    label="Name"
                    value={name}
                    maxLength={160}
                    autoComplete="off"
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
              )}
            </div>

            {est && (
              <EstimateBox
                headline={estimateHeadline(est, currency)}
                forWhom={sample.estimateFor ?? ""}
                note={sample.estimateNote}
              >
                {fixing ? (
                  <CostEditor
                    drafts={drafts}
                    est={est}
                    onChange={setDrafts}
                    onAdd={() => {
                      const id = `added-${drafts.length + 1}`;
                      setDrafts([
                        ...drafts,
                        {
                          id,
                          description: "",
                          mode: "fixed",
                          amount: "",
                          count: "",
                          rate: "",
                          percentBase: false,
                        },
                      ]);
                      setFocusCost(id);
                    }}
                  />
                ) : (
                  <AddsUp est={est} costs={costs} onShow={show} />
                )}
              </EstimateBox>
            )}

            {packages.length > 0 && (
              <section aria-labelledby="new-look-packages" className="space-y-3">
                <h3 id="new-look-packages" className="text-label-lg font-semibold">
                  {packages.length} packages, {sample.estimateFor}
                </h3>
                <ul className="grid gap-3 sm:grid-cols-3">
                  {packages.map((p) => (
                    <li
                      key={p.id}
                      className="space-y-1 rounded-card bg-surface-sunken p-4"
                      data-testid="new-look-package"
                    >
                      <p className="text-label-lg font-semibold">{p.name}</p>
                      <p className="text-title">{estimateHeadline(p.est, currency)}</p>
                      {fixing ? (
                        <TextField
                          label={`${p.name}, per guest`}
                          prefix={currencySymbol(currency)}
                          value={prices[p.id] ?? ""}
                          inputMode="decimal"
                          autoComplete="off"
                          onChange={(e) => setPrices({ ...prices, [p.id]: e.target.value })}
                        />
                      ) : (
                        <p className="text-body-sm text-ink-muted">
                          {p.price === null ? "Price not given" : `${money(p.price)} a guest`}
                        </p>
                      )}
                      <p className="text-body-md">{p.note}</p>
                      <SeeWhere where={p.where} about={p.name} onShow={show} />
                    </li>
                  ))}
                </ul>
                {sample.estimateNote && (
                  <p className="text-body-sm text-ink-muted">{sample.estimateNote}</p>
                )}
              </section>
            )}

            {handover && (
              <h3 className="text-label-lg font-semibold">
                {handover === "booking" ? "From the contract" : "From the receipt"}
              </h3>
            )}
            {sample.glance.length > 0 && (
              <dl
                className="divide-y divide-border-hairline border-t border-border-hairline"
                data-testid="new-look-glance"
              >
                {sample.glance.map((g) => (
                  <div
                    key={g.label}
                    className="grid gap-x-4 gap-y-0.5 py-3 sm:grid-cols-[9rem_minmax(0,1fr)]"
                  >
                    <dt className="text-body-sm text-ink-muted">{g.label}</dt>
                    <dd className="space-y-0.5">
                      <p className="text-body-md font-semibold wrap-anywhere">{g.value}</p>
                      <p className="flex flex-wrap items-center gap-x-3">
                        {g.good && (
                          <Badge sentence tone="confirmed">
                            {g.good}
                          </Badge>
                        )}
                        {g.careful && (
                          <Badge sentence tone="pending">
                            {g.careful}
                          </Badge>
                        )}
                        <SeeWhere where={g.where} about={g.label} onShow={show} />
                      </p>
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            {sample.conflict && (
              <SegmentedField
                label={`${sample.conflict.label}: you saved ${sample.conflict.saved}, the file says ${sample.conflict.file}`}
                name="new-look-conflict"
                defaultValue={useFile ? "file" : "saved"}
                className="rounded-control bg-surface-sunken p-3"
                options={[
                  { value: "saved", label: `Keep ${sample.conflict.saved}` },
                  { value: "file", label: `Use ${sample.conflict.file}` },
                ]}
                onChange={(v) => setUseFile(v === "file")}
              />
            )}

            {sample.spaces && sample.spaces.length > 0 && (
              <CardSection id="new-look-spaces" title="Spaces">
                <ul className="space-y-1">
                  {sample.spaces.map((s) => (
                    <li key={s.name} className="flex flex-wrap items-center gap-x-3 text-body-md">
                      <span>
                        <span className="font-semibold">{s.name}</span>: {s.seated} seated,{" "}
                        {s.standing} standing
                      </span>
                      <SeeWhere where={s.where} about={s.name} onShow={show} />
                    </li>
                  ))}
                </ul>
              </CardSection>
            )}

            {(sample.included.length > 0 ||
              sample.notInFile.length > 0 ||
              toKnow.length > 0 ||
              fixing) && (
              <CardSection id="new-look-included" title="What's included">
                {sample.included.length > 0 && (
                  <ul className="space-y-2" data-testid="new-look-needs">
                    {sample.included.map((i) => (
                      <li key={i.need} className="space-y-0.5">
                        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="text-body-md font-semibold">{i.need}</span>
                          <Badge tone={STATUS_TONES[i.status]}>
                            {inclusionStatusLabel(i.status)}
                          </Badge>
                        </p>
                        <p className="flex flex-wrap items-center gap-x-3 text-body-md">
                          <span>{i.plain}</span>
                          <SeeWhere where={i.where} about={i.need} onShow={show} />
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
                {sample.notInFile.length > 0 && (
                  <p className="text-body-sm text-ink-muted" data-testid="new-look-not-in-file">
                    Not in the file: {sample.notInFile.join(", ")}.
                  </p>
                )}
                {(toKnow.length > 0 || fixing) && (
                  <div className="space-y-2 pt-2" data-testid="new-look-to-know">
                    <h4 className="text-label-lg font-semibold">Good to know</h4>
                    {toKnow.length > 0 && (
                      <ul className="space-y-1">
                        {toKnow.map((k, i) => (
                          <li
                            key={k.text}
                            className={cn(
                              "flex items-center gap-x-3 text-body-md",
                              fixing ? "justify-between" : "flex-wrap",
                            )}
                          >
                            <span className="min-w-0 wrap-anywhere">{k.text}</span>
                            {fixing ? (
                              <button
                                type="button"
                                aria-label={`Remove “${k.text}”`}
                                onClick={() => setToKnow(toKnow.filter((_, j) => j !== i))}
                                className="-my-2.5 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-surface-sunken hover:text-ink"
                              >
                                <Trash2 aria-hidden="true" className="size-4" />
                              </button>
                            ) : (
                              <SeeWhere where={k.where} about={k.text} onShow={show} />
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {fixing && (
                      <div className="flex flex-wrap items-end gap-3">
                        <div className="min-w-0 flex-1 basis-56">
                          <TextField
                            label="Add something good to know"
                            value={newToKnow}
                            maxLength={200}
                            autoComplete="off"
                            placeholder="e.g. No confetti or open flames"
                            onChange={(e) => setNewToKnow(e.target.value)}
                          />
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={newToKnow.trim() === ""}
                          onClick={() => {
                            setToKnow([...toKnow, { text: newToKnow.trim() }]);
                            setNewToKnow("");
                          }}
                        >
                          Add
                        </Button>
                      </div>
                    )}
                    <p className="text-body-sm text-ink-muted">
                      Rules and limits, such as a curfew. Kept in the {sample.record.kind}&apos;s
                      What&apos;s included, so you see them when comparing.
                    </p>
                  </div>
                )}
              </CardSection>
            )}

            {sample.contact && sample.contact.length > 0 && (
              <CardSection id="new-look-contact" title="Contact">
                <ul className="space-y-1">
                  {sample.contact.map((c) => (
                    <li key={c.text} className="flex flex-wrap items-center gap-x-3 text-body-md">
                      <span className="wrap-anywhere">{c.text}</span>
                      <SeeWhere where={c.where} about={c.text} onShow={show} />
                    </li>
                  ))}
                </ul>
              </CardSection>
            )}

            <StillToAskFold name={displayName} questions={sample.stillToAsk} />
          </article>

          <div
            data-sticky-bar
            className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex items-center gap-3 rounded-card border border-border-hairline bg-surface p-3 shadow-ambient-md sm:p-4 lg:bottom-4"
          >
            <Button
              type="button"
              onClick={() => setMode("saved")}
              className="w-full shrink-0 sm:w-auto"
            >
              {saveLabel}
            </Button>
            {handover && (
              <p className="hidden text-body-sm text-ink-muted sm:block">
                {handover === "booking"
                  ? "Then Record a booking opens with these filled in. Nothing is booked until you confirm there."
                  : "Then Record a payment opens with these filled in. Nothing is recorded until you confirm there."}
              </p>
            )}
          </div>
        </div>

        <div className="mt-4 min-w-0 lg:sticky lg:top-20 lg:mt-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={fileOpen}
            aria-controls="new-look-file-wrap"
            onClick={() => setFileOpen(!fileOpen)}
            className="lg:hidden"
          >
            {fileOpen ? "Hide the file" : "See the file"}
          </Button>
          <div
            id="new-look-file-wrap"
            className={cn("mt-3 lg:mt-0 lg:block", fileOpen ? "block" : "hidden")}
          >
            <FilePanel file={sample.file} target={target} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** What a contract's or receipt's save would open, in a sentence. */
function handoverLine(s: Sample, name: string): string {
  return s.handover === "booking"
    ? `In the real app, the contract would be kept with ${name}, then Record a booking would open with the total, the deposit and the balance date filled in, for you to check. Nothing is booked until you confirm there.`
    : `In the real app, the receipt would be kept with ${name}, then Record a payment would open on its booking with $1,200, the date and the card's last four digits filled in, for you to check. Nothing is recorded until you confirm there, and recording a payment never moves money.`;
}

/** Where the card's What's included and Good to know would be kept: the record's own tab. */
function RecordPreview({
  name,
  included,
  toKnow,
}: {
  name: string;
  included: Sample["included"];
  toKnow: Sample["toKnow"];
}) {
  return (
    <section
      aria-labelledby="new-look-record-preview"
      className="space-y-3 rounded-card border border-border-hairline p-4"
      data-testid="new-look-record-preview"
    >
      <div className="space-y-0.5">
        <p className="text-body-sm text-ink-muted">On {name}&apos;s page</p>
        <h3 id="new-look-record-preview" className="text-title font-semibold">
          What&apos;s included
        </h3>
      </div>
      {included.length > 0 && (
        <ul className="divide-y divide-border-hairline">
          {included.map((i) => (
            <li key={i.need} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="text-body-md font-semibold">{i.need}</span>
              <Badge tone={STATUS_TONES[i.status]}>{inclusionStatusLabel(i.status)}</Badge>
              <span className="basis-full text-body-sm text-ink-muted">{i.plain}</span>
            </li>
          ))}
        </ul>
      )}
      {toKnow.length > 0 && (
        <div className="space-y-1 border-t border-border-hairline pt-3">
          <h4 className="text-label-lg font-semibold">Good to know</h4>
          <ul className="list-disc space-y-0.5 pl-5 text-body-md">
            {toKnow.map((k) => (
              <li key={k.text}>{k.text}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** What a save would have done, in a sentence. */
function savedLine(
  s: Sample,
  name: string,
  est: Estimate | null,
  packageCount: number,
  toKnowCount: number,
  useFile: boolean,
): string {
  if (packageCount > 0)
    return `In the real app, ${name} would now be in your vendors with ${packageCount} packages to compare side by side.`;
  if (est)
    return `In the real app, ${name} would ${s.record.saved ? "get" : "now have"} this quote: ${estimateHeadline(est, currency).toLocaleLowerCase("en-US")} ${s.estimateFor ?? ""}, ready to compare.`;
  const parts = [
    s.spaces?.length ? `${s.spaces.length} spaces` : null,
    s.included.length > 0 ? "what's included" : null,
    toKnowCount > 0 ? `${toKnowCount === 1 ? "a rule" : `${toKnowCount} rules`} to know` : null,
    s.contact?.length ? "contact details" : null,
  ].filter((p): p is string => p !== null);
  const list =
    parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  const capacity = s.conflict
    ? ` Seated guests would ${useFile ? `change to ${s.conflict.file}` : `stay ${s.conflict.saved}`}.`
    : "";
  return `In the real app, ${name} would get ${list} from this ${s.kindLabel.toLocaleLowerCase("en-US")}.${capacity}`;
}

function EstimateBox({
  headline,
  forWhom,
  note,
  children,
}: {
  headline: string;
  forWhom: string;
  note?: string | undefined;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby="new-look-estimate"
      className="space-y-3 rounded-card bg-surface-sunken p-4"
      data-testid="new-look-estimate"
    >
      <div className="space-y-1">
        <h3 id="new-look-estimate" className="text-figure" aria-live="polite">
          {headline} <span className="text-body-md font-normal">{forWhom}</span>
        </h3>
        <p className="text-body-sm text-ink-muted">
          An estimate from the file, not a booking.{note ? ` ${note}` : ""}
        </p>
      </div>
      {children}
    </section>
  );
}

/** "How it adds up": each cost in words, its figure, and where the file says it. */
function AddsUp({
  est,
  costs,
  onShow,
}: {
  est: Estimate;
  costs: SampleCost[];
  onShow: (where: string) => void;
}) {
  return (
    <MoreDetails label="How it adds up" summary="" className="bg-surface">
      <ul className="divide-y divide-border-hairline" data-testid="new-look-adds-up">
        {est.lines.map((l, i) => (
          <li key={l.id} className="flex flex-wrap items-start justify-between gap-x-4 py-2">
            <div className="min-w-0">
              <p className="text-body-md font-semibold">{l.description}</p>
              <p className="flex flex-wrap items-center gap-x-3 text-body-sm text-ink-muted">
                {l.how && <span>{l.how}</span>}
                <SeeWhere where={costs[i]?.where} about={l.description} onShow={onShow} />
              </p>
            </div>
            <p className="text-body-md font-semibold">
              {l.amountMinor === null ? "Not known yet" : money(l.amountMinor)}
            </p>
          </li>
        ))}
      </ul>
    </MoreDetails>
  );
}

/** Fixing the costs: each one's name and figure, in plain words; the estimate follows as you type. */
function CostEditor({
  drafts,
  est,
  onChange,
  onAdd,
}: {
  drafts: CostDraft[];
  est: Estimate;
  onChange: (drafts: CostDraft[]) => void;
  onAdd: () => void;
}) {
  const set = (i: number, patch: Partial<CostDraft>) =>
    onChange(drafts.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const symbol = currencySymbol(currency);
  return (
    <div className="space-y-4" data-testid="new-look-cost-editor">
      <ul className="divide-y divide-border-hairline">
        {drafts.map((d, i) => {
          const amountBad =
            d.amount.trim() !== "" && parseMajorToMinor(d.amount, currency) === undefined;
          return (
            <li key={d.id} className="space-y-3 py-3 first:pt-0">
              <div className="flex items-start gap-2">
                <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
                  <TextField
                    data-cost={d.id}
                    label="What it's for"
                    value={d.description}
                    maxLength={120}
                    autoComplete="off"
                    onChange={(e) => set(i, { description: e.target.value })}
                  />
                  {d.mode === "percent" ? (
                    <TextField
                      label={`${d.description || "Percentage"}, percent`}
                      value={d.rate}
                      inputMode="decimal"
                      autoComplete="off"
                      suffix="%"
                      hint={est.lines[i]?.how || undefined}
                      onChange={(e) => set(i, { rate: e.target.value })}
                    />
                  ) : (
                    <TextField
                      label={
                        d.mode === "per_guest"
                          ? "Price per guest"
                          : d.mode === "quantity"
                            ? "Price each"
                            : "Amount"
                      }
                      value={d.amount}
                      prefix={symbol}
                      inputMode="decimal"
                      autoComplete="off"
                      error={amountBad ? "Enter an amount like 145 or 95.50." : undefined}
                      onChange={(e) => set(i, { amount: e.target.value })}
                    />
                  )}
                  {(d.mode === "per_guest" || d.mode === "quantity") && (
                    <TextField
                      label={d.mode === "per_guest" ? "Minimum guests" : "How many"}
                      value={d.count}
                      inputMode="numeric"
                      autoComplete="off"
                      onChange={(e) => set(i, { count: e.target.value })}
                    />
                  )}
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${d.description || "this cost"}`}
                  onClick={() => onChange(drafts.filter((_, j) => j !== i))}
                  className="mt-7 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-surface hover:text-ink"
                >
                  <Trash2 aria-hidden="true" className="size-5" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <Button type="button" variant="outline" size="sm" onClick={onAdd}>
        <Plus aria-hidden="true" className="size-4" />
        Add a cost
      </Button>
      <p className="text-body-sm text-ink-muted">
        Leave an amount blank if the file doesn&apos;t say; it isn&apos;t counted as zero.
      </p>
    </div>
  );
}

/** Says this is a prototype with sample files, once, under the title. */
export function PrototypeNote() {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm">
      <Badge tone="ceremony">Prototype</Badge>
      <span className="text-ink-muted">Sample files. Nothing here is saved.</span>
    </p>
  );
}
