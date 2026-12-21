import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// RF-03C (decision D6): an event's start time, and what the guest projections may now say about when
// and where it is held. The projection must add times and the event's venue name and street address
// only, never one the couple has declined or cancelled, no private field, and nothing for a guest
// whose link is invalid. The page title is the couple's own field (set_guest_title).
// Real local Postgres, PostgREST and RLS. Every name below is synthetic.

let owner: TestUser;
let viewer: TestUser;
let wedding: string;

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const client = () => `c-${randomUUID().slice(0, 12)}`;
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const newToken = () => {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: sha(raw) };
};

async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return withSuperuser(async (db) => (await db.query(sql, params)).rows as T[]);
}
async function ok<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}

type EventView = {
  name: string;
  kind: string;
  localDate: string | null;
  timezone: string;
  startTime: string | null;
  place: { name: string; address: string | null } | null;
};
type View = {
  weddingName: string;
  guestTitle: string;
  siteSlug: string | null;
  event: EventView;
};
const view = async (raw: string) =>
  (await adminClient().rpc("rsvp_view", { p_token_hash: sha(raw), p_client: client() }))
    .data as View;

async function mkEvent(w: string, event: Record<string, unknown>) {
  return (await ok(
    owner.client.rpc("create_event", { p_wedding: w, p_event: { kind: "reception", ...event } }),
  )) as string;
}
async function mkInvitation(w: string, eventId: string) {
  const guest = (await ok(
    owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name: "Ada Example" } }),
  )) as string;
  const t = newToken();
  await ok(
    owner.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: eventId,
      p_groups: [{ guestIds: [guest], householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: future(30),
      p_token_hashes: [t.hash],
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
  return t;
}
async function mkVenue(w: string, name: string, address: Record<string, string> = {}) {
  const id = (await ok(
    owner.client.rpc("create_candidate", {
      p_wedding: w,
      p_kind: "venue",
      p_category: "venue",
      p_name: name,
    }),
  )) as string;
  if (address.street) {
    await q("update public.candidates set street_address=$2, locality_name=$3 where id=$1", [
      id,
      address.street,
      address.locality ?? null,
    ]);
  }
  return id;
}
const setStage = (candidate: string, stage: string) =>
  q("update public.candidates set stage=$2 where id=$1", [candidate, stage]);
// A first location is set against version 0: the event has no location record yet.
async function placeAt(w: string, event: string, venue: string) {
  await ok(
    owner.client.rpc("set_event_location", {
      p_wedding: w,
      p_event: event,
      p_expected_version: 0,
      p_candidate: venue,
      p_update_agenda: false,
    }),
  );
}

beforeAll(async () => {
  owner = await createUser("times-owner");
  viewer = await createUser("times-viewer");
  wedding = await createWedding(owner, { name: "Times Wedding", tz: "America/New_York" });
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      wedding,
      viewer.id,
    ]),
  );
});

describe("the event's start time", () => {
  it("is saved with the event, read back, and kept when an update leaves the key out", async () => {
    const e = await mkEvent(wedding, { name: "Dinner", startTime: "18:30" });
    expect(
      (
        await q<{ t: string }>(
          "select to_char(start_time,'HH24:MI') t from public.events where id=$1",
          [e],
        )
      )[0]!.t,
    ).toBe("18:30");

    // An update that says nothing about the time keeps it (the Event form always sends it, other
    // callers need not).
    await ok(
      owner.client.rpc("update_event", {
        p_wedding: wedding,
        p_event_id: e,
        p_expected_version: 1,
        p_event: { name: "Dinner", kind: "reception" },
      }),
    );
    const after = await q<{ t: string; version: number }>(
      "select to_char(start_time,'HH24:MI') t, version from public.events where id=$1",
      [e],
    );
    expect(after[0]).toEqual({ t: "18:30", version: 1 });

    // A time that is present changes it, and a blank one clears it; each is one audited change.
    await ok(
      owner.client.rpc("update_event", {
        p_wedding: wedding,
        p_event_id: e,
        p_expected_version: 1,
        p_event: { name: "Dinner", kind: "reception", startTime: "19:00" },
      }),
    );
    await ok(
      owner.client.rpc("update_event", {
        p_wedding: wedding,
        p_event_id: e,
        p_expected_version: 2,
        p_event: { name: "Dinner", kind: "reception", startTime: "" },
      }),
    );
    const cleared = await q<{ start_time: string | null; version: number }>(
      "select start_time, version from public.events where id=$1",
      [e],
    );
    expect(cleared[0]).toEqual({ start_time: null, version: 3 });
    const audit = await q<{ safe_changes: { changed: string[] } }>(
      "select safe_changes from public.audit_events where entity_id=$1 and action='event.updated' order by occurred_at, id",
      [e],
    );
    expect(audit.map((a) => a.safe_changes.changed)).toEqual([["startTime"], ["startTime"]]);
  });

  it("refuses anything that is not a clock time, and a viewer cannot set one", async () => {
    for (const startTime of ["6pm", "24:00", "18:60", "18:30:00", 1830]) {
      const r = await owner.client.rpc("create_event", {
        p_wedding: wedding,
        p_event: { name: `Bad ${String(startTime)}`, startTime },
      });
      expect(r.error, String(startTime)).not.toBeNull();
    }
    const denied = await viewer.client.rpc("create_event", {
      p_wedding: wedding,
      p_event: { name: "Viewer event", startTime: "18:00" },
    });
    expect(denied.error).not.toBeNull();
    expect(
      await q("select 1 from public.events where wedding_id=$1 and name='Viewer event'", [wedding]),
    ).toHaveLength(0);
  });
});

