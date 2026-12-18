import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/server/db/database.types";
import { readRemovalPreview } from "@/server/guests/removal-read";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// RD-05B: the preview shown before "Remove from [event]" and "Remove from wedding". Runs the same
// read the confirmation runs, as real signed-in users under RLS, then performs the removal and
// checks that what was previewed is what happened.

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const typed = (u: TestUser) => u.client as unknown as SupabaseClient<Database>;

async function ok<T>(
  p: PromiseLike<{ data: T; error: { message: string; code?: string } | null }>,
) {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data;
}
const one = async <T>(sql: string, params: unknown[]) =>
  withSuperuser(async (db) => (await db.query(sql, params)).rows[0] as T);

let owner: TestUser;
let w: string;
let event: string;
let layout: string;
let finalized: number;
let adaSeat: number;
const g: Record<string, string> = {};
const m: Record<string, string> = {};

async function invite(guestIds: string[]) {
  await ok(
    owner.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: event,
      p_groups: [{ guestIds, householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
}

beforeAll(async () => {
  owner = await createUser("removal-owner");
  w = await createWedding(owner);
  event = (await ok(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "reception" },
    }),
  )) as string;
  const fish = (await ok(
    owner.client.rpc("add_meal_option", { p_wedding: w, p_event_id: event, p_name: "Fish" }),
  )) as string;
  for (const key of ["ada", "bo", "cy", "di"]) {
    g[key] = (await ok(
      owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name: `${key} Removal` } }),
    )) as string;
  }
  // Ada and Bo share an invitation; Cy has one of her own. Di is on no event.
  await invite([g.ada!, g.bo!]);
  await invite([g.cy!]);
  for (const key of ["ada", "bo", "cy"]) {
    m[key] = (
      await one<{ id: string }>(
        "select id from public.invitation_members where guest_id = $1 and event_id = $2 and active",
        [g[key], event],
      )
    ).id;
  }
  for (const key of ["ada", "bo"]) {
    await ok(
      owner.client.rpc("override_rsvp_response", {
        p_wedding: w,
        p_member_id: m[key]!,
        p_status: "accepted",
        p_reason: "test",
        p_meal_option_id: fish,
      }),
    );
  }

  layout = (await ok(
    owner.client.rpc("ensure_seating_layout", { p_wedding: w, p_event_id: event }),
  )) as string;
  const table = (await ok(
    owner.client.rpc("add_seating_table", {
      p_wedding: w,
      p_layout: layout,
      p_label: "Table 6",
      p_capacity: 8,
    }),
  )) as string;
  for (const guest of [g.ada!, g.bo!]) {
    await ok(
      owner.client.rpc("assign_guest_seat", {
        p_wedding: w,
        p_layout: layout,
        p_guest: guest,
        p_table: table,
      }),
    );
  }
  await ok(owner.client.rpc("number_table_seats", { p_wedding: w, p_table: table }));
  adaSeat = (
    await one<{ seat_number: number }>(
      "select seat_number from public.seat_assignments where guest_id = $1 and layout_id = $2",
      [g.ada, layout],
    )
  ).seat_number;
  finalized = (
    await one<{ revision: number }>("select revision from public.seating_layouts where id = $1", [
      layout,
    ])
  ).revision;
  await ok(
    owner.client.rpc("finalize_seating_layout", {
      p_wedding: w,
      p_layout: layout,
      p_expected_revision: finalized,
    }),
  );
});

