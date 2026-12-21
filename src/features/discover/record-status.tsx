"use client";

import { ChevronDown } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TrayButton, useTrayClose } from "@/components/ui/tray";

/**
 * The record's status at its head (ADR-052): the same pill every member sees, with a chevron for
 * those who may change it. It opens Planning (status, hold date and availability, each saving as it
 * changes). Marking as chosen is a status too, so it starts here: the Planning tray closes and the
 * choose tray opens, one tray at a time. `?choose=1` still opens the choose tray directly.
 */
export function RecordStatus({
  name,
  stage,
  tone,
  planning,
  choose,
}: {
  name: string;
  /** The stage's label, such as "Saved". */
  stage: string;
  tone: BadgeTone;
  /** The Planning controls, or null for a member who may not change them (a plain pill). */
  planning: ReactNode | null;
  /** The choose form, when choosing starts here rather than from the header's main button. */
  choose: ReactNode | null;
}) {
  const [choosing, setChoosing] = useState(false);
  const chooseNext = useRef(false);
  const opener = useRef<HTMLButtonElement>(null);

  if (planning === null) return <Badge tone={tone}>{stage}</Badge>;

  return (
    <>
      <TrayButton
        title={`Planning for ${name}`}
        description="Each change saves as you make it. None of this books anything."
        trigger={(open) => (
          <button
            ref={opener}
            type="button"
            onClick={open}
            // The pill stays small; the button around it is a full-size target.
            className="-my-2 inline-flex min-h-11 items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <Badge tone={tone}>
              <span className="sr-only">Status: </span>
              {stage}
              <ChevronDown aria-hidden="true" className="-mr-1 size-4" />
            </Badge>
          </button>
        )}
        onClosed={() => {
          if (!chooseNext.current) return;
          chooseNext.current = false;
          setChoosing(true);
        }}
      >
        <div className="space-y-5">
          {choose && (
            <ChooseLauncher
              onChoose={() => {
                chooseNext.current = true;
              }}
            />
          )}
          {planning}
        </div>
      </TrayButton>
      {choose && (
        <TrayButton
          title={`Choose ${name}`}
          trigger={() => null}
          isOpen={choosing}
          openOnParam="choose"
          onClosed={() => {
            setChoosing(false);
            opener.current?.focus();
          }}
        >
          {choose}
        </TrayButton>
      )}
    </>
  );
}

/** Inside Planning: closes it, then the choose tray opens once it has gone. */
function ChooseLauncher({ onChoose }: { onChoose: () => void }) {
  const close = useTrayClose();
  return (
    <div className="space-y-1 border-b border-border-hairline pb-5">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          onChoose();
          close();
        }}
      >
        Mark as chosen
      </Button>
      <p className="text-body-sm text-ink-muted">
        Choose the events it&apos;s for and tidy up the other options. It isn&apos;t a booking.
      </p>
    </div>
  );
}