describe("what the guest's RSVP view says about when and where", () => {
  it("adds the start time and zone, and nothing else, to the event", async () => {
    const e = await mkEvent(wedding, {
      name: "Ceremony",
      kind: "ceremony",
      startTime: "16:00",
      localDate: "2027-06-12",
    });
    const t = await mkInvitation(wedding, e);
    const v = await view(t.raw);
    expect(v.event).toEqual({
      name: "Ceremony",
      kind: "ceremony",
      localDate: "2027-06-12",
      timezone: "America/New_York",
      startTime: "16:00",
      place: null,
    });
    // No private field anywhere in the reply.
    expect(JSON.stringify(v)).not.toMatch(/email|phone|token|household|notes|budget|capacity/i);
  });

  it("has no start time while the couple hasn't set one", async () => {
    const e = await mkEvent(wedding, { name: "Brunch", kind: "brunch" });
    const v = await view((await mkInvitation(wedding, e)).raw);
    expect(v.event.startTime).toBeNull();
  });

  it("names the event's venue as soon as the couple sets it, with its street address and town and nothing else", async () => {
    const e = await mkEvent(wedding, { name: "Reception" });
    const venue = await mkVenue(wedding, "Garden House", {
      street: "12 Elm Street",
      locality: "Bath",
    });
    await placeAt(wedding, e, venue);
    const t = await mkInvitation(wedding, e);

    // Guests are invited to the event, so they are told where it is, whatever stage the venue is at.
    for (const stage of ["saved", "considering", "chosen", "booked"]) {
      await setStage(venue, stage);
      expect((await view(t.raw)).event.place, stage).toEqual({
        name: "Garden House",
        address: "12 Elm Street, Bath",
      });
    }
    expect(Object.keys((await view(t.raw)).event.place!).sort()).toEqual(["address", "name"]);

    // A venue the couple has declined, cancelled or archived is not somewhere to send guests.
    for (const stage of ["declined", "cancelled"]) {
      await setStage(venue, stage);
      expect((await view(t.raw)).event.place, stage).toBeNull();
    }
    await setStage(venue, "booked");
    await q("update public.candidates set archived_at=now() where id=$1", [venue]);
    expect((await view(t.raw)).event.place).toBeNull();
  });

  it("shows no place for an event whose location the couple has not set", async () => {
    const e = await mkEvent(wedding, { name: "Unplaced" });
    await mkVenue(wedding, "Not This One", { street: "1 Other Road" });
    const v = await view((await mkInvitation(wedding, e)).raw);
    expect(v.event.place).toBeNull();
    expect(JSON.stringify(v)).not.toContain("Not This One");
  });

  it("gives a venue with no address a name alone", async () => {
    const e = await mkEvent(wedding, { name: "Welcome drinks" });
    const venue = await mkVenue(wedding, "The Old Barn");
    await placeAt(wedding, e, venue);
    await setStage(venue, "booked");
    const v = await view((await mkInvitation(wedding, e)).raw);
    expect(v.event.place).toEqual({ name: "The Old Barn", address: null });
  });

  it("never shows another wedding's venue", async () => {
    const other = await createUser("times-other");
    const otherWedding = await createWedding(other, { name: "Other Wedding" });
    const secret = (await ok(
      other.client.rpc("create_candidate", {
        p_wedding: otherWedding,
        p_kind: "venue",
        p_category: "venue",
        p_name: "Secret Hall",
      }),
    )) as string;
    await setStage(secret, "booked");
    const e = await mkEvent(wedding, { name: "Other event" });
    const v = await view((await mkInvitation(wedding, e)).raw);
    expect(JSON.stringify(v)).not.toContain("Secret Hall");
  });

  it("titles the page with the couple's own field, else their names, else the wedding's name", async () => {
    const w = await createWedding(owner, { name: "Names Wedding" });
    const e = await mkEvent(w, { name: "Party" });
    const t = await mkInvitation(w, e);
    // No partner names yet: the wedding's name. One name alone is not shown as a couple.
    expect((await view(t.raw)).guestTitle).toBe("Names Wedding");
    await q("update public.weddings set partner_one_name='Ada' where id=$1", [w]);
    expect((await view(t.raw)).guestTitle).toBe("Names Wedding");
    await q("update public.weddings set partner_two_name='Bo' where id=$1", [w]);
    expect((await view(t.raw)).guestTitle).toBe("Ada & Bo");

    // The couple's own title wins, is tidied, and clearing it returns to their names.
    const title = await ok(
      owner.client.rpc("set_guest_title", { p_wedding: w, p_title: "  Ada   and Bo  " }),
    );
    expect(title).toBe("Ada and Bo");
    expect((await view(t.raw)).guestTitle).toBe("Ada and Bo");
    await q("update public.weddings set partner_one_name='Cy' where id=$1", [w]);
    expect((await view(t.raw)).guestTitle).toBe("Ada and Bo");
    await ok(owner.client.rpc("set_guest_title", { p_wedding: w, p_title: "" }));
    expect((await view(t.raw)).guestTitle).toBe("Cy & Bo");
    // Neither partner name appears as its own key any more.
    expect(Object.keys(await view(t.raw))).not.toEqual(
      expect.arrayContaining(["partnerOne", "partnerTwo"]),
    );
  });

  it("returns a published site's slug, and nothing for an unpublished one", async () => {
    const w = await createWedding(owner, { name: "Slug Wedding" });
    const e = await mkEvent(w, { name: "Party" });
    const t = await mkInvitation(w, e);
    expect((await view(t.raw)).siteSlug).toBeNull();
    // A draft that was never published stays secret; a published one shows its (public) slug.
    const slug = `ada-bo-${randomUUID().slice(0, 8)}`;
    await q(
      "insert into public.wedding_sites (wedding_id, draft, slug) values ($1, '{}'::jsonb, $2)",
      [w, slug],
    );
    expect((await view(t.raw)).siteSlug).toBeNull();
    await q(
      "update public.wedding_sites set published='{}'::jsonb, published_at=now() where wedding_id=$1",
      [w],
    );
    expect((await view(t.raw)).siteSlug).toBe(slug);
  });

  it("refuses an unknown link as before", async () => {
    const r = await adminClient().rpc("rsvp_view", {
      p_token_hash: sha("not-a-real-token"),
      p_client: client(),
    });
    expect(r.data).toBeNull();
  });
});