describe("readRemovalPreview", () => {
  it("event removal names the seat, meal, counts and finalized plan; Bo keeps the invitation open", async () => {
    const fx = await readRemovalPreview(typed(owner), w, g.ada!, event);
    expect(fx!.events).toEqual([
      {
        eventName: "Reception",
        lines: [
          "Invited: 1 fewer.",
          "Attending: 1 fewer.",
          "Fish meals: 1 fewer.",
          `Their seat ${adaSeat} at Table 6 is released.`,
          `The finalized seating plan (version ${finalized}) goes out of date. Finalize it again before you print or share it.`,
          "Needs attention will list the released seats.",
        ],
      },
    ]);
    expect(fx!.unchanged[0]).toBe(
      "ada Removal stays on your master guest list, with any invitations to other events.",
    );
  });

  it("the last named person on an invitation closes it", async () => {
    const fx = await readRemovalPreview(typed(owner), w, g.cy!, event);
    expect(fx!.events[0]!.lines).toEqual([
      "Their invitation link for this event stops working.",
      "Invited: 1 fewer.",
      "Waiting for a reply: 1 fewer.",
      `The finalized seating plan (version ${finalized}) goes out of date. Finalize it again before you print or share it.`,
    ]);
  });

  it("wedding removal lists the event without link lines; a guest on no event changes nothing", async () => {
    const bo = await readRemovalPreview(typed(owner), w, g.bo!, null);
    expect(bo!.events.map((e) => e.eventName)).toEqual(["Reception"]);
    expect(bo!.events[0]!.lines.join(" ")).not.toMatch(/link/);
    expect(bo!.unchanged[0]).toMatch(/released seats are not given back/);
    const di = await readRemovalPreview(typed(owner), w, g.di!, null);
    expect(di!.events).toEqual([]);
    expect(await readRemovalPreview(typed(owner), w, g.di!, event)).toBeNull();
  });

  it("what was previewed is what removal does", async () => {
    const { version } = await one<{ version: number }>(
      "select i.version from public.invitations i join public.invitation_members m on m.invitation_id = i.id where m.id = $1",
      [m.ada],
    );
    await ok(
      owner.client.rpc("remove_event_guest", {
        p_wedding: w,
        p_event: event,
        p_member: m.ada!,
        p_invitation_version: version,
      }),
    );
    const after = await one<{ seats: number; revision: number; finalized_revision: number }>(
      `select (select count(*)::int from public.seat_assignments where layout_id = $1 and guest_id = $2) as seats,
              revision, finalized_revision from public.seating_layouts where id = $1`,
      [layout, g.ada],
    );
    expect(after.seats).toBe(0);
    expect(after.revision).not.toBe(after.finalized_revision);
    const attention = await one<{ n: number }>(
      "select count(*)::int as n from public.attention_items where event_id = $1 and kind = 'seats_released' and status = 'open'",
      [event],
    );
    expect(attention.n).toBe(1);
    // No longer invited: nothing to preview for the event; the plan is already out of date now.
    expect(await readRemovalPreview(typed(owner), w, g.ada!, event)).toBeNull();
    const bo = await readRemovalPreview(typed(owner), w, g.bo!, event);
    expect(bo!.events[0]!.lines.join(" ")).not.toMatch(/goes out of date/);
    expect(bo!.events[0]!.lines).toContain("Their invitation link for this event stops working.");
  });

  it("an archived guest has nothing to preview", async () => {
    const { version } = await one<{ version: number }>(
      "select version from public.guests where id = $1",
      [g.di],
    );
    await ok(
      owner.client.rpc("set_guest_archived", {
        p_wedding: w,
        p_guest_id: g.di!,
        p_expected_version: version,
        p_archived: true,
      }),
    );
    expect(await readRemovalPreview(typed(owner), w, g.di!, null)).toBeNull();
  });

  it("a viewer and a stranger see no invitation, seat or meal detail", async () => {
    const viewer = await createUser("removal-viewer");
    await withSuperuser((db) =>
      db.query(
        "insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')",
        [w, viewer.id],
      ),
    );
    const stranger = await createUser("removal-stranger");
    for (const u of [viewer, stranger]) {
      expect(await readRemovalPreview(typed(u), w, g.bo!, event)).toBeNull();
      const wedding = await readRemovalPreview(typed(u), w, g.bo!, null);
      expect(wedding?.events ?? []).toEqual([]);
    }
  });
});
