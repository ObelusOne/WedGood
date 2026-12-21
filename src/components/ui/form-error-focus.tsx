"use client";

import { useEffect } from "react";

const submitterOf = (event: SubmitEvent): HTMLElement | null =>
  event.submitter instanceof HTMLElement ? event.submitter : null;

/**
 * After a form is submitted and comes back with field errors, move focus to the
 * first invalid field so keyboard and screen-reader users land on the problem,
 * opening any collapsed `<details>` section that holds it.
 * Mounted once in the workspace layout; every form that marks fields with
 * `aria-invalid` (all TextField/SelectField/TextAreaField errors do) benefits,
 * and no form needs its own effect.
 */
export function FormErrorFocus() {
  useEffect(() => {
    let submitted: HTMLFormElement | null = null;
    let submitter: HTMLElement | null = null;
    let expires = 0;
    let frame = 0;

    const onSubmit = (event: Event) => {
      if (event.target instanceof HTMLFormElement) {
        submitted = event.target;
        submitter = event instanceof SubmitEvent ? submitterOf(event) : null;
        expires = performance.now() + 8000;
      }
    };

    const check = () => {
      frame = 0;
      if (!submitted || performance.now() > expires || !submitted.isConnected) {
        submitted = null;
        return;
      }
      // While the save is still going, a field marked invalid is last attempt's error. Wait for the
      // answer (the button comes back) so focus lands on this attempt's problem, or stays on Save.
      if (
        submitter?.isConnected &&
        (submitter.matches(":disabled") || submitter.getAttribute("aria-disabled") === "true")
      )
        return;
      const invalid = submitted.querySelector<HTMLElement>("[aria-invalid='true']");
      if (invalid) {
        // A field inside a collapsed section can't take focus: open every section around it first.
        for (let el = invalid.parentElement; el; el = el.parentElement) {
          if (el instanceof HTMLDetailsElement && !el.open) el.open = true;
        }
        // A radio group (a segmented field) is marked invalid as a whole; focus its chosen option.
        const target =
          invalid instanceof HTMLFieldSetElement
            ? (invalid.querySelector<HTMLElement>("input:checked") ??
              invalid.querySelector<HTMLElement>("input"))
            : invalid;
        (target ?? invalid).focus({ preventScroll: false });
        submitted = null;
      }
    };

    const observer = new MutationObserver(() => {
      if (submitted && !frame) frame = window.requestAnimationFrame(check);
    });
    document.addEventListener("submit", onSubmit, true);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-invalid", "aria-disabled", "disabled"],
    });
    return () => {
      document.removeEventListener("submit", onSubmit, true);
      observer.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