describe("a party link", () => {
  it("carries the same times and places per event, and the title and slug once", async () => {
    const w = await createWedding(owner, { name: "Party Wedding", tz: "Europe/Rome" });
    await q("update public.weddings set partner_one_name='Cy', partner_two_name='Di' where id=$1", [
      w,
    ]);
    const hh = (
      await q<{ id: string }>(
        "insert into public.households (wedding_id, name) values ($1,'The Examples') returning id",
        [w],
      )
    )[0]!.id;
    const guest = (await ok(
      owner.client.rpc("create_guest", {
        p_wedding: w,
        p_guest: { name: "Ada Example" },
        p_household: hh,
      }),
    )) as string;
    const e1 = await mkEvent(w, {
      name: "Ceremony",
      kind: "ceremony",
      startTime: "15:00",
      localDate: "2027-06-12",
    });
    const e2 = await mkEvent(w, { name: "Dinner", localDate: "2027-06-12" });
    const venue = await mkVenue(w, "Villa Rosa", { street: "Via Roma 1", locality: "Siena" });
    await placeAt(w, e2, venue);
    await setStage(venue, "booked");
    const ids: string[] = [];
    for (const e of [e1, e2]) {
      const t = newToken();
      const rows = (await ok(
        owner.client.rpc("create_invitations", {
          p_wedding: w,
          p_event_id: e,
          p_groups: [{ guestIds: [guest], householdId: hh }],
          p_plus_one_quota: 0,
          p_expires_at: future(30),
          p_token_hashes: [t.hash],
          p_idempotency_key: `key-${randomUUID()}`,
        }),
      )) as { o_invitation_id: string }[];
      ids.push(rows[0]!.o_invitation_id);
    }
    const party = newToken();
    await ok(
      owner.client.rpc("create_party_link", {
        p_wedding: w,
        p_invitation_ids: ids,
        p_expires_at: future(30),
        p_token_hash: party.hash,
        p_idempotency_key: `party-${randomUUID()}`,
      }),
    );
    const r = await adminClient().rpc("rsvp_party_view", {
      p_token_hash: party.hash,
      p_client: client(),
    });
    const v = r.data as {
      guestTitle: string;
      siteSlug: string | null;
      events: ({ event: EventView } & Record<string, unknown>)[];
    };
    expect([v.guestTitle, v.siteSlug]).toEqual(["Cy & Di", null]);
    const byName = (n: string) => v.events.find((x) => x.event.name === n)!;
    expect(byName("Ceremony").event).toMatchObject({
      startTime: "15:00",
      place: null,
      timezone: "Europe/Rome",
    });
    expect(byName("Dinner").event).toMatchObject({
      startTime: null,
      place: { name: "Villa Rosa", address: "Via Roma 1, Siena" },
    });
    // Each event is stripped of the top-level keys, as it already was for the wedding's name.
    for (const e of v.events) {
      expect(Object.keys(e)).not.toContain("guestTitle");
      expect(Object.keys(e)).not.toContain("siteSlug");
      expect(Object.keys(e)).not.toContain("weddingName");
    }
  });
});

