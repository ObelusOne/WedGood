"use client";

import { useState } from "react";
import { useCelebrationsEnabled } from "./use-celebrations";

/** The off switch for celebrations (RF-05D, D7): applied at once, kept in this browser. */
export function CelebrationsChoice() {
  const { enabled, setEnabled } = useCelebrationsEnabled();
  const [announce, setAnnounce] = useState("");

  return (
    <div className="space-y-3">
      <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-control border border-border-control bg-surface px-4 py-3 text-body-md text-ink has-[:checked]:border-action-primary has-[:checked]:bg-selected-subtle">
        <input
          type="checkbox"
          name="celebrations"
          checked={enabled}
          onChange={(e) => {
            setEnabled(e.target.checked);
            setAnnounce(e.target.checked ? "Celebrations are on." : "Celebrations are off.");
          }}
          aria-describedby="celebrations-hint"
          className="mt-0.5 size-5 shrink-0 accent-action-secondary"
        />
        <span className="min-w-0 space-y-0.5">
          <span className="block font-semibold">Show small celebrations</span>
          <span id="celebrations-hint" className="block text-body-sm text-ink-muted">
            A brief gold flourish and a kind word when you finish a task, record a booking or hear
            back from guests. It stays still if your device asks for less motion.
          </span>
        </span>
      </label>
      <p role="status" className="text-body-sm text-ink-muted">
        {announce}
      </p>
    </div>
  );
}
