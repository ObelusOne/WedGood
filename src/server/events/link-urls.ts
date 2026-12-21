import "server-only";
import { parsePublicEnv } from "@/lib/env";

/** The page a guest opens for one event's link. Null when the app's address is not configured. */
export function eventLinkUrl(raw: string): string | null {
  return linkUnder(`/rsvp/${raw}`);
}

/** The page a guest opens for one link covering all their events (UX-06). */
export function partyLinkUrl(raw: string): string | null {
  return linkUnder(`/rsvp/party/${raw}`);
}

/** Whether links can be built at all. Checked before anything that makes a link no one could show. */
export function linkAddressConfigured(): boolean {
  return eventLinkUrl("check") !== null;
}

function linkUnder(path: string): string | null {
  try {
    return new URL(path, parsePublicEnv(process.env).appUrl).toString();
  } catch {
    return null;
  }
}
