/**
 * Share invitations by hand (ADR-078, INV-4): the prepared invitations that have no link yet, each
 * one a link to make when the couple chooses to copy, download or print it. An invitation grouped
 * into an all-events link (a party) is shared through that one link. People without an email
 * address are listed apart, since sharing by hand is the only way to reach them; the rest can be
 * shared by hand too. Pure: the server reads the rows and the database re-checks everything.
 */

export const SHARE_LIMIT = 200;

export type ShareKind = "event" | "party";

export type ShareUnit = {
  kind: ShareKind;
  id: string;
  version: number;
  label: string;
  household: boolean;
  /** Who is on it, with the events (by name) each is invited to. */
  guests: { name: string; events: string[] }[];
  /** Every event the link covers, by name, in the order guests see them. */
  events: string[];
  /** Someone on it has an email address. */
  hasEmail: boolean;
};

export type ShareInvitationRow = {
  id: string;
  eventId: string;
  householdId: string | null;
  label: string;
  expiresAt: string;
  revokedAt: string | null;
  partyId: string | null;
  issued: boolean;
  version: number;
};
export type SharePartyRow = {
  id: string;
  householdId: string | null;
  label: string;
  expiresAt: string;
  revokedAt: string | null;
  issued: boolean;
  version: number;
};
export type ShareMemberRow = {
  invitationId: string;
  eventId: string;
  guestId: string;
  active: boolean;
};

export type ShareList = {
  units: ShareUnit[];
  /** Prepared invitations whose end date passed before anyone shared them. */
  ended: number;
};

export function shareKey(unit: Pick<ShareUnit, "kind" | "id">): string {
  return `${unit.kind}:${unit.id}`;
}

/**
 * The prepared invitations still waiting for a link. Revoked, issued and ended ones are left out
 * (an ended one can't be opened, and the guests can be prepared again). Sorted by label.
 */
export function shareUnits(input: {
  invitations: readonly ShareInvitationRow[];
  parties: readonly SharePartyRow[];
  members: readonly ShareMemberRow[];
  guests: ReadonlyMap<string, { name: string; email: string | null }>;
  /** Event names, in the order guests see them. */
  events: readonly { id: string; name: string }[];
  now: Date;
}): ShareList {
  const order = new Map(input.events.map((e, i) => [e.id, i]));
  const eventName = new Map(input.events.map((e) => [e.id, e.name]));
  const named = (ids: Iterable<string>) =>
    [...new Set(ids)]
      .sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99))
      .map((id) => eventName.get(id) ?? "Event");
  const membersOf = new Map<string, ShareMemberRow[]>();
  for (const m of input.members) {
    if (!m.active) continue;
    const list = membersOf.get(m.invitationId) ?? [];
    list.push(m);
    membersOf.set(m.invitationId, list);
  }
  const live = (row: { revokedAt: string | null; issued: boolean }) =>
    row.revokedAt === null && !row.issued;
  const isEnded = (row: { expiresAt: string }) => new Date(row.expiresAt) <= input.now;

  const units: ShareUnit[] = [];
  let ended = 0;
  const build = (
    kind: ShareKind,
    row: { id: string; version: number; label: string; householdId: string | null },
    invitations: readonly ShareInvitationRow[],
  ) => {
    const people = new Map<string, string[]>();
    for (const inv of invitations) {
      for (const m of membersOf.get(inv.id) ?? []) {
        people.set(m.guestId, [...(people.get(m.guestId) ?? []), m.eventId]);
      }
    }
    if (people.size === 0) return;
    const guests = [...people].map(([id, events]) => ({
      name: input.guests.get(id)?.name ?? "Guest",
      events: named(events),
      email: input.guests.get(id)?.email ?? null,
    }));
    guests.sort((a, b) => a.name.localeCompare(b.name));
    units.push({
      kind,
      id: row.id,
      version: row.version,
      label: row.label,
      household: row.householdId !== null,
      guests: guests.map(({ name, events }) => ({ name, events })),
      events: named(invitations.map((i) => i.eventId)),
      hasEmail: guests.some((g) => g.email !== null && g.email.trim() !== ""),
    });
  };

  for (const party of input.parties) {
    if (!live(party)) continue;
    if (isEnded(party)) {
      ended += 1;
      continue;
    }
    build(
      "party",
      party,
      input.invitations.filter((i) => i.partyId === party.id && i.revokedAt === null),
    );
  }
  for (const inv of input.invitations) {
    if (inv.partyId !== null || !live(inv)) continue;
    if (isEnded(inv)) {
      ended += 1;
      continue;
    }
    build("event", inv, [inv]);
  }
  units.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  return { units, ended };
}

/** Ticked at first: the people only sharing by hand can reach. */
export function defaultShareSelection(units: readonly ShareUnit[]): Set<string> {
  return new Set(
    units
      .filter((u) => !u.hasEmail)
      .slice(0, SHARE_LIMIT)
      .map(shareKey),
  );
}

/** "Make 3 links" for the button, naming the people they cover. */
export function shareButtonLabel(links: number, people: number): string {
  if (links === 0) return "Make links";
  const who = `${people} ${people === 1 ? "guest" : "guests"}`;
  return `Make ${links} ${links === 1 ? "link" : "links"} · ${who}`;
}

/** What making the links does, said before the couple confirms. */
export function sharePreviewLines(links: number, people: number): string[] {
  if (links === 0) return ["Tick an invitation to make its link."];
  return [
    `${links} ${links === 1 ? "link" : "links"} will be made, for ${people} ${people === 1 ? "guest" : "guests"}. Each one is marked Shared by you, and its guests move from Not sent yet to Waiting.`,
    "The links are shown only once, on the next screen: copy them, download the spreadsheet or print the QR codes before you leave.",
    "Nothing is sent by the app.",
  ];
}
