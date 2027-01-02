"use client";

import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChoiceChip } from "@/components/ui/choice-chip";
import { SegmentedField } from "@/components/ui/segmented-field";
import { TextAreaField } from "@/components/ui/text-area-field";
import { TextField } from "@/components/ui/text-field";
import { currencySymbol } from "@/domain/money/money";
import { parseMajorToMinor } from "@/domain/wedding/settings";
import { estimate, estimateHeadline } from "./estimate";
import { FilePanel } from "./file-panel";
import { SavedPanel, StillToAskFold } from "./pieces";
import { SAMPLE_WEDDING, type Sample } from "./samples";

const { guests, currency } = SAMPLE_WEDDING;
/** Common things included, by What's included's own names (needs, and Rentals' items). */
const INCLUDED = [
  "Tables",
  "Chairs",
  "Bar and drinks",
  "Lighting",
  "Setup and cleanup",
  "Coordination",
] as const;

/**
 * Entering a file the app didn't read (prototype): five questions a couple can answer from their
 * notes, not the full cost structure, with the card it makes shown as they type. Nothing is saved.
 */
export function GuidedForm({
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
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"venue" | "vendor">("venue");
  const [price, setPrice] = useState("");
  const [per, setPer] = useState<"total" | "guest">("total");
  const [holds, setHolds] = useState("");
  const [included, setIncluded] = useState<string[]>([]);
  const [catering, setCatering] = useState<"theirs" | "own" | "unknown">("unknown");
  const [notes, setNotes] = useState("");
  const [saved, setSaved] = useState(false);
  const [nameError, setNameError] = useState<string | undefined>();
  const nameRef = useRef<HTMLInputElement>(null);

  const amount = parseMajorToMinor(price, currency);
  const priceBad = price.trim() !== "" && amount === undefined;
  const est =
    typeof amount === "number"
      ? estimate(
          [
            {
              id: "quote",
              description: "Their price",
              mode: per === "guest" ? "per_guest" : "fixed",
              amountMinor: amount,
            },
          ],
          guests,
          currency,
        )
      : null;
  const capacity = /^\d{1,5}$/.test(holds.trim()) ? Number(holds.trim()) : null;
  const toKnow = notes
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const shownName = name.trim() || "Your new " + kind;

  if (saved)
    return (
      <div className="max-w-[45rem]">
        <SavedPanel
          title={`${shownName} would be in your ${kind}s`}
          nextHref={nextHref}
          nextName={nextName}
          listHref={listHref}
          onBack={() => setSaved(false)}
        >
          <p>
            In the real app, {shownName} would now be saved with what you entered
            {est
              ? `: ${estimateHeadline(est, currency).toLocaleLowerCase("en-US")} for your ${guests} guests`
              : ""}
            , and your notes kept with it.
          </p>
        </SavedPanel>
      </div>
    );

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-start lg:gap-8">
      <div className="min-w-0 space-y-4">
        <form
          noValidate
          aria-labelledby="new-look-guided"
          className="space-y-5 rounded-card border border-border-hairline bg-surface p-4 sm:p-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) {
              setNameError("Give it a name, such as Willow Barn.");
              nameRef.current?.focus();
              return;
            }
            setSaved(true);
          }}
        >
          <div className="space-y-1">
            <h2 id="new-look-guided" className="text-title font-semibold">
              Tell us about it
            </h2>
            <p className="text-body-sm text-ink-muted">
              The app didn&apos;t read these notes, so here are the few things worth saving. Skip
              anything you don&apos;t know.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
            <TextField
              ref={nameRef}
              label="Who is it?"
              value={name}
              maxLength={160}
              autoComplete="off"
              placeholder="e.g. Willow Barn"
              error={nameError}
              onChange={(e) => {
                setName(e.target.value);
                setNameError(undefined);
              }}
            />
            <SegmentedField
              label="A venue or a vendor?"
              name="new-look-kind"
              defaultValue={kind}
              options={[
                { value: "venue", label: "Venue" },
                { value: "vendor", label: "Vendor" },
              ]}
              onChange={(v) => setKind(v === "vendor" ? "vendor" : "venue")}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
            <TextField
              label="What did they quote?"
              value={price}
              prefix={currencySymbol(currency)}
              inputMode="decimal"
              autoComplete="off"
              error={priceBad ? "Enter an amount like 9000 or 95.50." : undefined}
              onChange={(e) => setPrice(e.target.value)}
            />
            <SegmentedField
              label="For"
              name="new-look-per"
              defaultValue={per}
              options={[
                { value: "total", label: "Whole day" },
                { value: "guest", label: "Per guest" },
              ]}
              onChange={(v) => setPer(v === "guest" ? "guest" : "total")}
            />
          </div>
          <TextField
            label="How many guests can it hold?"
            value={holds}
            inputMode="numeric"
            autoComplete="off"
            onChange={(e) => setHolds(e.target.value)}
          />
          <SegmentedField
            label="Catering"
            name="new-look-catering"
            defaultValue={catering}
            options={[
              { value: "theirs", label: "Theirs only" },
              { value: "own", label: "Bring your own" },
              { value: "unknown", label: "Not sure" },
            ]}
            onChange={(v) => setCatering(v === "theirs" || v === "own" ? v : "unknown")}
          />
          <fieldset className="space-y-2">
            <legend className="text-label-lg font-semibold">What&apos;s included?</legend>
            <div className="flex flex-wrap gap-2">
              {INCLUDED.map((item) => (
                <ChoiceChip
                  key={item}
                  checked={included.includes(item)}
                  onChange={() =>
                    setIncluded(
                      included.includes(item)
                        ? included.filter((x) => x !== item)
                        : [...included, item],
                    )
                  }
                >
                  {item}
                </ChoiceChip>
              ))}
            </div>
          </fieldset>
          <TextAreaField
            label="Good to know"
            hint="Rules and limits, one per line, such as a curfew or no confetti."
            value={notes}
            rows={3}
            maxLength={600}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="flex flex-wrap gap-3 border-t border-border-hairline pt-4">
            <Button type="submit" className="grow sm:grow-0">
              Save {name.trim() || `this ${kind}`}
            </Button>
          </div>
        </form>
      </div>

      <div className="mt-6 min-w-0 space-y-4 lg:sticky lg:top-20 lg:mt-0">
        <section
          aria-labelledby="new-look-preview"
          className="space-y-3 rounded-card border border-border-hairline bg-surface p-4"
          data-testid="new-look-preview"
        >
          <div className="space-y-1">
            <p id="new-look-preview" className="text-body-sm text-ink-muted">
              How it will look
            </p>
            <Badge tone="confirmed">New {kind}</Badge>
            <h2 className="text-title font-semibold wrap-anywhere">{shownName}</h2>
          </div>
          <div aria-live="polite" className="space-y-2">
            <p className="text-figure">
              {est ? estimateHeadline(est, currency) : "Price not known yet"}{" "}
              {est && per === "guest" && (
                <span className="text-body-md font-normal">for your {guests} guests</span>
              )}
            </p>
            {est && per === "guest" && est.lines[0]?.how && (
              <p className="text-body-sm text-ink-muted">{est.lines[0].how}</p>
            )}
            {capacity !== null &&
              (capacity >= guests ? (
                <Badge sentence tone="confirmed">
                  Holds {capacity.toLocaleString("en-US")}: fits your {guests}
                </Badge>
              ) : (
                <Badge sentence tone="pending">
                  Holds {capacity.toLocaleString("en-US")}: fewer than your {guests}
                </Badge>
              ))}
            {(catering !== "unknown" || included.length > 0 || toKnow.length > 0) && (
              <div className="space-y-2 border-t border-border-hairline pt-3">
                <h3 className="text-label-lg font-semibold">What&apos;s included</h3>
                {catering !== "unknown" && (
                  <p className="flex flex-wrap items-center gap-x-3 text-body-md">
                    <span className="font-semibold">Food</span>
                    <Badge tone={catering === "theirs" ? "info" : "neutral"}>
                      {catering === "theirs" ? "Theirs only" : "Not offered"}
                    </Badge>
                    <span className="basis-full text-body-sm text-ink-muted">
                      {catering === "theirs"
                        ? "You'll use their catering."
                        : "Bring your own caterer."}
                    </span>
                  </p>
                )}
                {included.length > 0 && (
                  <p className="text-body-md">
                    <span className="font-semibold">Included: </span>
                    {included.join(", ")}
                  </p>
                )}
                {toKnow.length > 0 && (
                  <div className="space-y-1" data-testid="new-look-preview-to-know">
                    <h4 className="text-label-lg font-semibold">Good to know</h4>
                    <ul className="list-disc space-y-0.5 pl-5 text-body-md">
                      {toKnow.map((t, i) => (
                        <li key={i}>{t}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
          {price.trim() === "" && (
            <p className="text-body-sm text-ink-muted">
              Add their price to see it for your guests.
            </p>
          )}
          <StillToAskFold name={name.trim()} questions={sample.stillToAsk} />
        </section>
        <FilePanel file={sample.file} target={null} />
      </div>
    </div>
  );
}