describe("set_guest_title", () => {
  it("is for owners and partners only, validated, versionless and audited without the text", async () => {
    const w = await createWedding(owner, { name: "Title Wedding" });
    const version = async () =>
      (await q<{ version: number }>("select version from public.weddings where id=$1", [w]))[0]!
        .version;
    const before = await version();
    await ok(owner.client.rpc("set_guest_title", { p_wedding: w, p_title: "The Big Day" }));
    expect(await version()).toBe(before);

    const audit = await q<{ safe_changes: unknown }>(
      "select safe_changes from public.audit_events where wedding_id=$1 and action='wedding.guest_title_changed'",
      [w],
    );
    expect(audit).toEqual([{ safe_changes: { set: true } }]);
    expect(JSON.stringify(audit)).not.toContain("Big Day");

    // The same value again writes nothing.
    await ok(owner.client.rpc("set_guest_title", { p_wedding: w, p_title: "The Big Day" }));
    expect(
      await q(
        "select 1 from public.audit_events where wedding_id=$1 and action='wedding.guest_title_changed'",
        [w],
      ),
    ).toHaveLength(1);

    const tooLong = await owner.client.rpc("set_guest_title", {
      p_wedding: w,
      p_title: "x".repeat(81),
    });
    expect(tooLong.error).not.toBeNull();

    // A viewer, a signed-in stranger and an unknown wedding are all refused the same way.
    const stranger = await createUser("title-stranger");
    for (const who of [viewer, stranger]) {
      const r = await who.client.rpc("set_guest_title", {
        p_wedding: wedding,
        p_title: "Hijacked",
      });
      expect(r.error?.code).toBe("42501");
    }
    const unknown = await owner.client.rpc("set_guest_title", {
      p_wedding: randomUUID(),
      p_title: "Nope",
    });
    expect(unknown.error?.code).toBe("42501");
    expect(
      (
        await q<{ guest_title: string | null }>(
          "select guest_title from public.weddings where id=$1",
          [wedding],
        )
      )[0]!.guest_title,
    ).toBeNull();
  });
});
