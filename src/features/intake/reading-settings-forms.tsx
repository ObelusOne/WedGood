"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import {
  setReadingEnabled,
  testReadingConnection,
  type ReadingActionState,
} from "@/server/intake/reading-actions";

const idle: ReadingActionState = { status: "idle" };

function Result({ state }: { state: ReadingActionState }) {
  return (
    <p
      role={state.status === "error" ? "alert" : "status"}
      className={
        state.status === "error" ? "text-body-md text-danger" : "text-body-md text-ink-muted"
      }
    >
      {state.status === "idle" ? "" : state.message}
    </p>
  );
}

/** The owner's switch (INTAKE-6). */
export function ReadingSwitch({ workspaceId, enabled }: { workspaceId: string; enabled: boolean }) {
  const [state, action, pending] = useActionState(setReadingEnabled, idle);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="enabled" value={enabled ? "off" : "on"} />
      <Button type="submit" variant={enabled ? "outline" : "primary"} disabled={pending}>
        {pending ? "Saving…" : enabled ? "Turn reading off" : "Turn reading on"}
      </Button>
      <Result state={state} />
    </form>
  );
}

/** Reads the built-in made-up sample with the configured provider. */
export function TestConnection({ workspaceId, live }: { workspaceId: string; live: boolean }) {
  const [state, action, pending] = useActionState(testReadingConnection, idle);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Testing…" : "Test the connection"}
      </Button>
      <p className="text-body-sm text-ink-muted">
        {live
          ? "Sends one short made-up florist email to the reading service, about a cent. Nothing from your wedding is sent."
          : "Reads one of the built-in sample files. Nothing is sent anywhere."}
      </p>
      <Result state={state} />
    </form>
  );
}
