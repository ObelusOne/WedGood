import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/server/db/database.types";
import { searchWorkspace } from "@/server/search/read";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// RF-06D: search everything. These run the real read with a signed-in member's own client against
// the local stack, so the answer is what row-level security allows, not what a mock returns.

let owner: TestUser;
let editor: TestUser;
let viewer: TestUser;
let stranger: TestUser;
let wedding: string;
let other: string;

const client = (u: TestUser) => u.client as unknown as SupabaseClient<Database>;
const SECRET = "Shellfish allergy room 14";

async function addMember(w: string, role: "partner" | "editor" | "viewer", label: string) {
  const user = await createUser(label);
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,$3)", [
      w,
      user.id,
      role,
    ]),
  );
  return user;
}

async function seed(w: string, user: TestUser, tag: string) {
  const venue = await user.client.rpc("create_candidate", {
    p_wedding: w,
    p_kind: "venue",
    p_category: "venue",
    p_name: `${tag} Barn`,
    p_notes: SECRET,
  });
  const vendor = await user.client.rpc("create_candidate", {
    p_wedding: w,
    p_kind: "vendor",
    p_category: "florist",
    p_name: `${tag} Florals`,
  });
  const task = await user.client.rpc("create_task", { p_wedding: w, p_title: `${tag} tasting` });
  const household = await user.client.rpc("create_household", {
    p_wedding: w,
    p_name: `${tag} family`,
    p_address: SECRET,
    p_notes: SECRET,
  });
  const guest = await user.client.rpc("create_guest", {
    p_wedding: w,
    p_guest: { name: `${tag} Guest`, email: `${tag.toLowerCase()}@example.test`, dietary: SECRET },
    p_household: household.data,
  });
  for (const r of [venue, vendor, task, household, guest]) {
    if (r.error) throw new Error(r.error.message);
  }
  const ids = await withSuperuser(async (db) => {
    const event = await db.query<{ id: string }>(
      "insert into public.events (wedding_id, name) values ($1, $2) returning id",
      [w, `${tag} dinner`],
    );
    const booking = await db.query<{ id: string }>(
      `insert into public.commitments (wedding_id, candidate_id, title, amount_minor, currency)
       values ($1, $2, 'Contract', 500000, 'USD') returning id`,
      [w, vendor.data],
    );
    return { event: event.rows[0]!.id, booking: booking.rows[0]!.id };
  });
  return {
    venue: venue.data as string,
    vendor: vendor.data as string,
    task: task.data as string,
    household: household.data as string,
    guest: guest.data as string,
    ...ids,
  };
}

let mine: Awaited<ReturnType<typeof seed>>;

beforeAll(async () => {
  owner = await createUser("search-owner");
  stranger = await createUser("search-stranger");
  wedding = await createWedding(owner, { name: "Search Wedding" });
  other = await createWedding(stranger, { name: "Other Wedding" });
  editor = await addMember(wedding, "editor", "search-editor");
  viewer = await addMember(wedding, "viewer", "search-viewer");
  mine = await seed(wedding, owner, "Zinnia");
  await seed(other, stranger, "Zinnia");
});

const kinds = (rs: { kind: string }[]) => [...new Set(rs.map((r) => r.kind))].sort();

describe("search reads", () => {
  it("finds every kind for an owner, with a link into this wedding", async () => {
    const found = await searchWorkspace(client(owner), "zinnia", {
      workspaceId: wedding,
      guests: true,
    });
    expect(kinds(found)).toEqual([
      "booking",
      "event",
      "guest",
      "household",
      "task",
      "vendor",
      "venue",
    ]);
    const base = `/app/${wedding}`;
    const byKind = Object.fromEntries(found.map((r) => [r.kind, r]));
    expect(byKind.venue).toMatchObject({ id: mine.venue, href: `${base}/discover/${mine.venue}` });
    expect(byKind.task).toMatchObject({ href: `${base}/plan/tasks/${mine.task}` });
    expect(byKind.event).toMatchObject({ href: `${base}/plan/events/${mine.event}` });
    expect(byKind.guest).toMatchObject({ href: `${base}/guests/${mine.guest}` });
    // A household opens its first guest, since it has no page of its own.
    expect(byKind.household).toMatchObject({ href: `${base}/guests/${mine.guest}` });
    // A booking is found by its vendor's name and titled with it.
    expect(byKind.booking).toMatchObject({
      title: "Zinnia Florals",
      href: `${base}/plan/budget/bookings/${mine.booking}`,
    });
  });

  it("never leaves this wedding, even when another has the same names", async () => {
    const found = await searchWorkspace(client(owner), "zinnia", {
      workspaceId: wedding,
      guests: true,
    });
    expect(found.length).toBeGreaterThan(0);
    for (const r of found) expect(r.href.startsWith(`/app/${wedding}/`)).toBe(true);
    // Asking for the other wedding's id through this member's session returns nothing.
    const foreign = await searchWorkspace(client(owner), "zinnia", {
      workspaceId: other,
      guests: true,
    });
    expect(foreign).toEqual([]);
    const outsider = await searchWorkspace(client(stranger), "zinnia", {
      workspaceId: wedding,
      guests: true,
    });
    expect(outsider).toEqual([]);
  });

  it("gives an editor and a viewer no guests, households or events, even if guests were requested", async () => {
    for (const member of [editor, viewer]) {
      const found = await searchWorkspace(client(member), "zinnia", {
        workspaceId: wedding,
        guests: true,
      });
      // `guests: true` is the caller's claim; the database refuses the rows anyway.
      expect(kinds(found)).toEqual(["booking", "task", "vendor", "venue"]);
      const honest = await searchWorkspace(client(member), "zinnia", {
        workspaceId: wedding,
        guests: false,
      });
      expect(kinds(honest)).toEqual(["booking", "task", "vendor", "venue"]);
    }
  });

  it("returns only ids, titles and links, never notes, contact details or dietary information", async () => {
    const found = await searchWorkspace(client(owner), "zinnia", {
      workspaceId: wedding,
      guests: true,
    });
    const text = JSON.stringify(found);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("@example.test");
    expect(text).not.toContain("500000");
    for (const r of found) expect(Object.keys(r).sort()).toEqual(["href", "id", "kind", "title"]);
  });

  it("matches the guest's name, not their email or household address", async () => {
    expect(
      await searchWorkspace(client(owner), "example.test", { workspaceId: wedding, guests: true }),
    ).toEqual([]);
    expect(
      await searchWorkspace(client(owner), "room 14", { workspaceId: wedding, guests: true }),
    ).toEqual([]);
  });

  it("leaves out archived records and treats % and _ literally", async () => {
    await withSuperuser((db) =>
      db.query("update public.candidates set archived_at = now() where id = $1", [mine.vendor]),
    );
    const found = await searchWorkspace(client(owner), "zinnia", {
      workspaceId: wedding,
      guests: true,
    });
    expect(found.some((r) => r.kind === "vendor")).toBe(false);
    for (const wild of ["%%", "__", "z%a", "z_nnia"]) {
      expect(
        await searchWorkspace(client(owner), wild, { workspaceId: wedding, guests: true }),
      ).toEqual([]);
    }
  });
});
